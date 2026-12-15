/**
 * Exact Integer Bjorklund Euclidean Rhythm & Polymetric Grid Generator (`compose/polymeter.ts`).
 *
 * Implements Bjorklund's Euclidean rhythm algorithm using pure integer arrays (zero floats)
 * and polymetric multi-bar grid expansion for `S-F1` (`5/16`, `7/16`, `3+3+2`) and `S-C1`.
 */

export interface BjorklundResult {
  readonly pulses: number;
  readonly steps: number;
  readonly rotation: number;
  readonly pattern: readonly boolean[];
  /** Step-accurate grid string (`X` = pulse, `.` = rest), e.g. `X..X..X.` for `(3, 8)`. */
  readonly grid: string;
  /** 16-step bar grid string (`X` = primary cycle accent, `x` = secondary pulse, `.` = rest). */
  readonly grid16: string;
}

export interface PolymetricGridResult {
  readonly grid: string;
  readonly steps: readonly boolean[];
  readonly barGrids: readonly string[];
  readonly patternLength: number;
  readonly totalSteps: number;
  readonly accentInterval: number;
  readonly cycleLengthSteps: number;
  readonly phaseOffsetAtEnd: number;
}

/** Exact integer greatest common divisor. */
export function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

/** Exact integer least common multiple for polymetric cycle lengths. */
export function lcmInt(a: number, b: number): number {
  const x = Math.abs(Math.trunc(a));
  const y = Math.abs(Math.trunc(b));
  if (x === 0 || y === 0) return 0;
  return (x / gcdInt(x, y)) * y;
}

/** Rotate a boolean step array circularly by integer `rotation` (positive rotates right). */
function rotateSteps(raw: readonly boolean[], rotation: number): boolean[] {
  const n = raw.length;
  if (n === 0) return [];
  const shift = ((Math.trunc(rotation) % n) + n) % n;
  const out = new Array<boolean>(n);
  for (let i = 0; i < n; i++) {
    out[i] = raw[(i - shift + n) % n];
  }
  return out;
}

/** Convert a boolean pulse pattern into a 16-step grid (`X` on cycle accents, `x` on other hits, `.` rest). */
function toGrid16(pattern: readonly boolean[]): string {
  const n = pattern.length;
  if (n === 0) return '.'.repeat(16);
  let out = '';
  for (let i = 0; i < 16; i++) {
    const hit = pattern[i % n];
    if (!hit) {
      out += '.';
    } else if (i % n === 0 || i === 0) {
      out += 'X';
    } else {
      out += 'x';
    }
  }
  return out;
}

/**
 * Exact integer Bjorklund Euclidean rhythm generator `E(pulses, steps, rotation)`.
 *
 * Examples:
 *  - `bjorklund(3, 8)` -> `pattern: [T,F,F,T,F,F,T,F]`, `grid: 'X..X..X.'`, `grid16: 'X..x..x.X..x..x.'`
 *  - `bjorklund(5, 16)` -> 5 evenly distributed pulses across 16 steps (`X..X..X..X..X...`)
 */
export function bjorklund(pulses: number, steps: number, rotation = 0): BjorklundResult {
  const n = Math.trunc(steps);
  if (n <= 0) {
    throw new Error(`bjorklund: steps must be a positive integer, got ${steps}`);
  }
  const k = Math.max(0, Math.min(n, Math.trunc(pulses)));
  const rot = Math.trunc(rotation);

  let raw: boolean[];
  if (k === 0) {
    raw = new Array<boolean>(n).fill(false);
  } else if (k === n) {
    raw = new Array<boolean>(n).fill(true);
  } else {
    let groups: boolean[][] = [];
    for (let i = 0; i < k; i++) groups.push([true]);
    let remainder: boolean[][] = [];
    for (let i = 0; i < n - k; i++) remainder.push([false]);

    while (remainder.length > 1) {
      const pairs = Math.min(groups.length, remainder.length);
      const nextGroups: boolean[][] = [];
      for (let i = 0; i < pairs; i++) {
        nextGroups.push([...groups[i], ...remainder[i]]);
      }
      const nextRemainder: boolean[][] = [];
      if (groups.length > pairs) {
        for (let i = pairs; i < groups.length; i++) {
          nextRemainder.push(groups[i]);
        }
      } else {
        for (let i = pairs; i < remainder.length; i++) {
          nextRemainder.push(remainder[i]);
        }
      }
      groups = nextGroups;
      remainder = nextRemainder;
    }

    raw = [];
    for (let i = 0; i < groups.length; i++) {
      for (let j = 0; j < groups[i].length; j++) {
        raw.push(groups[i][j]);
      }
    }
    for (let i = 0; i < remainder.length; i++) {
      for (let j = 0; j < remainder[i].length; j++) {
        raw.push(remainder[i][j]);
      }
    }
  }

  const pattern = rotateSteps(raw, rot);
  let grid = '';
  for (let i = 0; i < pattern.length; i++) {
    grid += pattern[i] ? 'X' : '.';
  }
  const grid16 = toGrid16(pattern);

  return {
    pulses: k,
    steps: n,
    rotation: rot,
    pattern,
    grid,
    grid16,
  };
}

/** Normalize boolean or grid-string pattern input into a boolean pulse array. */
function normalizePatternSteps(patternSteps: readonly boolean[] | string): boolean[] {
  if (typeof patternSteps === 'string') {
    const out: boolean[] = [];
    for (let i = 0; i < patternSteps.length; i++) {
      const ch = patternSteps[i];
      out.push(ch !== '.' && ch !== ' ' && ch !== '_' && ch !== '-');
    }
    return out;
  }
  return patternSteps.map((v) => Boolean(v));
}

/**
 * Expand a polymetric pattern (e.g. `5/16`, `7/16`, or `3+3+2`) across `totalBarSteps`
 * with deterministic accent placement every `accentInterval` steps.
 *
 * Produces both the full continuous grid string (`X`/`x`/`.`), boolean pulse array, and
 * 16-step per-bar slices for direct consumption by `Pattern.grid`.
 */
export function expandPolymetricGrid(
  patternSteps: readonly boolean[] | string,
  totalBarSteps: number,
  accentInterval = 4,
  stepsPerBar = 16,
): PolymetricGridResult {
  const base = normalizePatternSteps(patternSteps);
  if (base.length === 0) {
    throw new Error('expandPolymetricGrid: patternSteps must be non-empty');
  }
  const total = Math.trunc(totalBarSteps);
  if (total <= 0) {
    throw new Error(`expandPolymetricGrid: totalBarSteps must be positive, got ${totalBarSteps}`);
  }
  const accentStep = Math.max(1, Math.trunc(accentInterval));
  const barLen = Math.max(1, Math.trunc(stepsPerBar));

  const steps = new Array<boolean>(total);
  let grid = '';

  for (let i = 0; i < total; i++) {
    const patIdx = i % base.length;
    const active = base[patIdx];
    steps[i] = active;
    if (!active) {
      grid += '.';
    } else if (i % accentStep === 0 || patIdx === 0) {
      grid += 'X';
    } else {
      grid += 'x';
    }
  }

  const barGrids: string[] = [];
  for (let start = 0; start < total; start += barLen) {
    barGrids.push(grid.slice(start, Math.min(total, start + barLen)));
  }

  return {
    grid,
    steps,
    barGrids,
    patternLength: base.length,
    totalSteps: total,
    accentInterval: accentStep,
    cycleLengthSteps: lcmInt(base.length, barLen),
    phaseOffsetAtEnd: total % base.length,
  };
}

/** Canonical Euclidean & polymetric presets for `S-F1` (Gilded Grid) and `S-C1` (Phosphor Break). */
export const POLYMETER_PRESETS = {
  /** `3+3+2` tresillo backbone (`S-B1`, `S-F1`). */
  tresillo_332: () => bjorklund(3, 8, 0),
  /** `5/16` polymetric pulse for `S-F1` gilded optical grids. */
  gilded_5_16: () => bjorklund(2, 5, 0),
  /** `7/16` polymetric cross-accent for `S-F1` brass-plate patterns. */
  gilded_7_16: () => bjorklund(3, 7, 0),
  /** `5-in-16` Euclidean break pulse for `S-C1` Phosphor Break. */
  break_5_16: () => bjorklund(5, 16, 0),
  /** `7-in-16` syncopated snare/hat matrix for `S-C1`. */
  break_7_16: () => bjorklund(7, 16, 1),
} as const;
