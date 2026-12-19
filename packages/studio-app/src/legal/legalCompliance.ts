/** Third-party trademark and premature registration-symbol scan for user-facing text. */
export type LegalIssueKind = 'trademark' | 'font' | 'emoji' | 'notice' | 'license';
export interface LegalIssue {
  readonly kind: LegalIssueKind;
  readonly label: string;
  readonly detail: string;
}

export const THIRD_PARTY_TRADEMARKS = [
  'Winamp', 'Sony', 'MiniDisc', 'PlayStation', 'PS1', 'Obra Dinn', 'Spider-Verse', 'Akira',
  'Teenage Engineering', 'Studio Ghibli', 'Stripe Press', 'Pixar', 'Nintendo',
] as const;

// `\b` treats `_` as a word char, so internal ids such as `ps1_affine_wobble` / `maritime_1bit_legacy` do not trip.
const TRADEMARK_RES = THIRD_PARTY_TRADEMARKS.map((t) => ({ t, re: new RegExp(`\\b${t.replace(/[-\s]/g, '[-\\s]?')}\\b`, 'i') }));
/** Sakugra's marks are unregistered: `™` only. Any `®` (raw, entity or escape) is a premature registration claim. */
const REGISTERED_RE = /®|&reg;|&#174;|&#xae;|\\u00ae/i;

/** Every third-party trademark (and any premature `®`) found in `text`, labelled for the report. */
export function scanTextForLegalIssues(text: string, label: string): LegalIssue[] {
  const issues: LegalIssue[] = TRADEMARK_RES.filter(({ re }) => re.test(text)).map(({ t }) => ({ kind: 'trademark' as const, label, detail: `third-party trademark "${t}"` }));
  return [...issues, ...scanRegistrationSymbol(text, label)];
}

/** Flags `Sakugra®`-style registration symbols; use `™` until a registration actually issues. */
export function scanRegistrationSymbol(text: string, label: string): LegalIssue[] {
  return REGISTERED_RE.test(text) ? [{ kind: 'trademark', label, detail: 'premature ® registration symbol; use ™ for unregistered marks' }] : [];
}

