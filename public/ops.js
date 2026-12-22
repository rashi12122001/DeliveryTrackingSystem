const $ = (x) => document.getElementById(x);
const h = (tag, props = {}, ...kids) => { const { data, aria, ...p } = props, n = Object.assign(document.createElement(tag), p); for (const k in data) n.dataset[k] = data[k]; for (const k in aria) n.setAttribute(`aria-${k}`, aria[k]); n.append(...kids.flat().filter((x) => x != null && x !== false)); return n; };
const OUTCOME = { needs_human: 'Needs a person', with_human: 'With the desk', in_conversation: 'In conversation', waiting: 'Waiting for reply', rescued: 'Rescued', returning: 'Returning', opted_out: 'Opted out', closed: 'Closed' };
const REASON = { CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address problem', FUTURE_DELIVERY_REQUESTED: 'Another day asked', CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready' };
const LANG = { en: 'English', hi: 'Hindi', hinglish: 'Hinglish', ta: 'Tamil' }, SOURCE = { feed: 'TMS feed', demo: 'Demo', eval: 'Test hooks' };
const ACTION = { reattempt: 'Re-attempt', address: 'Address', 'payment-mode': 'Prepaid switch', rto: 'Return', 'opt-out': 'Opt-out' };
let view = 'desk', selected = null, filters = { page: 1 }, live, shown = '';

async function api(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(`/api/ops${path}`, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const j = await res.json(); if (res.status === 401 && path !== '/login') signedOut(); if (!res.ok) throw new Error(j.error); return j;
}
const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`; };
const stamp = (t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
function signedOut() { live?.close(); live = null; $('app').hidden = true; $('login').hidden = false; }
$('loginform').onsubmit = async (e) => { e.preventDefault(); try { await api('/login', { password: new FormData(e.target).get('password') }); e.target.reset(); $('loginerror').textContent = ''; start(); } catch (x) { $('loginerror').textContent = x.message; } };
$('logout').onclick = async () => { await api('/logout', {}); signedOut(); };
document.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => { view = b.dataset.view; render(); }; });

async function start() {
  try { await api('/cases?page=1'); } catch { return; }
  $('login').hidden = true; $('app').hidden = false; render();
  live = new EventSource('/api/ops/live'); let t; live.onmessage = () => { clearTimeout(t); t = setTimeout(() => { if (view === 'desk') { list(); if (selected) detail(); } else if (view === 'numbers') numbers(); }, 250); };
}
function render() {
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-current', b.dataset.view === view)); shown = '';
  if (view === 'desk') desk(); else if (view === 'numbers') { $('view').replaceChildren(h('main', { className: 'page', id: 'numbers' })); numbers(); } else brands();
}

// ---- conversations
const select = (name, all, options) => h('select', { name, aria: { label: all }, onchange: (e) => { filters[name] = e.target.value; filters.page = 1; list(); } }, h('option', { value: '', textContent: all }), Object.entries(options).map(([value, textContent]) => h('option', { value, textContent, selected: filters[name] === value })));
function desk() {
  let t;
  const search = h('input', { type: 'search', className: 'wide', placeholder: 'Find an AWB', value: filters.q ?? '', aria: { label: 'Find an AWB' }, oninput: (e) => { clearTimeout(t); t = setTimeout(() => { filters.q = e.target.value; filters.page = 1; list(); }, 200); } });
  $('view').replaceChildren(h('main', { className: `desk${selected ? ' open' : ''}`, id: 'desk' },
    h('section', { className: 'col list', aria: { label: 'Conversations' } }, h('div', { className: 'filters' }, search, select('outcome', 'Any status', OUTCOME), select('reason', 'Any reason', REASON), select('lang', 'Any language', LANG), select('source', 'Any source', SOURCE), h('select', { id: 'brand', className: 'wide', aria: { label: 'Any brand' }, onchange: (e) => { filters.brand = e.target.value; filters.page = 1; list(); } })), h('div', { id: 'rows' })),
    h('section', { className: 'col mid', id: 'mid', aria: { label: 'Conversation' } }, h('div', { className: 'empty' }, 'Choose a conversation')), h('aside', { className: 'col side', id: 'side', aria: { label: 'Shipment' } })));
  list(); if (selected) detail();
}
async function list() {
  const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)); let r; try { r = await api(`/cases?${q}`); } catch { return; }
  if (!$('rows') || view !== 'desk') return;
  if ($('brand').options.length !== r.brands.length + 1) $('brand').replaceChildren(h('option', { value: '', textContent: 'Any brand' }), ...r.brands.map((b) => h('option', { value: b, textContent: b, selected: filters.brand === b })));
  const turn = (n) => () => { filters.page = r.page + n; list(); $('rows').parentElement.scrollTop = 0; };
  $('rows').replaceChildren(...r.cases.map((c) => h('button', { className: 'case', aria: { current: c.id === selected }, onclick: () => { selected = c.id; shown = ''; $('desk').classList.add('open'); list(); detail(); } },
    h('strong', { textContent: c.name }), h('span', { className: `tag ${c.outcome}`, textContent: OUTCOME[c.outcome] }), h('small', { textContent: `${c.brand} · ${REASON[c.reason]} · ${LANG[c.lang]}` }), h('small', { textContent: ago(c.moved_at) }), c.why && h('small', { textContent: c.why }))),
    r.total ? h('div', { className: 'pager' }, h('button', { className: 'plain', textContent: 'Newer', disabled: r.page <= 1, onclick: turn(-1) }), h('span', { className: 'soft', textContent: `${r.total} · page ${r.page} of ${r.pages}` }), h('button', { className: 'plain', textContent: 'Older', disabled: r.page >= r.pages, onclick: turn(1) }))
      : h('div', { className: 'empty' }, h('p', {}, 'No conversations match.'), h('p', {}, 'Clear a filter, or start a demo chat from the home page.')));
}
const d = (x) => [x.rto && `return (${x.rto.replace('_', ' ')})`, x.pincode && `address, pincode ${x.pincode}`, x.prepaid && 'online payment', x.date && `${x.date} ${x.slot ?? ''}`, x.note && 'call first', x.newPlace && 'wants a new address'].filter(Boolean).join(' + ');
const LINE = {
  case_opened: (e) => `Conversation opened in ${LANG[e.lang]}`, said: (e) => (e.by === 'ops' ? 'Desk replied' : { greeting: 'First message sent', reminder: 'Reminder sent' }[e.kind] ?? 'Assistant replied'), heard: (e) => (e.via === 'call' ? 'Customer pressed a key on the call' : 'Customer wrote'),
  understood: (e) => (e.signals.length ? `Understood: ${e.signals.join(', ').replaceAll('_', ' ')}${e.source === 'model' ? ' (language model)' : ''}` : 'Could not read the message'), language_changed: (e) => `Switched to ${LANG[e.lang]}${e.asked ? ', at the customer\'s request' : ''}`, contact_noted: (e) => (e.phone ? `Customer gave another number: ${e.phone}` : 'Customer cannot be called: courier should knock'),
  proposed: (e) => `Asked to confirm: ${d(e.draft)}`, confirmed_by_customer: (e) => `Customer confirmed: ${d(e.draft)}`, pincode_checked: (e) => `Pincode ${e.pincode}: ${{ ok: 'served', not_served: 'not served', unknown: 'could not check' }[e.result]}`,
  write_queued: (e) => `Saving to TMS: ${e.summary}`, write_done: (e) => `TMS updated: ${ACTION[e.action]}${e.attempts > 1 ? ` after ${e.attempts} tries` : ''}${e.proof === 'read_back' ? ', checked by reading the shipment' : ''}`, write_rejected: (e) => `TMS refused ${ACTION[e.action]}: ${e.code}`, write_waiting: (e) => `TMS not answering (${e.error}). Will retry with the same key.`,
  flagged: (e) => e.note, needs_human: (e) => `Needs a person: ${e.why}`, takeover: () => 'Desk took over', released: () => 'Handed back to the assistant', call_placed: () => 'Calling the customer', call_answered: () => 'Customer answered', call_missed: (e) => (e.why === 'declined' ? 'Customer declined the call' : 'Call timed out: customer did not answer'), closed: (e) => e.why, opted_out: () => 'Customer opted out',
};
async function detail() {
  const want = selected; let c; try { c = await api(`/cases/${want}`); } catch { return; }
  if (want !== selected || view !== 'desk') return;
  const sig = `${c.id}:${c.events.at(-1)?.seq}`; if (sig === shown) return; shown = sig;
  const p = c.parcel, s = c.state, mine = s.phase === 'human', draft = $('mid').querySelector('input')?.value ?? '', error = h('p', { className: 'error', role: 'alert' });
  const act = (path, body = {}) => async () => { try { await api(`/cases/${c.id}/${path}`, body); shown = ''; detail(); list(); } catch (x) { error.textContent = x.message; } };
  const canRing = !['human', 'opted_out'].includes(s.phase) && !s.done.rto && !s.done.reattempt;
  const lastCall = c.events.filter((e) => e.type.startsWith('call_')).at(-1);
  const callNote = c.ringing ? 'Ringing the customer…' : lastCall?.type === 'call_missed' && `${LINE.call_missed(lastCall)} (${stamp(lastCall.at)})`;
  const input = h('input', { placeholder: 'Write to the customer', maxLength: 2000, value: draft, aria: { label: 'Write to the customer' } });
  const box = h('div', { className: 'thread', role: 'log' }, c.events.filter((e) => e.type === 'said' || e.type === 'heard').map((e) => h('div', { className: `msg ${e.type === 'heard' ? 'customer' : e.by}` }, e.by === 'ops' && h('b', { textContent: 'Desk' }), e.text, h('time', { textContent: stamp(e.at) }))));
  $('mid').replaceChildren(h('div', { className: 'bar' }, h('button', { className: 'plain back', textContent: 'Back', onclick: () => { selected = null; $('desk').classList.remove('open'); list(); } }), h('div', {}, h('strong', { textContent: p.name }), h('div', { className: 'soft', textContent: `${p.brand} · ${LANG[s.lang]} · ${OUTCOME[c.outcome]}` })),
    canRing && h('button', { className: 'plain', textContent: c.ringing ? 'Ringing…' : lastCall?.type === 'call_missed' ? 'Call again' : 'Call customer', disabled: c.ringing, onclick: act('ring') }), s.phase !== 'opted_out' && (mine ? h('button', { className: 'plain', textContent: 'Hand back', onclick: act('release') }) : h('button', { textContent: 'Take over', onclick: act('takeover') })), s.phase === 'needs_human' && h('p', { className: 'why', textContent: s.why }), callNote && h('p', { className: 'callnote', role: 'status', textContent: callNote }), error),
  box, mine ? h('form', { className: 'compose', onsubmit: async (e) => { e.preventDefault(); const text = input.value.trim(); if (!text) return; input.value = ''; await act('say', { text })(); } }, input, h('button', { textContent: 'Send' })) : h('p', { className: 'ended soft', textContent: s.phase === 'opted_out' ? 'Opted out. This customer cannot be messaged.' : 'The assistant is handling this. Take over to write.' }));
  box.scrollTop = box.scrollHeight; if (mine) input.focus();
  const row = (k, v) => v && [h('dt', { textContent: k }), h('dd', { textContent: v })], a = s.done.address ?? p.address;
  $('side').replaceChildren(h('section', {}, h('h2', { textContent: 'Shipment' }), h('dl', {}, [row('AWB', p.awb), row('Item', `${p.item}, ₹${p.codAmount}`), row('Failed because', REASON[p.reason]), row('Courier wrote', p.remark), row('Attempt', `${p.attemptNo}, ${stamp(Date.parse(p.attemptedAt))}`), row('Phone', p.phoneMasked), row('Other phone', s.contact?.phone ?? (s.contact?.none && 'None: courier should knock')), row('Address', [a.line1, a.landmark, a.city, a.pincode].filter(Boolean).join(', ')), row('Next visit', s.done.reattempt && `${s.done.reattempt.date} ${s.done.reattempt.slot}`), row('Payment', s.done.prepaid && 'Switched to online')].flat())),
    c.writes.length ? h('section', {}, h('h2', { textContent: 'TMS writes' }), h('div', { className: 'scroll' }, h('table', {}, h('tbody', {}, c.writes.map((w) => h('tr', {}, h('td', { textContent: w.summary, title: w.key }), h('td', { textContent: `${w.status}${w.tries > 1 ? `, ${w.tries} tries` : ''}` }))))))) : '',
    h('section', {}, h('h2', { textContent: 'Timeline' }), h('ol', { className: 'log' }, c.events.filter((e) => LINE[e.type]).map((e) => h('li', { className: e.type.startsWith('write_') ? 'write' : ['needs_human', 'opted_out', 'flagged'].includes(e.type) ? 'alert' : '' }, h('time', { textContent: stamp(e.at) }), LINE[e.type](e))))));
}

// ---- numbers
let source = 'feed';
const pc = (x) => (x == null ? '–' : `${(100 * x).toFixed(0)}%`), inr = (x) => (x == null ? '–' : `₹${x.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
async function numbers() {
  let m; try { m = await api(`/metrics?source=${source}`); } catch { return; } if (!$('numbers')) return;
  const mins = m.medianMinutes == null ? '–' : m.medianMinutes < 60 ? `${m.medianMinutes.toFixed(m.medianMinutes < 10 ? 1 : 0)} min` : `${(m.medianMinutes / 60).toFixed(1)} h`;
  const fig = (name, value, note) => h('div', {}, h('small', { textContent: name }), h('b', { textContent: value }), h('small', { textContent: note }));
  const split = (title, rows, names) => h('section', { className: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, [title, 'Contacted', 'Replied', 'Rescued', 'Returning', 'Rescued %'].map((t) => h('th', { textContent: t })))), h('tbody', {}, rows.map((r) => h('tr', {}, [names[r.name] ?? r.name, r.contacted, r.replied, r.rescued, r.returning, pc(r.contacted ? r.rescued / r.contacted : null)].map((t) => h('td', { textContent: t })))))));
  $('numbers').replaceChildren(h('div', { className: 'row' }, h('h1', { textContent: 'Numbers' }), h('label', {}, 'Conversations from', h('select', { onchange: (e) => { source = e.target.value; numbers(); } }, Object.entries({ feed: 'TMS feed', demo: 'Demo chats', eval: 'Test hooks', all: 'Everything' }).map(([value, textContent]) => h('option', { value, textContent, selected: value === source }))))),
    h('div', { className: 'figures' }, fig('Contacted', m.contacted, `${pc(m.within30Share)} within 30 min of the failed attempt`), fig('Replied', m.replied, `${pc(m.contacted ? m.replied / m.contacted : null)} of contacted`), fig('Resolved', m.resolved, `${m.rescued} rescued, ${m.returning} returning`), fig('Rescued', pc(m.rescuedShare), 'of contacted'),
      fig('Median time to resolve', mins, 'from first message to the TMS update'), fig('Needs a person', m.needsHuman, `${m.optedOut} opted out`), fig('Cost per rescue', inr(m.costPerRescue), `${m.messages} messages, ${m.modelCalls} model calls`), fig('Return freight avoided', inr(m.freightAvoidedInr), 'estimate, before delivery is known')),
    h('p', { className: 'soft', textContent: `"Rescued" means the customer confirmed a fix and the TMS has it. It does not mean delivered: that needs the courier's result.${m.waitingWrites ? ` ${m.waitingWrites} updates are waiting for the TMS.` : ''}` }), split('Failure reason', m.byReason, REASON), split('Language', m.byLanguage, LANG));
}

// ---- brands
async function brands() {
  let r; try { r = await api('/brands'); } catch { return; }
  const checks = (legend, name, all, on) => h('fieldset', {}, h('legend', { textContent: legend }), h('div', { className: 'checks' }, Object.entries(all).map(([value, text]) => h('label', {}, h('input', { type: 'checkbox', name, value, checked: on.includes(value) }), text))));
  $('view').replaceChildren(h('main', { className: 'page' }, h('h1', { textContent: 'Brands' }), r.brands.length ? r.brands.map(({ brand, rules }) => {
    const note = h('span', { role: 'status' });
    return h('form', { className: 'panel', onsubmit: async (e) => { e.preventDefault(); const f = new FormData(e.target); try { await api('/brands', { brand, rules: { tone: f.get('tone'), languages: f.getAll('languages'), allow: f.getAll('allow'), remindAfterMin: Number(f.get('remind')), handoffAfterMin: Number(f.get('handoff')), callIfSilent: f.has('call') } }, 'PUT'); note.className = ''; note.textContent = 'Saved'; } catch (x) { note.className = 'error'; note.textContent = x.message; } } },
      h('h2', { textContent: brand }), h('div', { className: 'row' }, h('label', {}, 'Tone', h('select', { name: 'tone' }, ['friendly', 'formal'].map((t) => h('option', { value: t, textContent: t, selected: t === rules.tone })))), h('label', {}, 'Remind after (minutes)', h('input', { type: 'number', name: 'remind', min: 1, max: 1440, value: rules.remindAfterMin })), h('label', {}, 'Then hand to the desk after (minutes)', h('input', { type: 'number', name: 'handoff', min: 1, max: 1440, value: rules.handoffAfterMin }))),
      checks('Languages', 'languages', LANG, rules.languages), checks('The assistant may', 'allow', { reattempt: 'Book a re-attempt', address: 'Change the address', prepaid: 'Switch to prepaid', rto: 'Confirm a return' }, rules.allow), h('label', { className: 'check' }, h('input', { type: 'checkbox', name: 'call', checked: rules.callIfSilent }), 'Call the customer once if the reminder goes unanswered'), h('div', { className: 'row' }, h('button', { textContent: 'Save' }), note));
  }) : h('p', { className: 'soft', textContent: 'Brands appear here once their first shipment arrives.' })));
}
start().then(() => { if ($('app').hidden) $('login').hidden = false; });
