// Site-wide: local-time rendering + checker flow (platform guides, upload,
// report rendering). Report text comes from the server (templated +
// validated); this file only lays it out. All strings are inserted as text,
// never HTML.
(function () {
  // Timestamps arrive as <time datetime="…Z" data-local-time> with a labeled
  // UTC fallback; rewrite them in the viewer's own timezone, e.g.
  // "Dec 17, 2026, 11:04 AM CST" for an America/Chicago viewer.
  const localFmt = new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });
  document.querySelectorAll('time[data-local-time][datetime]').forEach(t => {
    const d = new Date(t.getAttribute('datetime'));
    if (!Number.isNaN(d.getTime())) t.textContent = localFmt.format(d);
  });

  // Copy buttons (blocked-words block). Progressive enhancement: the
  // textarea is selectable by hand without JavaScript.
  document.querySelectorAll('[data-copy-target]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (!target) return;
      try {
        await navigator.clipboard.writeText(target.value);
        btn.textContent = 'Copied';
      } catch {
        target.select();
        btn.textContent = 'Selected — copy it';
      }
    });
  });

  const form = document.getElementById('check-form');
  if (!form) return;
  const platform = document.getElementById('platform');
  const status = document.getElementById('status');
  const reportEl = document.getElementById('report');
  const submit = document.getElementById('submit');

  function showGuide() {
    document.querySelectorAll('.guide').forEach(g => { g.hidden = g.dataset.platform !== platform.value; });
  }
  platform.addEventListener('change', showGuide);
  showGuide();

  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };

  function signalList(title, signals, emptyText) {
    const frag = document.createDocumentFragment();
    frag.appendChild(el('h3', title));
    if (!signals.length) { frag.appendChild(el('p', emptyText)); return frag; }
    const ul = document.createElement('ul');
    for (const s of signals) {
      const li = document.createElement('li');
      li.appendChild(el('strong', s.name + '. '));
      li.appendChild(document.createTextNode((s.observed || '') + ' ' + (s.explanation || '')));
      if (s.innocent && s.innocent.length)
        li.appendChild(document.createTextNode(' Innocent explanations: ' + s.innocent.join('; ').toLowerCase() + '.'));
      ul.appendChild(li);
    }
    frag.appendChild(ul);
    return frag;
  }

  function renderReport(r) {
    reportEl.replaceChildren();
    reportEl.appendChild(el('p', r.header, 'band'));
    if (r.thinEvidenceNote) reportEl.appendChild(el('p', r.thinEvidenceNote, 'thin'));
    reportEl.appendChild(el('h3', 'The short version'));
    reportEl.appendChild(el('p', r.shortVersion));
    reportEl.appendChild(signalList("What's normal", r.normal, 'Nothing scored as clearly normal in what was visible.'));
    reportEl.appendChild(signalList("What's unusual", r.unusual, 'Nothing scored as unusual in what was visible.'));
    if (r.neutral && r.neutral.length)
      reportEl.appendChild(signalList('Neutral / no information either way', r.neutral, ''));
    reportEl.appendChild(el('h3', "What's unknowable from this screenshot"));
    const ul = document.createElement('ul');
    for (const s of r.unknowable) {
      const li = document.createElement('li');
      li.appendChild(el('strong', s.name + ': '));
      li.appendChild(document.createTextNode(s.unknowable || ''));
      ul.appendChild(li);
    }
    for (const line of r.unknowableStanding) ul.appendChild(el('li', line));
    reportEl.appendChild(ul);
    reportEl.appendChild(el('h3', 'What to check next'));
    const next = document.createElement('ul');
    for (const line of r.nextSteps) next.appendChild(el('li', line));
    reportEl.appendChild(next);
    reportEl.appendChild(el('p', r.footer, 'muted'));
    reportEl.hidden = false;
    reportEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    submit.disabled = true;
    reportEl.hidden = true;
    status.textContent = 'Reading the profile… Checking signals… Writing your report…';
    try {
      const data = new FormData(form);
      // Local-dev stub hook: ?stub=shrabyabarber (server refuses unless enabled)
      const stub = new URLSearchParams(location.search).get('stub');
      if (stub) data.append('stubScenario', stub);
      const res = await fetch('/api/check', { method: 'POST', body: data });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        status.textContent = payload.error || 'Something went wrong. Please try again.';
        return;
      }
      status.textContent = payload.stub ? 'Demo mode: stub extraction (no vision provider configured).' : '';
      renderReport(payload.report);
    } catch {
      status.textContent = 'Network error. Please try again.';
    } finally {
      submit.disabled = false;
    }
  });
})();
