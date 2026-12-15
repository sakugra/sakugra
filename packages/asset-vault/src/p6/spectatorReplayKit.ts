/**
 * Pure, game-agnostic deterministic Spectator Board Replay Kit (`W3-C2`).
 *
 * Replays any turn-based board game log through a `RulesAdapter<S>`, verifies
 * `adapter.hashState(nextState) === move.stateHash` at every ply, produces
 * verified board snapshots + clamped `[-1, 1]` eval-bar telemetry, and ships
 * the built-in `GRID_DUEL_ADAPTER` 6x6 tactical duel reference adapter.
 *
 * Math & determinism law: pure `detMath` (`exp`, `clamp`) + IEEE-exact ops only;
 * zero `Math.sin/cos/exp/pow/hypot/random` and zero `node:*` imports.
 */
import { canonicalJson, clamp, exp, sha256Hex, utf8 } from '@sakugra/contracts';

export interface ReplayPlayer {
  readonly id: string;
  readonly label: string;
  readonly accentHex: string;
}

export interface ReplayMove {
  readonly ply: number;
  readonly actor: string;
  readonly action: string;
  readonly evalCp?: number;
  readonly capture?: boolean;
  readonly check?: boolean;
  readonly decisive?: boolean;
  readonly stateHash: string;
  readonly note?: string;
}

export interface ReplayLog {
  readonly slug: string;
  readonly game: string;
  readonly seed: number;
  readonly bpm: number;
  readonly width?: number;
  readonly height?: number;
  readonly players: readonly [ReplayPlayer, ReplayPlayer];
  readonly moves: readonly ReplayMove[];
  readonly result: {
    readonly winner: string | 'draw';
    readonly reason: string;
  };
}

export interface ReplayBoardCell {
  readonly col: number;
  readonly row: number;
  readonly owner: number;
  readonly piece: string;
  readonly highlight?: boolean;
}

export interface ReplayBoardSnapshot {
  readonly cols: number;
  readonly rows: number;
  readonly cells: readonly ReplayBoardCell[];
}

export interface RulesAdapter<S> {
  initialState(seed: number): S;
  applyMove(state: S, actor: string, action: string): S;
  hashState(state: S): string;
  boardCells(state: S): ReplayBoardSnapshot;
}

export interface VerifiedReplayPly {
  readonly ply: number;
  readonly actor: string;
  readonly actorIndex: 0 | 1;
  readonly action: string;
  readonly evalCp: number;
  readonly evalBar: number;
  readonly evalSwing: number;
  readonly capture: boolean;
  readonly check: boolean;
  readonly decisive: boolean;
  readonly stateHash: string;
  readonly note?: string;
  readonly board: ReplayBoardSnapshot;
}

export interface VerifiedReplayMatch {
  readonly slug: string;
  readonly game: string;
  readonly seed: number;
  readonly bpm: number;
  readonly players: readonly [ReplayPlayer, ReplayPlayer];
  readonly result: ReplayLog['result'];
  readonly initialHash: string;
  readonly initialBoard: ReplayBoardSnapshot;
  readonly plies: readonly VerifiedReplayPly[];
  readonly evalSeries: readonly number[];
}

/** Deterministic hyperbolic tangent via `detMath.exp`, clamped cleanly to [-1, 1]. */
export function detTanh(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : x < 0 ? -1 : 0;
  if (x === 0) return 0;
  if (x < 0) return -detTanh(-x);
  if (x > 20) return 1;
  const e2 = exp(-2 * x);
  return clamp((1 - e2) / (1 + e2), -1, 1);
}

/** Map centipawn advantage (positive favors player 0) to normalized eval-bar scalar in [-1, 1]. */
export function evalCpToBar(evalCp: number): number {
  return detTanh(evalCp / 400);
}

/**
 * Replay every ply of `log` through `adapter`, verifying `adapter.hashState(nextState) === move.stateHash`
 * at every step. Throws a crisp deterministic error on invalid logs, illegal moves, or mismatched hashes.
 */
export function verifyAndReplayMatch<S>(log: ReplayLog, adapter: RulesAdapter<S>): VerifiedReplayMatch {
  const [p0, p1] = log.players;
  if (!p0.id || !p1.id || p0.id === p1.id) {
    throw new Error('ReplayLog players must have two distinct non-empty ids');
  }
  if (!Number.isFinite(log.bpm) || log.bpm <= 0) {
    throw new Error(`ReplayLog bpm must be positive and finite (got ${String(log.bpm)})`);
  }
  if (!Number.isFinite(log.seed)) {
    throw new Error(`ReplayLog seed must be finite (got ${String(log.seed)})`);
  }
  if (log.moves.length === 0) {
    throw new Error('ReplayLog must contain at least one move');
  }
  if (log.result.winner !== 'draw' && log.result.winner !== p0.id && log.result.winner !== p1.id) {
    throw new Error(`ReplayLog result.winner "${log.result.winner}" does not match players or "draw"`);
  }

  let state = adapter.initialState(log.seed);
  const initialHash = adapter.hashState(state);
  const initialBoard = adapter.boardCells(state);

  const plies: VerifiedReplayPly[] = [];
  const evalSeries: number[] = [];
  let prevPly = -1;
  let prevEvalCp = 0;
  let prevEvalBar = 0;

  for (const move of log.moves) {
    if (!Number.isInteger(move.ply) || move.ply < 0 || move.ply <= prevPly) {
      throw new Error(`ReplayLog ply numbers must be strictly increasing non-negative integers (got ${String(move.ply)})`);
    }
    if (move.actor !== p0.id && move.actor !== p1.id) {
      throw new Error(`ReplayLog unknown actor "${move.actor}" at ply ${move.ply}`);
    }
    const actorIndex: 0 | 1 = move.actor === p0.id ? 0 : 1;
    const nextState = adapter.applyMove(state, move.actor, move.action);
    const actualHash = adapter.hashState(nextState);
    if (actualHash !== move.stateHash) {
      throw new Error(
        `Replay stateHash mismatch at ply ${move.ply} (${move.actor} ${move.action}): expected ${move.stateHash}, got ${actualHash}`,
      );
    }

    const evalCp = move.evalCp !== undefined && Number.isFinite(move.evalCp) ? move.evalCp : prevEvalCp;
    const evalBar = move.evalCp !== undefined && Number.isFinite(move.evalCp) ? evalCpToBar(evalCp) : prevEvalBar;
    const evalSwing = Math.abs(evalBar - prevEvalBar);
    const board = adapter.boardCells(nextState);

    plies.push({
      ply: move.ply,
      actor: move.actor,
      actorIndex,
      action: move.action,
      evalCp,
      evalBar,
      evalSwing,
      capture: Boolean(move.capture),
      check: Boolean(move.check),
      decisive: Boolean(move.decisive),
      stateHash: actualHash,
      ...(move.note !== undefined ? { note: move.note } : {}),
      board,
    });
    evalSeries.push(evalBar);

    state = nextState;
    prevPly = move.ply;
    prevEvalCp = evalCp;
    prevEvalBar = evalBar;
  }

  return {
    slug: log.slug,
    game: log.game,
    seed: log.seed,
    bpm: log.bpm,
    players: log.players,
    result: log.result,
    initialHash,
    initialBoard,
    plies,
    evalSeries,
  };
}

// ---------------------------------------------------------------------------
// Built-in reference adapter: GRID_DUEL_ADAPTER (6x6 tactical duel)
// ---------------------------------------------------------------------------

export interface GridDuelCell {
  readonly owner: number;
  readonly piece: string;
}

export interface GridDuelState {
  readonly seed: number;
  readonly ply: number;
  readonly turn: 0 | 1;
  readonly actorIds: readonly [string | undefined, string | undefined];
  readonly cells: readonly GridDuelCell[];
  readonly highlights: readonly number[];
}

const GRID_SIZE = 6;
const EMPTY_CELL: GridDuelCell = { owner: 0, piece: '' };

function gridIndex(col: number, row: number): number {
  return row * GRID_SIZE + col;
}

function parseSquare(token: string): { col: number; row: number } {
  if (!/^[a-f][1-6]$/.test(token)) {
    throw new Error(`GridDuel invalid square "${token}" (expected [a-f][1-6])`);
  }
  const col = token.charCodeAt(0) - 97;
  const row = GRID_SIZE - Number(token[1]);
  return { col, row };
}

function isLegalPieceStep(
  piece: string,
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number,
  cells: readonly GridDuelCell[],
): boolean {
  const dc = toCol - fromCol;
  const dr = toRow - fromRow;
  const absC = Math.abs(dc);
  const absR = Math.abs(dr);
  if (absC === 0 && absR === 0) return false;

  switch (piece) {
    case 'P':
    case 'K':
      return absC <= 1 && absR <= 1;
    case 'N':
      return (absC === 2 && absR === 1) || (absC === 1 && absR === 2);
    case 'R': {
      if (dc !== 0 && dr !== 0) return false;
      const stepC = dc === 0 ? 0 : dc > 0 ? 1 : -1;
      const stepR = dr === 0 ? 0 : dr > 0 ? 1 : -1;
      for (let c = fromCol + stepC, r = fromRow + stepR; c !== toCol || r !== toRow; c += stepC, r += stepR) {
        if (cells[gridIndex(c, r)].owner !== 0) return false;
      }
      return true;
    }
    default:
      return false;
  }
}

export const GRID_DUEL_ADAPTER: RulesAdapter<GridDuelState> = {
  initialState(seed: number): GridDuelState {
    const cells: GridDuelCell[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, () => EMPTY_CELL);
    // Player 1 (owner = 1) starts at bottom ranks (rows 4-5, ranks 1-2).
    cells[gridIndex(0, 5)] = { owner: 1, piece: 'R' }; // a1
    cells[gridIndex(2, 5)] = { owner: 1, piece: 'K' }; // c1
    cells[gridIndex(4, 5)] = { owner: 1, piece: 'N' }; // e1
    cells[gridIndex(3, 4)] = { owner: 1, piece: 'P' }; // d2

    // Player 2 (owner = 2) starts at top ranks (rows 0-1, ranks 5-6).
    cells[gridIndex(1, 0)] = { owner: 2, piece: 'N' }; // b6
    cells[gridIndex(3, 0)] = { owner: 2, piece: 'K' }; // d6
    cells[gridIndex(5, 0)] = { owner: 2, piece: 'R' }; // f6
    cells[gridIndex(2, 1)] = { owner: 2, piece: 'P' }; // c5

    return {
      seed,
      ply: 0,
      turn: 0,
      actorIds: [undefined, undefined],
      cells,
      highlights: [],
    };
  },

  applyMove(state: GridDuelState, actor: string, action: string): GridDuelState {
    const expectedId = state.actorIds[state.turn];
    const otherId = state.actorIds[state.turn === 0 ? 1 : 0];
    if (expectedId !== undefined && expectedId !== actor) {
      throw new Error(`GridDuel turn ${state.turn} expected actor "${expectedId}", got "${actor}"`);
    }
    if (otherId !== undefined && otherId === actor) {
      throw new Error(`GridDuel actor "${actor}" cannot move twice in a row`);
    }

    const match = /^([a-f][1-6])[-x]([a-f][1-6])$/.exec(action.trim());
    if (!match) {
      throw new Error(`GridDuel invalid action "${action}" (expected e.g. "d2-d3" or "d3xc4")`);
    }
    const from = parseSquare(match[1]);
    const to = parseSquare(match[2]);
    const fromIdx = gridIndex(from.col, from.row);
    const toIdx = gridIndex(to.col, to.row);

    const activeOwner = state.turn + 1;
    const moving = state.cells[fromIdx];
    if (moving.owner !== activeOwner || !moving.piece) {
      throw new Error(`GridDuel illegal move "${action}" for "${actor}": no friendly piece on ${match[1]}`);
    }
    const target = state.cells[toIdx];
    if (target.owner === activeOwner) {
      throw new Error(`GridDuel illegal move "${action}" for "${actor}": destination ${match[2]} occupied by ally`);
    }
    if (!isLegalPieceStep(moving.piece, from.col, from.row, to.col, to.row, state.cells)) {
      throw new Error(`GridDuel illegal move "${action}" for ${moving.piece}`);
    }

    const nextCells = state.cells.slice();
    const promoted = moving.piece === 'P' && ((activeOwner === 1 && to.row === 0) || (activeOwner === 2 && to.row === GRID_SIZE - 1));
    nextCells[fromIdx] = EMPTY_CELL;
    nextCells[toIdx] = { owner: activeOwner, piece: promoted ? 'R' : moving.piece };

    const nextActors: [string | undefined, string | undefined] = [state.actorIds[0], state.actorIds[1]];
    nextActors[state.turn] = actor;

    return {
      seed: state.seed,
      ply: state.ply + 1,
      turn: state.turn === 0 ? 1 : 0,
      actorIds: nextActors,
      cells: nextCells,
      highlights: [fromIdx, toIdx],
    };
  },

  hashState(state: GridDuelState): string {
    return sha256Hex(utf8(canonicalJson({
      adapter: 'grid_duel_v1',
      seed: state.seed,
      ply: state.ply,
      turn: state.turn,
      actorIds: state.actorIds,
      cells: state.cells,
    })));
  },

  boardCells(state: GridDuelState): ReplayBoardSnapshot {
    const highlightSet = new Set(state.highlights);
    const cells: ReplayBoardCell[] = state.cells.map((cell, idx) => ({
      col: idx % GRID_SIZE,
      row: Math.floor(idx / GRID_SIZE),
      owner: cell.owner,
      piece: cell.piece,
      ...(highlightSet.has(idx) ? { highlight: true } : {}),
    }));
    return { cols: GRID_SIZE, rows: GRID_SIZE, cells };
  },
};

const SAMPLE_SCRIPT = [
  { p: 0, action: 'd2-d3', evalCp: 25, note: 'Vanguard claims center' },
  { p: 1, action: 'c5-c4', evalCp: 10, note: 'Counter-advance' },
  { p: 0, action: 'e1-f3', evalCp: 45, note: 'Strider flank leap' },
  { p: 1, action: 'b6-d5', evalCp: -15, note: 'Strider outpost' },
  { p: 0, action: 'd3xc4', evalCp: 180, capture: true, note: 'Center capture' },
  { p: 1, action: 'f6-f3', evalCp: -120, capture: true, note: 'Lancer takes flank strider' },
  { p: 0, action: 'a1-a5', evalCp: -40, note: 'Lancer infiltrates fifth rank' },
  { p: 1, action: 'd5-e3', evalCp: -90, note: 'Strider pivots to center' },
  { p: 0, action: 'c4-d5', evalCp: 240, check: true, note: 'Vanguard strikes commander' },
  { p: 1, action: 'd6-c5', evalCp: 190, note: 'Commander steps aside' },
  { p: 0, action: 'a5xc5', evalCp: 1200, capture: true, decisive: true, note: 'Lancer captures commander' },
] as const;

/** Build a verified turnkey `GRID_DUEL_ADAPTER` replay log for proofs and tests. */
export function createGridDuelSampleLog(opts?: {
  readonly slug?: string;
  readonly seed?: number;
  readonly bpm?: number;
  readonly players?: readonly [ReplayPlayer, ReplayPlayer];
}): ReplayLog {
  const seed = opts?.seed ?? 1337;
  const bpm = opts?.bpm ?? 120;
  const players: readonly [ReplayPlayer, ReplayPlayer] = opts?.players ?? [
    { id: 'vermilion_ai', label: 'VERMILION-MCTS', accentHex: 'D6361F' },
    { id: 'cobalt_ai', label: 'COBALT-NNUE', accentHex: '1E3F73' },
  ];

  let state = GRID_DUEL_ADAPTER.initialState(seed);
  const moves: ReplayMove[] = SAMPLE_SCRIPT.map((step, index) => {
    const actor = players[step.p].id;
    state = GRID_DUEL_ADAPTER.applyMove(state, actor, step.action);
    return {
      ply: index + 1,
      actor,
      action: step.action,
      evalCp: step.evalCp,
      ...('capture' in step ? { capture: step.capture } : {}),
      ...('check' in step ? { check: step.check } : {}),
      ...('decisive' in step ? { decisive: step.decisive } : {}),
      stateHash: GRID_DUEL_ADAPTER.hashState(state),
      note: step.note,
    };
  });

  return {
    slug: opts?.slug ?? 'grid-duel-alpha',
    game: 'GRID DUEL 6X6',
    seed,
    bpm,
    width: 1080,
    height: 1920,
    players,
    moves,
    result: {
      winner: players[0].id,
      reason: 'Commander captured on c5',
    },
  };
}
