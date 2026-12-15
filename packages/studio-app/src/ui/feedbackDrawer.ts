/**
 * "Feedback & Polish" drawer for the studio top bar and the Atelier page, plus the ticket builder the
 * server reuses. `buildFeedbackTicket`, `parameterSnapshotProblem` and `mountFeedbackDrawer` use no
 * imports and no outer names (besides each other) because the Atelier inlines them into its nonce
 * script with Function#toString.
 */
export const FEEDBACK_CATEGORIES = ['bug', 'visual_polish', 'sound_dsp', 'ux_friction', 'feature', 'install_help'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export const FEEDBACK_EMAIL = 'sakugrahelp@gmail.com';
export const FEEDBACK_ISSUES_URL = 'https://github.com/sakugra/sakugra-mcp/issues/new';

export interface FeedbackTicketInput {
  id?: string;
  category: string;
  rating: number;
  summary: string;
  details?: string;
  diagnostics?: Record<string, string> | null;
  coDirectorTrainingOptIn?: boolean;
  parameterSnapshot?: ParameterSnapshot | null;
  /** Opt-in scene recipe diff; only shown in the ticket when the user opted in. */
  specialization?: SpecializationInput | null;
}
/** Opt-in Co-Director training payload: ids and numbers only, never images, video, audio, text or file names. */
export interface ParameterSnapshot {
  cartridgeId?: string;
  rigPreset?: string;
  curveKnots?: number[];
  dspParams?: Record<string, number>;
}
/**
 * Opt-in Co-Director specialization input: what the user was going for (`intent`, a lowercase id such as
 * `warmer_key_light`), the look, and the numeric parameters before and after their tweak. No free text.
 */
export interface SpecializationInput {
  intent: string;
  cartridgeId?: string;
  beforeParams: Record<string, number>;
  afterParams: Record<string, number>;
  /** SHA-256 of the provenance receipt tree the "after" frame was rendered under, when there is one. */
  provenanceTreeSha256?: string;
}
export interface FeedbackTicket {
  markdown: string;
  issueUrl: string;
  mailto: string;
}

/** Markdown ticket + prefilled issue URL + mailto fallback (bodies clipped so the URLs stay well under 8 KB). */
export function buildFeedbackTicket(t: FeedbackTicketInput): FeedbackTicket {
  const d = t.diagnostics || {};
  const diag = Object.keys(d).sort().map((k) => `| ${k} | ${d[k]} |`);
  const lines = [`## [${t.category}] ${t.summary}`, '', `Rating: ${t.rating}/5${t.id ? ` · Ticket: ${t.id}` : ''}`, '', t.details || '(no details)'];
  if (diag.length) lines.push('', '### Anonymized system check', '', '| key | value |', '| --- | --- |', ...diag);
  if (t.coDirectorTrainingOptIn === true) {
    const tuple = { category: t.category, rating: t.rating, parameterSnapshot: t.parameterSnapshot || {}, ...(t.specialization ? { specialization: t.specialization } : {}) };
    lines.push('', '### Co-Director training tuple (opt-in, numbers and ids only)', '', '```json', JSON.stringify(tuple), '```');
  }
  lines.push('', 'Sent from Sakugra Feedback & Polish.');
  const markdown = lines.join('\n');
  // Clip by encoded length (non-ASCII grows up to 9x) and never leave half a surrogate pair.
  const q = (s: string, max: number): string => {
    let t = s.slice(0, max);
    for (;;) {
      const e = encodeURIComponent(t.replace(/[\uD800-\uDBFF]$/, ''));
      if (e.length <= max) return e;
      t = t.slice(0, Math.floor(t.length * 0.8));
    }
  };
  const title = `[${t.category}] ${t.summary}`;
  return {
    markdown,
    issueUrl: `https://github.com/sakugra/sakugra-mcp/issues/new?title=${q(title, 600)}&body=${q(markdown, 6000)}`,
    mailto: `mailto:sakugrahelp@gmail.com?subject=${q(`Sakugra feedback ${title}`, 600)}&body=${q(markdown, 1800)}`,
  };
}

/**
 * First problem with an opt-in parameter snapshot, or null. Shape only: lowercase ids of at most 64 chars
 * (so no paths, base64, names or free text), at most 64 finite curve knots and 32 numeric DSP params.
 */
export function parameterSnapshotProblem(s: unknown): string | null {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return 'parameterSnapshot must be an object';
  const o = s as Record<string, unknown>;
  const num = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
  for (const k of Object.keys(o)) if (!['cartridgeId', 'rigPreset', 'curveKnots', 'dspParams'].includes(k)) return `parameterSnapshot.${k} is not allowed`;
  for (const k of ['cartridgeId', 'rigPreset']) {
    if (o[k] !== undefined && (typeof o[k] !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(o[k] as string))) return `parameterSnapshot.${k} must be a lowercase id of at most 64 characters`;
  }
  const knots = o.curveKnots;
  if (knots !== undefined && (!Array.isArray(knots) || knots.length > 64 || !knots.every(num))) return 'parameterSnapshot.curveKnots must be at most 64 finite numbers';
  const d = o.dspParams;
  if (d !== undefined) {
    const e = d && typeof d === 'object' && !Array.isArray(d) ? Object.entries(d) : null;
    if (!e || e.length > 32 || !e.every(([k, v]) => /^[a-z][a-zA-Z0-9_]{0,31}$/.test(k) && num(v))) return 'parameterSnapshot.dspParams must map at most 32 short ids to finite numbers';
  }
  return null;
}

/** First problem with an opt-in specialization input, or null. Same id/number-only rules as the snapshot. */
export function specializationProblem(s: unknown): string | null {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return 'specialization must be an object';
  const o = s as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!['intent', 'cartridgeId', 'beforeParams', 'afterParams', 'provenanceTreeSha256'].includes(k)) return `specialization.${k} is not allowed`;
  if (typeof o.intent !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(o.intent)) return 'specialization.intent must be a lowercase id of at most 64 characters';
  if (o.cartridgeId !== undefined && parameterSnapshotProblem({ cartridgeId: o.cartridgeId })) return 'specialization.cartridgeId must be a lowercase id of at most 64 characters';
  for (const k of ['beforeParams', 'afterParams']) {
    if (!o[k] || parameterSnapshotProblem({ dspParams: o[k] })) return `specialization.${k} must map at most 32 short ids to finite numbers`;
  }
  if (o.provenanceTreeSha256 !== undefined && (typeof o.provenanceTreeSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(o.provenanceTreeSha256))) return 'specialization.provenanceTreeSha256 must be 64 lowercase hex characters';
  return null;
}

export interface FeedbackDrawerOptions {
  /** Where the trigger button goes (the top bar). */
  host: HTMLElement;
  /** Session token for `POST /api/feedback`; without one the ticket is still copied / sent, just not saved. */
  token?: () => string | null | undefined;
  /** Safe ids only (tab, cartridge); paths or names are dropped. */
  context?: () => Record<string, string>;
  /** Current rig/curve/cartridge numbers, shared only when the user ticks the Co-Director opt-in. */
  parameters?: () => ParameterSnapshot;
  /** Current scene recipe diff (intent + before/after numbers), shared only with the same opt-in. */
  specialization?: () => SpecializationInput | null;
  /** CSS injected as a <style> (the studio). The Atelier ships `FEEDBACK_CSS` in its nonce style instead. */
  css?: string;
}

export function mountFeedbackDrawer(opts: FeedbackDrawerOptions): { open: () => void; dialog: HTMLDialogElement } {
  const cats = [['bug', 'Bug'], ['visual_polish', 'Visual polish'], ['sound_dsp', 'Sound / DSP'], ['ux_friction', 'UX friction'], ['feature', 'Feature idea'], ['install_help', 'Install help']];
  if (opts.css) {
    const st = document.createElement('style');
    st.textContent = opts.css;
    document.head.append(st);
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'sk-fb-trigger';
  btn.textContent = 'Feedback & Polish';
  btn.title = 'Feedback & Polish (Shift+?)';
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.setAttribute('aria-keyshortcuts', 'Shift+?');
  btn.dataset.feedbackOpen = '';
  opts.host.append(btn);

  const dlg = document.createElement('dialog');
  dlg.className = 'sk-fb';
  dlg.setAttribute('aria-labelledby', 'sk-fb-title');
  const pills = (name: string, items: string[][], checked: string): string =>
    items.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${v === checked ? ' checked' : ''}><span>${l}</span></label>`).join('');
  dlg.innerHTML = `<div class="sk-fb-head"><h2 id="sk-fb-title">Feedback &amp; Polish</h2><button type="button" data-fb-close aria-label="Close feedback">Close</button></div>
<fieldset><legend>What is it about?</legend><div class="sk-fb-pills">${pills('fb-cat', cats, 'bug')}</div></fieldset>
<fieldset><legend>How does it feel right now? (1 rough, 5 lovely)</legend><div class="sk-fb-pills">${pills('fb-rate', [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']], '4')}</div></fieldset>
<label for="sk-fb-sum">In one line</label><input id="sk-fb-sum" maxlength="140" autocomplete="off" placeholder="The stipple shimmer jumps on frame 12">
<label for="sk-fb-det">Details (optional)</label><textarea id="sk-fb-det" maxlength="4000" rows="4" placeholder="What you did, what you expected, what happened"></textarea>
<label for="sk-fb-reply">Reply-to email (optional: only if you want an answer)</label><input id="sk-fb-reply" maxlength="254" autocomplete="email" inputmode="email" placeholder="Leave empty to stay anonymous" data-fb-reply>
<label class="sk-fb-check"><input type="checkbox" data-fb-diag> Attach anonymized system check</label>
<p class="sk-fb-fine" data-fb-diag-preview>Off: nothing about your machine is attached.</p>
<label class="sk-fb-check"><input type="checkbox" data-fb-train> Opt-in: Share anonymized rig/curve/cartridge parameter settings with this rating to help train Sakugra Co-Director (never includes images, webcam video, audio, or filenames). <small>Include anonymized scene recipe &amp; parameter diff to train Sakugra's deterministic Co-Director.</small></label>
<p class="sk-fb-fine" data-fb-train-preview>Off: no parameters are shared.</p>
<div class="sk-fb-actions"><button type="button" data-fb-save>Save &amp; Copy Ticket</button><button type="button" class="sk-fb-go" data-fb-send>Send Feedback</button><a data-fb-mail href="mailto:sakugrahelp@gmail.com">Email instead</a></div>
<p class="sk-fb-status" role="status" aria-live="polite" data-fb-status></p>
<textarea class="sk-fb-ticket" readonly hidden aria-label="Ticket text" data-fb-ticket></textarea>
<h3>Recent tickets</h3><ul class="sk-fb-recent" data-fb-recent></ul>`;
  document.body.append(dlg);
  const $ = <T extends Element>(s: string): T => dlg.querySelector(s) as T;
  const sum = $<HTMLInputElement>('#sk-fb-sum');
  const det = $<HTMLTextAreaElement>('#sk-fb-det');
  const diagBox = $<HTMLInputElement>('[data-fb-diag]');
  const status = $<HTMLElement>('[data-fb-status]');
  const ticketBox = $<HTMLTextAreaElement>('[data-fb-ticket]');
  const mail = $<HTMLAnchorElement>('[data-fb-mail]');

  const diagnostics = (): Record<string, string> => {
    const raw: Record<string, string> = { ...(opts.context ? opts.context() : {}), viewport: `${innerWidth}x${innerHeight}`, platform: String(navigator.platform || 'unknown') };
    const out: Record<string, string> = {};
    // Ids and sizes only: anything that looks like a path, address or long token is dropped.
    for (const k of Object.keys(raw)) if (/^[A-Za-z0-9 ._:+()x-]{1,64}$/.test(raw[k]) && !/[A-Za-z0-9_-]{24,}/.test(raw[k])) out[k] = raw[k];
    return out;
  };
  const trainBox = $<HTMLInputElement>('[data-fb-train]');
  const reply = $<HTMLInputElement>('[data-fb-reply]');
  trainBox.checked = false; // default OFF: consent is an explicit tick, every time
  // Only what passes the shared shape check leaves the drawer; anything else is dropped, never "fixed".
  const snapshot = (): ParameterSnapshot | null => {
    const s = opts.parameters ? opts.parameters() : {};
    return parameterSnapshotProblem(s) ? null : s;
  };
  // The server's specialization rules, written with parameterSnapshotProblem only so the Atelier can inline this.
  const recipeDiff = (): SpecializationInput | null => {
    const s = opts.specialization ? opts.specialization() : null;
    if (!s || typeof s !== 'object' || !s.beforeParams || !s.afterParams) return null;
    const ok =
      /^[a-z][a-z0-9_]{0,63}$/.test(String(s.intent)) &&
      !parameterSnapshotProblem({ cartridgeId: s.cartridgeId, dspParams: s.beforeParams }) &&
      !parameterSnapshotProblem({ dspParams: s.afterParams }) &&
      (s.provenanceTreeSha256 === undefined || /^[0-9a-f]{64}$/.test(String(s.provenanceTreeSha256)));
    return ok ? { intent: s.intent, cartridgeId: s.cartridgeId, beforeParams: s.beforeParams, afterParams: s.afterParams, provenanceTreeSha256: s.provenanceTreeSha256 } : null;
  };
  const collect = () => ({
    category: ($<HTMLInputElement>('input[name=fb-cat]:checked') || { value: 'bug' }).value,
    rating: Number(($<HTMLInputElement>('input[name=fb-rate]:checked') || { value: '4' }).value),
    summary: sum.value.trim(),
    details: det.value.trim(),
    diagnostics: diagBox.checked ? diagnostics() : null,
    coDirectorTrainingOptIn: trainBox.checked,
    parameterSnapshot: trainBox.checked ? snapshot() : null,
    specialization: trainBox.checked ? recipeDiff() : null,
    // only when typed in on purpose; never put in the public issue URL
    replyTo: reply.value.trim() || null,
  });
  const refresh = (): void => {
    const c = collect();
    $<HTMLElement>('[data-fb-diag-preview]').textContent = c.diagnostics
      ? `Attached: ${Object.keys(c.diagnostics).map((k) => `${k}=${c.diagnostics![k]}`).join(', ')}. No paths, names, tokens or env vars.`
      : 'Off: nothing about your machine is attached.';
    $<HTMLElement>('[data-fb-train-preview]').textContent = c.coDirectorTrainingOptIn
      ? `Sharing with this rating: ${JSON.stringify(c.parameterSnapshot || {})}${c.specialization ? ` and the recipe diff ${JSON.stringify(c.specialization)}` : ''}. You can untick this any time.`
      : 'Off: no parameters are shared.';
    mail.href = buildFeedbackTicket({ ...c, summary: c.summary || 'Feedback' }).mailto;
  };
  dlg.addEventListener('input', refresh);
  dlg.addEventListener('change', refresh);

  const loadRecent = async (): Promise<void> => {
    const ul = $<HTMLUListElement>('[data-fb-recent]');
    ul.replaceChildren();
    let entries: { id: string; category: string; rating: number; summary: string }[] = [];
    try {
      const r = await fetch('/api/feedback', { cache: 'no-store' });
      if (r.ok) entries = ((await r.json()) as { entries?: typeof entries }).entries || [];
    } catch {
      // no studio server (static page or phone server): nothing to list
    }
    for (const e of entries.slice(0, 5)) {
      const li = document.createElement('li');
      li.textContent = `${e.id} · ${e.category} · ${e.rating}/5 · ${e.summary}`;
      ul.append(li);
    }
    if (!entries.length) ul.append(Object.assign(document.createElement('li'), { textContent: 'Tickets you save on this machine show up here.' }));
  };

  /** Saves through the studio server when it is there; returns the server's scrubbed ticket or a local one. */
  const save = async (c: ReturnType<typeof collect>): Promise<{ ticket: FeedbackTicket; saved: string | null }> => {
    const tok = opts.token ? opts.token() : null;
    if (tok) {
      try {
        const r = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sakugra-Token': tok }, body: JSON.stringify(c) });
        const j = (await r.json()) as { ok?: boolean; error?: string; entry?: { id: string }; ticket?: FeedbackTicket };
        if (!r.ok || !j.ticket || !j.entry) throw new Error(j.error || `HTTP ${r.status}`);
        void loadRecent();
        return { ticket: j.ticket, saved: j.entry.id };
      } catch (e) {
        status.textContent = `Could not save on this machine (${(e as Error).message}); the ticket still works below.`;
      }
    }
    return { ticket: buildFeedbackTicket(c), saved: null };
  };
  const copy = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // http on a LAN address has no clipboard API: show the text selected so Ctrl+C works
      ticketBox.hidden = false;
      ticketBox.value = text;
      ticketBox.select();
      return document.execCommand && document.execCommand('copy');
    }
  };
  const need = (c: ReturnType<typeof collect>): boolean => {
    if (c.summary) return true;
    status.textContent = 'Add a one-line summary first.';
    sum.focus();
    return false;
  };
  $<HTMLButtonElement>('[data-fb-save]').addEventListener('click', async () => {
    const c = collect();
    if (!need(c)) return;
    const { ticket, saved } = await save(c);
    const ok = await copy(ticket.markdown);
    status.textContent = `${saved ? `Saved ticket ${saved}. ` : ''}${ok ? 'Ticket copied: paste it anywhere.' : 'Select the ticket below and copy it.'}`;
  });
  $<HTMLButtonElement>('[data-fb-send]').addEventListener('click', () => {
    const c = collect();
    if (!need(c)) return;
    // Open the prefilled issue inside the click (popup blockers), then save in the background.
    window.open(buildFeedbackTicket(c).issueUrl, '_blank', 'noopener');
    status.textContent = 'Opened a prefilled issue. No account? Use "Email instead".';
    void save(c).then(({ saved }) => {
      if (saved) status.textContent = `Saved ticket ${saved} and opened a prefilled issue. No account? Use "Email instead".`;
    });
  });
  $<HTMLButtonElement>('[data-fb-close]').addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => btn.focus());

  const open = (): void => {
    if (dlg.open) return;
    status.textContent = '';
    ticketBox.hidden = true;
    trainBox.checked = false; // consent is per ticket, never remembered
    refresh();
    dlg.showModal();
    sum.focus();
    void loadRecent();
  };
  btn.addEventListener('click', open);
  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement | null;
    if (e.key !== '?' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    open();
  });
  return { open, dialog: dlg };
}

/** Genga-zine drawer styling; falls back to the house palette when the page has no tokens. */
export const FEEDBACK_CSS = `.sk-fb-trigger{margin-left:auto;font:inherit;font-weight:700;min-height:36px;padding:6px 12px;border:2px solid var(--ink,#26170A);border-radius:999px;background:var(--plate,#FFF9ED);color:var(--ink,#26170A);box-shadow:2px 2px 0 var(--ink,#26170A);cursor:pointer}
.sk-fb-trigger:hover,.sk-fb-trigger:focus-visible{background:var(--verm,#F14E38);color:var(--plate,#FFF9ED)}
.sk-fb{width:min(560px,94vw);max-height:90vh;overflow:auto;padding:18px 20px;border:2px solid var(--ink,#26170A);border-radius:10px;background:var(--plate,#FFF9ED);color:var(--ink,#26170A);box-shadow:6px 6px 0 var(--ink,#26170A);font:15px/1.45 var(--serif,ui-serif,Georgia,serif)}
.sk-fb::backdrop{background:rgba(18,16,14,.45)}
.sk-fb-head{display:flex;align-items:center;gap:12px}.sk-fb-head h2{margin:0;font-size:22px}.sk-fb-head button{margin-left:auto}
.sk-fb fieldset{border:0;padding:0;margin:12px 0 0}.sk-fb legend,.sk-fb label[for]{display:block;font-weight:700;margin:12px 0 6px}
.sk-fb-pills{display:flex;flex-wrap:wrap;gap:6px}.sk-fb-pills label{position:relative}
.sk-fb-pills input{position:absolute;opacity:0;inset:0}.sk-fb-pills span{display:inline-block;min-height:32px;line-height:28px;padding:0 12px;border:2px solid var(--ink,#26170A);border-radius:999px;background:var(--paper,#F2EAD9)}
.sk-fb-pills input:checked+span{background:var(--ink,#26170A);color:var(--plate,#FFF9ED);box-shadow:2px 2px 0 var(--verm,#F14E38)}.sk-fb-pills input:focus-visible+span{outline:3px solid var(--cob,#1D3B72);outline-offset:2px}
.sk-fb input:not([type]),.sk-fb textarea{box-sizing:border-box;width:100%;font:inherit;padding:8px 10px;border:2px solid var(--ink,#26170A);border-radius:6px;background:#fff;color:inherit}
.sk-fb-check{display:flex;gap:8px;align-items:center;margin-top:12px;font-weight:700}.sk-fb-fine{margin:4px 0 0;font-size:13px;opacity:.8}
.sk-fb-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:14px}
.sk-fb button{font:inherit;font-weight:700;min-height:40px;padding:6px 14px;border:2px solid var(--ink,#26170A);border-radius:6px;background:var(--paper,#F2EAD9);color:var(--ink,#26170A);box-shadow:2px 2px 0 var(--ink,#26170A);cursor:pointer}
.sk-fb button.sk-fb-go{background:var(--verm,#F14E38);color:#fff}.sk-fb a{color:var(--cob,#1D3B72)}
.sk-fb-status{min-height:1.4em;font-weight:700}.sk-fb-ticket{min-height:120px;font:12px/1.4 var(--mono,ui-monospace,monospace)}
.sk-fb h3{margin:14px 0 4px;font-size:15px}.sk-fb-recent{margin:0;padding-left:18px;font-size:13px}`;
