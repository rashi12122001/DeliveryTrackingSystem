const id = location.pathname.split('/')[2], $ = (x) => document.getElementById(x), thread = $('thread'), chips = $('chips'), callBox = $('call');
const h = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const api = async (path, body) => {
  const res = await fetch(`/api/chat/${id}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const j = await res.json(); if (!res.ok) throw new Error(j.error); return j;
};
let pending = [], inCall = false, missed = false;
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

async function refresh() {
  let c; try { c = await api(''); } catch (e) { thread.replaceChildren(h('p', { className: 'error', textContent: e.message })); return; }
  $('brand').textContent = `${c.brand} AskAI`; document.title = `${c.brand} AskAI`; $('home').hidden = !c.demo; $('again').hidden = !(c.demo && c.finished); document.documentElement.lang = c.lang === 'hinglish' ? 'hi-Latn' : c.lang;
  thread.replaceChildren(...c.messages.map((m) => h('div', { className: `msg ${m.from}` }, ...(m.from === 'ops' ? [h('b', { textContent: 'Dellivery team' })] : []), m.text, h('time', { textContent: `${m.via === 'call' ? 'by phone · ' : ''}${clock(m.at)}` }))),
    ...pending.map((p) => h('div', { className: `msg customer ${p.failed ? 'failed' : 'pending'}` }, p.text, h('time', { textContent: p.failed ? 'Not sent. Tap to retry.' : 'Sending…' }), ...(p.failed ? [h('button', { className: 'plain', textContent: 'Retry', onclick: () => deliver(p) })] : []))));
  const last = c.messages.at(-1);
  chips.replaceChildren(...(!pending.length && !c.closed && last?.from === 'agent' ? last.chips : []).map((t) => h('button', { type: 'button', textContent: t, onclick: () => send(t) })));
  $('compose').hidden = c.closed; $('ended').hidden = !c.closed; thread.scrollTop = thread.scrollHeight;
  if (c.ringing && !inCall && !missed) ring(c); else if (!c.ringing && !inCall) callBox.hidden = true;
  if (!c.ringing) missed = false;
}
function send(text) { const p = { text, message_id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}` }; pending.push(p); deliver(p); }
// The message id stays the same on retry, so a message that did arrive is not handled twice.
async function deliver(p) {
  p.failed = false; refresh();
  try { await api('', p); pending = pending.filter((x) => x !== p); } catch { p.failed = true; }
  refresh();
}
$('compose').addEventListener('submit', (e) => { e.preventDefault(); const t = $('text').value.trim(); if (t) { $('text').value = ''; send(t); } });

const VOICE = { en: 'en-IN', hinglish: 'hi-IN', hi: 'hi-IN', ta: 'ta-IN' };
let lang = 'en';
function speak(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text), want = VOICE[lang], voices = speechSynthesis.getVoices();
  u.lang = want; u.voice = voices.find((v) => v.lang === want) ?? voices.find((v) => v.lang.startsWith(want.slice(0, 2))) ?? null;
  speechSynthesis.speak(u);
}
function ring(c) {
  lang = c.lang; if (!callBox.hidden) return; callBox.hidden = false;
  callBox.replaceChildren(h('h2', { textContent: 'Dellivery is calling' }), h('p', { textContent: `About your ${c.brand} parcel` }),
    h('div', { className: 'row' }, h('button', { className: 'no', textContent: 'Decline', onclick: () => { missed = true; callBox.hidden = true; api('/call/decline', {}).catch(() => {}); } }), h('button', { className: 'yes', textContent: 'Answer', onclick: pickUp })));
}
async function pickUp() {
  inCall = true;
  try { show(await api('/call/answer', {})); } catch { hangUp(); }
}
function show(s, said = '') {
  const line = [said, s?.say].filter(Boolean).join('\n\n'); speak(line);
  callBox.replaceChildren(h('h2', { textContent: 'On call with Dellivery' }), h('p', { className: 'caption', role: 'status', textContent: line }),
    h('div', { className: 'keys' }, ...(s?.keys ?? []).map((k) => h('button', { onclick: () => press(k.key) }, h('b', { textContent: k.key }), k.text))), h('button', { className: 'no', textContent: 'Hang up', onclick: hangUp }));
}
async function press(key) {
  callBox.querySelectorAll('.keys button').forEach((b) => { b.disabled = true; });
  try { const r = await api('/call/key', { key }); show(r.more, r.more ? '' : r.replies.map((m) => m.text).join('\n')); } catch (e) { show(null, e.message); }
}
function hangUp() { inCall = false; callBox.hidden = true; if ('speechSynthesis' in window) speechSynthesis.cancel(); refresh(); }

new EventSource(`/api/chat/${id}/live`).onmessage = refresh;
refresh();
