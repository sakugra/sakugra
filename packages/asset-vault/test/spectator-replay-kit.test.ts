import { describe, expect, it } from 'vitest';
import {
  GRID_DUEL_ADAPTER,
  createGridDuelSampleLog,
  evalCpToBar,
  verifyAndReplayMatch,
  type ReplayLog,
  type RulesAdapter,
} from '../src/p6/spectatorReplayKit.ts';

describe('spectatorReplayKit', () => {
  it('verifies and replays a full valid GRID_DUEL_ADAPTER match with eval-bar telemetry', () => {
    const log = createGridDuelSampleLog();
    const verified = verifyAndReplayMatch(log, GRID_DUEL_ADAPTER);

    expect(verified.slug).toBe('grid-duel-alpha');
    expect(verified.plies).toHaveLength(11);
    expect(verified.evalSeries).toHaveLength(11);
    expect(verified.initialBoard.cols).toBe(6);
    expect(verified.initialBoard.rows).toBe(6);
    expect(verified.initialBoard.cells).toHaveLength(36);

    for (const [i, ply] of verified.plies.entries()) {
      expect(ply.stateHash).toBe(log.moves[i].stateHash);
      expect(ply.evalBar).toBeGreaterThanOrEqual(-1);
      expect(ply.evalBar).toBeLessThanOrEqual(1);
      expect(verified.evalSeries[i]).toBe(ply.evalBar);
      expect(ply.board.cells).toHaveLength(36);
      expect(ply.board.cells.filter((c) => c.highlight).length).toBe(2);
    }

    expect(verified.plies.filter((p) => p.capture).map((p) => p.ply)).toEqual([5, 6, 11]);
    expect(verified.plies.filter((p) => p.check).map((p) => p.ply)).toEqual([9]);
    expect(verified.plies.at(-1)?.decisive).toBe(true);
    expect(verified.evalSeries.at(-1)).toBeCloseTo(evalCpToBar(1200), 12);

    // Replaying twice produces identical verified hashes and eval series.
    const second = verifyAndReplayMatch(log, GRID_DUEL_ADAPTER);
    expect(second.initialHash).toBe(verified.initialHash);
    expect(second.evalSeries).toEqual(verified.evalSeries);
  });

  it('throws a crisp deterministic error on a tampered stateHash fixture', () => {
    const log = createGridDuelSampleLog();
    const badHash = '0'.repeat(64);
    const tampered: ReplayLog = {
      ...log,
      moves: log.moves.map((m, idx) => (idx === 4 ? { ...m, stateHash: badHash } : m)),
    };

    expect(() => verifyAndReplayMatch(tampered, GRID_DUEL_ADAPTER)).toThrow(
      new RegExp(`Replay stateHash mismatch at ply 5 \\(${log.moves[4].actor} ${log.moves[4].action}\\): expected ${badHash}`),
    );
  });

  it('rejects illegal moves in GRID_DUEL_ADAPTER and supports custom RulesAdapter implementations', () => {
    const log = createGridDuelSampleLog();
    const illegal: ReplayLog = {
      ...log,
      moves: [{ ...log.moves[0], action: 'a1-b2' }],
    };
    expect(() => verifyAndReplayMatch(illegal, GRID_DUEL_ADAPTER)).toThrow(/illegal move/i);

    // Custom minimal 3x3 adapter proving game-agnostic contract.
    interface TicState { readonly cells: readonly number[]; readonly ply: number }
    const ticAdapter: RulesAdapter<TicState> = {
      initialState: (seed) => ({ cells: Array(9).fill(0), ply: seed * 0 }),
      applyMove: (state, actor, action) => {
        const idx = Number(action);
        const next = state.cells.slice();
        next[idx] = actor === 'x' ? 1 : 2;
        return { cells: next, ply: state.ply + 1 };
      },
      hashState: (state) => `tic-${state.ply}-${state.cells.join('')}`,
      boardCells: (state) => ({
        cols: 3,
        rows: 3,
        cells: state.cells.map((owner, idx) => ({
          col: idx % 3,
          row: Math.floor(idx / 3),
          owner,
          piece: owner === 1 ? 'X' : owner === 2 ? 'O' : '',
        })),
      }),
    };

    const customLog: ReplayLog = {
      slug: 'tic-tac-mini',
      game: 'TIC-TAC-3X3',
      seed: 7,
      bpm: 120,
      players: [
        { id: 'x', label: 'PLAYER X', accentHex: 'D6361F' },
        { id: 'o', label: 'PLAYER O', accentHex: '1E3F73' },
      ],
      moves: [
        { ply: 1, actor: 'x', action: '4', evalCp: 35, stateHash: 'tic-1-000010000' },
        { ply: 2, actor: 'o', action: '0', evalCp: 10, stateHash: 'tic-2-200010000' },
        { ply: 3, actor: 'x', action: '2', evalCp: 220, decisive: true, stateHash: 'tic-3-201010000' },
      ],
      result: { winner: 'x', reason: 'Tactical fork' },
    };

    const verified = verifyAndReplayMatch(customLog, ticAdapter);
    expect(verified.plies).toHaveLength(3);
    expect(verified.plies[2].board.cells[2].piece).toBe('X');
  });
});
