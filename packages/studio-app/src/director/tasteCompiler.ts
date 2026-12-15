/**
 * Challenge #7 — Symbolic Taste Compiler & `episodes.jsonl` Prior Reader (`tasteCompiler.ts`).
 *
 * Induces compact, non-contradictory, human-readable production laws (`<= 12` rules, `<= 350` tokens)
 * from `DirectorTupleRecord[]` (`v1` proposed -> `v2` accepted revision chains via `deltaFromPrevId`):
 *  - Exponentially recency-weighted Empirical-Bayes posterior + MDL residual lift pruning.
 *  - Rejects untouched factory defaults and ~15% random artist noise whims (`0` noise rules).
 *  - Retires superseded rules within `<= 25` episodes of a mid-stream artist taste shift.
 *  - Provides fast backoff parameter priors keyed by `(cartridgeId, cameraMode, subject)`.
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  SAKUGRA_DIRECTOR_TUPLE_SCHEMA,
  resolveDirectorCorpusPath,
  type DirectorTuple,
} from './directorCorpusLogger.ts';

export type TasteParamValue = string | number | boolean | null;

/**
 * Compatible with `DirectorTuple` from `episodes.jsonl` while allowing concise in-memory records in tests.
 */
export interface DirectorTupleRecord {
  readonly schema?: string;
  readonly id: string;
  readonly ts?: string;
  readonly sessionId: string;
  readonly subject: string;
  readonly cartridgeId: string;
  readonly cameraMode: string;
  readonly detail?: number | null;
  readonly mocapMode?: string | null;
  readonly params?: Readonly<Record<string, TasteParamValue>>;
  readonly qa?: DirectorTuple['qa'];
  readonly deltaFromPrevId: string | null;
  readonly paramDelta?: Readonly<
    Record<string, { readonly from: TasteParamValue; readonly to: TasteParamValue }>
  > | null;
  readonly ai_generated_pixels?: number;
  readonly ai_generated_samples?: number;
}

export type ConditionAxis =
  | 'cartridgeId'
  | 'cameraMode'
  | 'subject'
  | 'mocapMode'
  | 'proposedCartridgeId'
  | 'proposedCameraMode';

export interface TasteConditionClause {
  readonly axis: ConditionAxis;
  readonly equals: string;
}

export interface SymbolicTasteRule {
  readonly id: string;
  readonly specificity: 0 | 1 | 2;
  readonly clauses: readonly TasteConditionClause[];
  readonly conditionKey: string;
  readonly targetParam: string;
  readonly targetValue: string | number | boolean;
  readonly posteriorConfidence: number;
  readonly recencySupportWeight: number;
  readonly mdlGainBits: number;
  readonly humanRule: string;
}

export interface TasteCompilerOptions {
  /** Recency half-life in episodes (default 11 -> retires superseded laws within <= 25 episodes). */
  readonly halfLifeEpisodes?: number;
  /** Minimum Empirical-Bayes posterior P(v2=V | cond) to emit a rule (default 0.48). */
  readonly minPosteriorConfidence?: number;
  /** Minimum recency-weighted active delta weight (default 0.55). */
  readonly minActiveDeltaWeight?: number;
  /** Maximum emitted production rules (default 12, hard cap 12). */
  readonly maxRules?: number;
  /** Maximum token budget for the compiled prompt block (default 350, hard cap 350). */
  readonly maxTokens?: number;
}

export interface CompiledTasteProfile {
  readonly rules: readonly SymbolicTasteRule[];
  readonly promptBlock: string;
  readonly estimatedTokens: number;
  readonly episodesAnalyzed: number;
  /** Recency-weighted parameter priors keyed by `${cartridgeId}|${cameraMode}|${subject}`. */
  readonly priorsByKey: Readonly<Record<string, Readonly<Record<string, string | number | boolean>>>>;
}

export interface TastePriorQuery {
  readonly cartridgeId?: string;
  readonly cameraMode?: string;
  readonly subject?: string;
  readonly mocapMode?: string;
}

export interface TastePriorLookupResult {
  readonly cartridgeId?: string;
  readonly cameraMode?: string;
  readonly detail?: number;
  readonly params: Record<string, string | number | boolean>;
  readonly appliedRuleIds: readonly string[];
  readonly exactPriorHit: boolean;
}

interface NormalizedEpisode {
  readonly epIndex: number;
  readonly weight: number;
  readonly v1: Record<string, TasteParamValue>;
  readonly v2: Record<string, TasteParamValue>;
  readonly subject: string;
  readonly proposedCartridgeId: string;
  readonly proposedCameraMode: string;
  readonly finalCartridgeId: string;
  readonly finalCameraMode: string;
  readonly finalMocapMode: string | null;
}

interface ValueCluster {
  representative: string | number | boolean;
  isNumeric: boolean;
  allIntegers: boolean;
  weightedSum: number;
  totalAgreeWeight: number;
  activeDeltaWeight: number;
  activeCount: number;
  agreeEpisodeIndices: number[];
  activeEpisodeIndices: number[];
}

const LOG2 = Math.LN2;
function log2(x: number): number {
  return Math.log(Math.max(1e-9, x)) / LOG2;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Conservative BPE/whitespace token estimator (counts words + punctuation chunks so <= 350 is strictly honored). */
export function estimateRuleTokens(text: string): number {
  if (!text.trim()) return 0;
  const chunks = text.trim().match(/[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g);
  return chunks ? chunks.length : 0;
}

/** Parse UTF-8 `episodes.jsonl` content into validated `DirectorTupleRecord[]` (skips blank/malformed/non-Zero-AI lines). */
export function parseDirectorEpisodesJsonl(jsonlText: string): DirectorTupleRecord[] {
  const out: DirectorTupleRecord[] = [];
  for (const line of jsonlText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as DirectorTupleRecord;
      if (!rec || typeof rec.id !== 'string') continue;
      if (rec.schema && rec.schema !== SAKUGRA_DIRECTOR_TUPLE_SCHEMA) continue;
      if ((rec.ai_generated_pixels ?? 0) !== 0 || (rec.ai_generated_samples ?? 0) !== 0) continue;
      out.push(rec);
    } catch {
      // Ignore torn lines
    }
  }
  return out;
}

/** Read `episodes.jsonl` from disk (defaults to `resolveDirectorCorpusPath()`; returns `[]` if missing). */
export function loadDirectorEpisodesFromDisk(filePath: string = resolveDirectorCorpusPath()): DirectorTupleRecord[] {
  try {
    if (!existsSync(filePath)) return [];
    return parseDirectorEpisodesJsonl(readFileSync(filePath, 'utf8'));
  } catch {
    return [];
  }
}

function flattenRecord(r: DirectorTupleRecord): Record<string, TasteParamValue> {
  const flat: Record<string, TasteParamValue> = {
    ...(r.params ?? {}),
    cartridgeId: r.cartridgeId,
    cameraMode: r.cameraMode,
  };
  if (r.detail !== undefined && r.detail !== null) flat.detail = r.detail;
  if (r.mocapMode !== undefined && r.mocapMode !== null) flat.mocapMode = r.mocapMode;
  return flat;
}

/**
 * Collapse `(v1 -> v2 -> ... -> vK)` revision chains linked by `deltaFromPrevId` into
 * chronological episodes (`epIndex = 0 .. E-1`) with exponential recency weights.
 */
function buildEpisodes(records: readonly DirectorTupleRecord[], halfLifeEpisodes: number): NormalizedEpisode[] {
  if (records.length === 0) return [];
  const byId = new Map<string, DirectorTupleRecord>();
  const hasChild = new Set<string>();

  for (const r of records) {
    if ((r.ai_generated_pixels ?? 0) !== 0 || (r.ai_generated_samples ?? 0) !== 0) continue;
    byId.set(r.id, r);
    if (r.deltaFromPrevId) hasChild.add(r.deltaFromPrevId);
  }

  // Every record that is NOT superseded by a child revision in `records` is an episode terminal `v2`.
  const terminals: DirectorTupleRecord[] = [];
  for (const r of records) {
    if (!byId.has(r.id)) continue;
    if (!hasChild.has(r.id)) terminals.push(r);
  }

  const E = terminals.length;
  const gamma = Math.pow(2, -1 / Math.max(1, halfLifeEpisodes));
  const episodes: NormalizedEpisode[] = [];

  for (let idx = 0; idx < E; idx++) {
    const term = terminals[idx];
    let root = term;
    const visited = new Set<string>([term.id]);
    while (root.deltaFromPrevId && byId.has(root.deltaFromPrevId) && !visited.has(root.deltaFromPrevId)) {
      visited.add(root.deltaFromPrevId);
      root = byId.get(root.deltaFromPrevId)!;
    }

    const v2 = flattenRecord(term);
    let v1: Record<string, TasteParamValue>;
    if (root.id !== term.id) {
      v1 = flattenRecord(root);
    } else if (term.paramDelta && Object.keys(term.paramDelta).length > 0) {
      // Standalone delta record whose predecessor fell outside the window
      v1 = { ...v2 };
      for (const [k, delta] of Object.entries(term.paramDelta)) {
        v1[k] = delta.from;
      }
    } else {
      v1 = { ...v2 };
    }

    const age = E - 1 - idx;
    const weight = Math.pow(gamma, age);

    episodes.push({
      epIndex: idx,
      weight,
      v1,
      v2,
      subject: term.subject,
      proposedCartridgeId: String(v1.cartridgeId ?? term.cartridgeId),
      proposedCameraMode: String(v1.cameraMode ?? term.cameraMode),
      finalCartridgeId: term.cartridgeId,
      finalCameraMode: term.cameraMode,
      finalMocapMode: term.mocapMode ?? null,
    });
  }

  return episodes;
}

function numericTolerance(v: number): number {
  return Math.abs(v) >= 10 ? Math.max(1.5, Math.abs(v) * 0.03) : 0.025;
}

function valuesMatch(a: TasteParamValue, b: string | number | boolean): boolean {
  if (a === null || a === undefined) return false;
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= numericTolerance(b);
  }
  return a === b;
}

function episodeMatchesClauses(
  ep: NormalizedEpisode,
  clauses: readonly TasteConditionClause[],
): boolean {
  for (const c of clauses) {
    switch (c.axis) {
      case 'cartridgeId':
        if (ep.finalCartridgeId !== c.equals) return false;
        break;
      case 'cameraMode':
        if (ep.finalCameraMode !== c.equals) return false;
        break;
      case 'subject':
        if (ep.subject !== c.equals) return false;
        break;
      case 'mocapMode':
        if ((ep.finalMocapMode ?? '') !== c.equals) return false;
        break;
      case 'proposedCartridgeId':
        if (ep.proposedCartridgeId !== c.equals) return false;
        break;
      case 'proposedCameraMode':
        if (ep.proposedCameraMode !== c.equals) return false;
        break;
    }
  }
  return true;
}

function conditionKeyOf(clauses: readonly TasteConditionClause[]): string {
  if (clauses.length === 0) return '*';
  return clauses.map((c) => `${c.axis}=${c.equals}`).join('&');
}

function formatValue(v: string | number | boolean): string {
  return typeof v === 'string' ? JSON.stringify(v) : String(v);
}

function formatHumanRule(
  id: string,
  clauses: readonly TasteConditionClause[],
  targetParam: string,
  targetValue: string | number | boolean,
  posterior: number,
): string {
  const condStr =
    clauses.length === 0
      ? 'ALWAYS'
      : `WHEN ${clauses.map((c) => `${c.axis}=${JSON.stringify(c.equals)}`).join(' AND ')}`;
  return `${id} [p=${posterior.toFixed(2)}]: ${condStr} -> SET ${targetParam}=${formatValue(targetValue)}`;
}

function enumerateCandidateConditions(
  episodes: readonly NormalizedEpisode[],
  targetParam: string,
): { specificity: 0 | 1 | 2; clauses: readonly TasteConditionClause[] }[] {
  const seen = new Set<string>();
  const out: { specificity: 0 | 1 | 2; clauses: readonly TasteConditionClause[] }[] = [
    { specificity: 0, clauses: [] },
  ];
  seen.add('*');

  const add = (clauses: TasteConditionClause[]) => {
    const key = conditionKeyOf(clauses);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ specificity: clauses.length as 1 | 2, clauses });
  };

  for (const ep of episodes) {
    // 1-clause state conditions (never condition a parameter directly on its own final value!)
    if (targetParam !== 'cartridgeId') add([{ axis: 'cartridgeId', equals: ep.finalCartridgeId }]);
    if (targetParam !== 'cameraMode') add([{ axis: 'cameraMode', equals: ep.finalCameraMode }]);
    if (targetParam !== 'subject') add([{ axis: 'subject', equals: ep.subject }]);
    if (targetParam !== 'mocapMode' && ep.finalMocapMode) {
      add([{ axis: 'mocapMode', equals: ep.finalMocapMode }]);
    }

    // 1-clause proposal-substitution conditions (e.g. proposed X -> replaced with Y)
    if (targetParam === 'cartridgeId' && ep.proposedCartridgeId !== ep.finalCartridgeId) {
      add([{ axis: 'proposedCartridgeId', equals: ep.proposedCartridgeId }]);
    }
    if (targetParam === 'cameraMode' && ep.proposedCameraMode !== ep.finalCameraMode) {
      add([{ axis: 'proposedCameraMode', equals: ep.proposedCameraMode }]);
    }

    // 2-clause conjunctions
    if (targetParam !== 'cartridgeId' && targetParam !== 'cameraMode') {
      add([
        { axis: 'cartridgeId', equals: ep.finalCartridgeId },
        { axis: 'cameraMode', equals: ep.finalCameraMode },
      ]);
    }
    if (targetParam !== 'cartridgeId' && targetParam !== 'subject') {
      add([
        { axis: 'cartridgeId', equals: ep.finalCartridgeId },
        { axis: 'subject', equals: ep.subject },
      ]);
    }
    if (targetParam !== 'cameraMode' && targetParam !== 'subject') {
      add([
        { axis: 'cameraMode', equals: ep.finalCameraMode },
        { axis: 'subject', equals: ep.subject },
      ]);
    }
  }

  return out;
}

function clusterTargetValues(
  matchingEpisodes: readonly NormalizedEpisode[],
  targetParam: string,
): ValueCluster[] {
  const clusters: ValueCluster[] = [];

  for (const ep of matchingEpisodes) {
    const val = ep.v2[targetParam];
    if (val === null || val === undefined) continue;
    const prevVal = ep.v1[targetParam];
    const isActiveDelta = !valuesMatch(prevVal ?? null, val);

    let hit: ValueCluster | undefined;
    for (const c of clusters) {
      if (valuesMatch(val, c.representative)) {
        hit = c;
        break;
      }
    }

    if (!hit) {
      hit = {
        representative: val,
        isNumeric: typeof val === 'number',
        allIntegers: typeof val === 'number' && Number.isInteger(val),
        weightedSum: typeof val === 'number' ? val * ep.weight : 0,
        totalAgreeWeight: ep.weight,
        activeDeltaWeight: isActiveDelta ? ep.weight : 0,
        activeCount: isActiveDelta ? 1 : 0,
        agreeEpisodeIndices: [ep.epIndex],
        activeEpisodeIndices: isActiveDelta ? [ep.epIndex] : [],
      };
      clusters.push(hit);
    } else {
      hit.totalAgreeWeight += ep.weight;
      hit.agreeEpisodeIndices.push(ep.epIndex);
      if (typeof val === 'number' && hit.isNumeric) {
        hit.weightedSum += val * ep.weight;
        if (!Number.isInteger(val)) hit.allIntegers = false;
        const mean = hit.weightedSum / hit.totalAgreeWeight;
        hit.representative = hit.allIntegers ? Math.round(mean) : round3(mean);
      }
      if (isActiveDelta) {
        hit.activeDeltaWeight += ep.weight;
        hit.activeCount += 1;
        hit.activeEpisodeIndices.push(ep.epIndex);
      }
    }
  }

  return clusters;
}

function clausesAreSubset(
  parentClauses: readonly TasteConditionClause[],
  childClauses: readonly TasteConditionClause[],
): boolean {
  if (parentClauses.length >= childClauses.length) return false;
  return parentClauses.every((pc) =>
    childClauses.some((cc) => cc.axis === pc.axis && cc.equals === pc.equals),
  );
}

/**
 * Compile `DirectorTupleRecord[]` into `<= 12` non-contradictory symbolic production rules
 * inside `<= 350` tokens plus recency-weighted `(cartridgeId, cameraMode, subject)` priors.
 */
export function compileTasteConstraints(
  records: readonly DirectorTupleRecord[],
  opts: TasteCompilerOptions = {},
): CompiledTasteProfile {
  const halfLifeEpisodes = opts.halfLifeEpisodes ?? 11;
  const minPosterior = opts.minPosteriorConfidence ?? 0.48;
  const minActiveWeight = opts.minActiveDeltaWeight ?? 0.55;
  const maxRules = Math.min(12, Math.max(1, opts.maxRules ?? 12));
  const maxTokens = Math.min(350, Math.max(32, opts.maxTokens ?? 350));

  const episodes = buildEpisodes(records, halfLifeEpisodes);
  if (episodes.length === 0) {
    return {
      rules: [],
      promptBlock: '',
      estimatedTokens: 0,
      episodesAnalyzed: 0,
      priorsByKey: {},
    };
  }

  // Discover every parameter key that experienced at least 2 active artist edits
  const activeCountsByParam = new Map<string, number>();
  for (const ep of episodes) {
    const keys = new Set([...Object.keys(ep.v1), ...Object.keys(ep.v2)]);
    for (const k of keys) {
      const v2Val = ep.v2[k];
      if (v2Val === null || v2Val === undefined) continue;
      if (!valuesMatch(ep.v1[k] ?? null, v2Val)) {
        activeCountsByParam.set(k, (activeCountsByParam.get(k) ?? 0) + 1);
      }
    }
  }

  interface RawCandidate {
    specificity: 0 | 1 | 2;
    clauses: readonly TasteConditionClause[];
    conditionKey: string;
    targetParam: string;
    targetValue: string | number | boolean;
    posterior: number;
    supportWeight: number;
    activeWeight: number;
    mdlGainBits: number;
    agreeSet: ReadonlySet<number>;
    activeIndices: readonly number[];
  }

  const selectedRules: RawCandidate[] = [];
  const alpha0 = 0.6;
  const p0 = 0.15;
  const complexityPenalty: Record<0 | 1 | 2, number> = { 0: 1.6, 1: 2.8, 2: 4.8 };

  for (const [targetParam, editCnt] of activeCountsByParam.entries()) {
    if (editCnt < 2) continue;
    const condTemplates = enumerateCandidateConditions(episodes, targetParam);
    const paramCandidates: RawCandidate[] = [];

    for (const tmpl of condTemplates) {
      const matching = episodes.filter((ep) => episodeMatchesClauses(ep, tmpl.clauses));
      if (matching.length < 2) continue;

      let condWeight = 0;
      for (const ep of matching) condWeight += ep.weight;
      if (condWeight < minActiveWeight) continue;

      const clusters = clusterTargetValues(matching, targetParam);
      if (clusters.length === 0) continue;

      // Pick the single winning value cluster for (condition, targetParam) -> guarantees non-contradiction per condition
      clusters.sort((a, b) => b.totalAgreeWeight - a.totalAgreeWeight);
      const best = clusters[0];
      if (best.activeCount < 2 || best.activeDeltaWeight < minActiveWeight) continue;

      const posterior = (best.totalAgreeWeight + alpha0 * p0) / (condWeight + alpha0);
      if (posterior < minPosterior) continue;

      // Baseline proposal frequency P_v1(targetValue | cond) before artist intervention
      let v1MatchWeight = 0;
      for (const ep of matching) {
        if (valuesMatch(ep.v1[targetParam] ?? null, best.representative)) {
          v1MatchWeight += ep.weight;
        }
      }
      const pBaseline = Math.max(0.06, Math.min(0.85, (v1MatchWeight + 0.25) / (condWeight + 1.0)));
      const mdlGainBits =
        best.totalAgreeWeight * Math.max(0, log2(posterior / pBaseline)) -
        complexityPenalty[tmpl.specificity];

      if (mdlGainBits <= 0.15) continue;

      paramCandidates.push({
        specificity: tmpl.specificity,
        clauses: tmpl.clauses,
        conditionKey: conditionKeyOf(tmpl.clauses),
        targetParam,
        targetValue: best.representative,
        posterior,
        supportWeight: best.totalAgreeWeight,
        activeWeight: best.activeDeltaWeight,
        mdlGainBits,
        agreeSet: new Set(best.agreeEpisodeIndices),
        activeIndices: best.activeEpisodeIndices,
      });
    }

    // MDL Hierarchy & Residual Set-Cover Pruning per targetParam:
    // Prefer simpler general rules unless a more specific rule overrides with a DIFFERENT value or explains uncovered edits.
    paramCandidates.sort((a, b) => {
      if (a.specificity !== b.specificity) return a.specificity - b.specificity;
      return b.mdlGainBits - a.mdlGainBits;
    });

    const keptForParam: RawCandidate[] = [];
    const explainedActiveEpisodes = new Set<number>();
    const weightByEp = new Map<number, number>(episodes.map((e) => [e.epIndex, e.weight]));

    for (const cand of paramCandidates) {
      // 1. Subsumption: if a kept parent rule already assigns the SAME value, prune redundant specialization
      const redundantWithParent = keptForParam.some(
        (parent) =>
          clausesAreSubset(parent.clauses, cand.clauses) &&
          valuesMatch(cand.targetValue, parent.targetValue),
      );
      if (redundantWithParent) continue;

      // 2. Check if this is an intentional exception override to a general rule (different value on strict subset)
      const isExceptionOverride = keptForParam.some(
        (parent) =>
          clausesAreSubset(parent.clauses, cand.clauses) &&
          !valuesMatch(cand.targetValue, parent.targetValue),
      );

      // 3. Residual unexplained active delta weight (prevents correlated axes from duplicating the same rule)
      let unexplainedWeight = 0;
      let unexplainedCount = 0;
      for (const epIdx of cand.activeIndices) {
        if (!explainedActiveEpisodes.has(epIdx) || isExceptionOverride) {
          unexplainedWeight += weightByEp.get(epIdx) ?? 0;
          unexplainedCount++;
        }
      }
      if (unexplainedCount < 2 || unexplainedWeight < minActiveWeight) continue;

      keptForParam.push(cand);
      for (const epIdx of cand.activeIndices) {
        explainedActiveEpisodes.add(epIdx);
      }
    }

    selectedRules.push(...keptForParam);
  }

  // Rank globally by MDL gain & posterior confidence, cap to <= 12 rules
  selectedRules.sort((a, b) => b.mdlGainBits - a.mdlGainBits || b.posterior - a.posterior);
  const topCandidates = selectedRules.slice(0, maxRules);

  // Order final rules cleanly from highest precedence (most specific) to general defaults, or assign IDs R1..Rk
  const rules: SymbolicTasteRule[] = [];
  const header = 'COMPILED ARTIST TASTE LAWS (empirical-Bayes MDL, most-specific wins):';
  const lines: string[] = [header];

  for (let i = 0; i < topCandidates.length; i++) {
    const c = topCandidates[i];
    const id = `R${i + 1}`;
    const post = round3(c.posterior);
    const humanRule = formatHumanRule(id, c.clauses, c.targetParam, c.targetValue, post);
    const candidatePrompt = [...lines, humanRule].join('\n');
    if (estimateRuleTokens(candidatePrompt) > maxTokens) {
      break;
    }
    lines.push(humanRule);
    rules.push({
      id,
      specificity: c.specificity,
      clauses: c.clauses,
      conditionKey: c.conditionKey,
      targetParam: c.targetParam,
      targetValue: c.targetValue,
      posteriorConfidence: post,
      recencySupportWeight: round3(c.supportWeight),
      mdlGainBits: round3(c.mdlGainBits),
      humanRule,
    });
  }

  const promptBlock = rules.length > 0 ? lines.join('\n') : '';
  const estimatedTokens = estimateRuleTokens(promptBlock);

  // Build recency-weighted parameter priors keyed by `${cartridgeId}|${cameraMode}|${subject}`
  const bucketEpisodes = new Map<string, NormalizedEpisode[]>();
  for (const ep of episodes) {
    const key = `${ep.finalCartridgeId}|${ep.finalCameraMode}|${ep.subject}`;
    let arr = bucketEpisodes.get(key);
    if (!arr) {
      arr = [];
      bucketEpisodes.set(key, arr);
    }
    arr.push(ep);
  }

  const priorsByKey: Record<string, Record<string, string | number | boolean>> = {};
  for (const [key, epList] of bucketEpisodes.entries()) {
    const paramNames = new Set<string>();
    for (const ep of epList) {
      for (const k of Object.keys(ep.v2)) {
        if (k === 'cartridgeId' || k === 'cameraMode') continue;
        paramNames.add(k);
      }
    }
    const priorParams: Record<string, string | number | boolean> = {};
    for (const pName of paramNames) {
      const clusters = clusterTargetValues(epList, pName);
      if (clusters.length === 0) continue;
      clusters.sort((a, b) => b.totalAgreeWeight - a.totalAgreeWeight);
      priorParams[pName] = clusters[0].representative;
    }
    priorsByKey[key] = priorParams;
  }

  return {
    rules,
    promptBlock,
    estimatedTokens,
    episodesAnalyzed: episodes.length,
    priorsByKey,
  };
}

/**
 * Look up compiled default parameter priors and applicable symbolic taste laws for `(cartridgeId, cameraMode, subject)`.
 */
export function lookupTastePrior(
  profileOrRecords: CompiledTasteProfile | readonly DirectorTupleRecord[],
  query: TastePriorQuery,
  compilerOpts?: TasteCompilerOptions,
): TastePriorLookupResult {
  const profile = Array.isArray(profileOrRecords)
    ? compileTasteConstraints(profileOrRecords, compilerOpts)
    : (profileOrRecords as CompiledTasteProfile);

  let effectiveCartridgeId = query.cartridgeId;
  let effectiveCameraMode = query.cameraMode;
  let effectiveDetail: number | undefined;
  const params: Record<string, string | number | boolean> = {};
  const appliedRuleIds: string[] = [];

  // 1. Seed from exact `(cartridgeId, cameraMode, subject)` recency prior when available
  const exactKey = `${query.cartridgeId ?? ''}|${query.cameraMode ?? ''}|${query.subject ?? ''}`;
  const exactPrior = profile.priorsByKey[exactKey];
  const exactPriorHit = Boolean(exactPrior);
  if (exactPrior) {
    for (const [k, v] of Object.entries(exactPrior)) {
      if (k === 'detail' && typeof v === 'number') effectiveDetail = v;
      else params[k] = v;
    }
  }

  // 2. Apply matching symbolic taste rules from general (specificity 0) -> specific (specificity 2)
  // so specialized exceptions deterministically override broad defaults.
  const orderedRules = [...profile.rules].sort(
    (a, b) => a.specificity - b.specificity || a.posteriorConfidence - b.posteriorConfidence,
  );

  // Two-pass evaluation so substitution rules on `cartridgeId`/`cameraMode` update context for downstream param rules
  for (let pass = 0; pass < 2; pass++) {
    for (const rule of orderedRules) {
      const isContextTarget = rule.targetParam === 'cartridgeId' || rule.targetParam === 'cameraMode';
      if ((pass === 0) !== isContextTarget) continue;

      const matches = rule.clauses.every((c) => {
        switch (c.axis) {
          case 'cartridgeId':
            return effectiveCartridgeId === c.equals;
          case 'cameraMode':
            return effectiveCameraMode === c.equals;
          case 'subject':
            return query.subject === c.equals;
          case 'mocapMode':
            return query.mocapMode === c.equals;
          case 'proposedCartridgeId':
            return query.cartridgeId === c.equals;
          case 'proposedCameraMode':
            return query.cameraMode === c.equals;
        }
      });
      if (!matches) continue;

      appliedRuleIds.push(rule.id);
      if (rule.targetParam === 'cartridgeId' && typeof rule.targetValue === 'string') {
        effectiveCartridgeId = rule.targetValue;
      } else if (rule.targetParam === 'cameraMode' && typeof rule.targetValue === 'string') {
        effectiveCameraMode = rule.targetValue;
      } else if (rule.targetParam === 'detail' && typeof rule.targetValue === 'number') {
        effectiveDetail = rule.targetValue;
      } else {
        params[rule.targetParam] = rule.targetValue;
      }
    }
  }

  return {
    ...(effectiveCartridgeId ? { cartridgeId: effectiveCartridgeId } : {}),
    ...(effectiveCameraMode ? { cameraMode: effectiveCameraMode } : {}),
    ...(effectiveDetail !== undefined ? { detail: effectiveDetail } : {}),
    params,
    appliedRuleIds,
    exactPriorHit,
  };
}
