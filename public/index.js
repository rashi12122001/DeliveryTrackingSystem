const form = document.getElementById('start'), error = document.getElementById('error'), button = form.querySelector('button');
form.addEventListener('submit', async (e) => {
  e.preventDefault(); button.disabled = true; error.textContent = '';
  try {
    const res = await fetch('/api/demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    const j = await res.json();
    if (!res.ok) throw new Error(res.status === 404 ? 'The demo is switched off here. Start the server with DEMO=1.' : j.error);
    location.href = `/c/${j.id}`;
  } catch (x) { error.textContent = x.message; button.disabled = false; }
});
addEventListener('pageshow', () => { button.disabled = false; });
