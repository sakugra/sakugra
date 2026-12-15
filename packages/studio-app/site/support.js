// Sakugra site support: the Feedback modal on every page, plus OS-aware downloads and the purchase
// receipt on download.html. Nothing is sent from here: the visitor copies the report, or opens a
// prefilled issue / email. The only request is a same-origin read of SHA256SUMS.txt.
(() => {
  const EMAIL = 'sakugrahelp@gmail.com';
  const ISSUES = 'https://github.com/sakugra/sakugra-mcp/issues/new';
  const CATS = [['bug', 'Bug'], ['install_help', 'Install / purchase help'], ['feature', 'Style request'], ['visual_polish', 'General polish']];
  const ua = navigator.userAgent;
  const os = /Windows/i.test(ua) ? 'win32' : /Macintosh|Mac OS X|iPhone|iPad/i.test(ua) ? 'darwin' : /Linux|X11|CrOS/i.test(ua) ? 'linux' : 'unknown';
  const OS_NAME = { win32: 'Windows', darwin: 'macOS', linux: 'Linux', unknown: 'an unknown system' };
  // Clip by encoded length (non-ASCII grows up to 9x) and never leave half a surrogate pair.
  const q = (s, max) => {
    let t = s.slice(0, max);
    for (;;) {
      const e = encodeURIComponent(t.replace(/[\uD800-\uDBFF]$/, ''));
      if (e.length <= max) return e;
      t = t.slice(0, Math.floor(t.length * 0.8));
    }
  };

  // ---------------------------------------------------------------- feedback
  let dlg = null;
  const build = () => {
    dlg = document.createElement('dialog');
    dlg.className = 'fb';
    dlg.setAttribute('aria-labelledby', 'fb-title');
    dlg.innerHTML = `<div class="fb-head"><h2 id="fb-title">Feedback</h2><button type="button" class="btn btn-text" data-fb-close>Close</button></div>
<p class="fb-lead">Tell us what broke, what felt off, or what you want next. It goes straight to the person who builds Sakugra.</p>
<fieldset><legend>What is it about?</legend><div class="fb-pills">${CATS.map(([v, l], i) => `<label><input type="radio" name="fb-cat" value="${v}"${i ? '' : ' checked'}><span>${l}</span></label>`).join('')}</div></fieldset>
<label class="fb-label" for="fb-msg">Your note</label>
<textarea id="fb-msg" rows="5" maxlength="3000" placeholder="What happened, and what did you expect?"></textarea>
<label class="fb-check"><input type="checkbox" data-fb-diag checked> Include system details: <span data-fb-sys></span></label>
<div class="fb-actions"><button type="button" class="btn btn-line" data-fb-copy>Copy diagnostic report</button><a class="btn btn-solid" data-fb-issue href="${ISSUES}" target="_blank" rel="noopener">Send via GitHub issue</a><a class="btn btn-line" data-fb-mail href="mailto:${EMAIL}">Email ${EMAIL}</a></div>
<p class="fb-status" role="status" aria-live="polite" data-fb-status></p>
<textarea class="fb-report" readonly hidden aria-label="Diagnostic report" data-fb-report></textarea>`;
    document.body.append(dlg);
    const $ = (s) => dlg.querySelector(s);
    const sys = () => `${OS_NAME[os]}, ${innerWidth}x${innerHeight}, ${navigator.language || 'en'}`;
    const report = () => {
      const cat = $('input[name=fb-cat]:checked').value;
      const msg = $('#fb-msg').value.trim() || '(no note)';
      const lines = [`Category: ${cat}`, '', msg];
      if ($('[data-fb-diag]').checked) lines.push('', `System: ${sys()}`, `Page: ${location.pathname}`);
      return { title: `[${cat}] ${msg.split('\n')[0].slice(0, 80)}`, body: lines.join('\n') };
    };
    const refresh = () => {
      const r = report();
      $('[data-fb-sys]').textContent = sys();
      $('[data-fb-issue]').href = `${ISSUES}?title=${q(r.title, 600)}&body=${q(r.body, 6000)}`;
      $('[data-fb-mail]').href = `mailto:${EMAIL}?subject=${q(`Sakugra ${r.title}`, 600)}&body=${q(r.body, 1800)}`;
    };
    dlg.addEventListener('input', refresh);
    dlg.addEventListener('change', refresh);
    dlg.__refresh = refresh;
    $('[data-fb-close]').addEventListener('click', () => dlg.close());
    $('[data-fb-copy]').addEventListener('click', async () => {
      const text = `Sakugra feedback\n${report().body}`;
      try {
        await navigator.clipboard.writeText(text);
        $('[data-fb-status]').textContent = 'Copied. Paste it into an email or issue.';
      } catch {
        const box = $('[data-fb-report]');
        box.hidden = false;
        box.value = text;
        box.select();
        $('[data-fb-status]').textContent = 'Select the report below and copy it.';
      }
    });
  };
  const open = (e) => {
    if (typeof HTMLDialogElement !== 'function') return; // very old browser: the mailto href still works
    e?.preventDefault();
    if (!dlg) build();
    dlg.__refresh();
    dlg.showModal();
    dlg.querySelector('#fb-msg').focus();
  };
  for (const t of document.querySelectorAll('[data-feedback-open]')) t.addEventListener('click', open);

  // ---------------------------------------------------------------- downloads
  const dl = document.querySelector('[data-downloads]');
  if (!dl) return;
  const mine = dl.querySelector(`[data-os="${os}"]`);
  if (mine) {
    mine.classList.add('is-mine');
    mine.querySelector('.btn')?.classList.replace('btn-line', 'btn-primary');
    dl.prepend(mine);
  }
  const label = document.querySelector('[data-os-label]');
  if (label) label.textContent = mine ? `Looks like ${OS_NAME[os]}: your download is first.` : 'Pick your system below.';
  const base = dl.dataset.base || '';
  if (base.startsWith('/')) {
    fetch(`${base}SHA256SUMS.txt`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''))
      .then((text) => {
        for (const line of text.split('\n')) {
          const [hash, file] = line.trim().split(/\s+/);
          const cell = file && /^[0-9a-f]{64}$/.test(hash) ? dl.querySelector(`[data-sum="${file.replace(/[^a-z0-9.-]/gi, '')}"]`) : null;
          if (cell) cell.textContent = hash;
        }
      })
      .catch(() => {});
  }
})();
