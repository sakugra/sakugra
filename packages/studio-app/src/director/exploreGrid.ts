/**
 * Multi-Candidate Parameter Explorer (`exploreGrid.ts` -> `cf_explore_grid`).
 *
 * Renders `1..6` candidate variations (`cast`, `state`, `weapon`, `look`, `row`, `key`) in one call,
 * scores every candidate with `critiqueSheet` + `craftReadabilityTelemetry`, ranks them cleanly,
 * and emits a single labeled contact-sheet PNG + ranked telemetry JSON for frontier models.
 */
import { FrameSceneBuilder, PALETTES, RAMP_SPECS, encodePng, standardCamera, type WeaponSpec } from '@sakugra/contracts';
import { drawDiagnosticText, renderSheet } from '@sakugra/pixel-renderer';
import {
  PART,
  STATE_SPECS,
  WEAPONS,
  appendCharacter,
  castExtras,
  clipWeaponScale,
  craftReadabilityTelemetry,
  critiqueSheet,
  gameplayClip,
  poseTrack,
  presetScale,
  stateCell,
  type GameplayState,
  type WeaponId,
} from '@sakugra/rig-core';
import { getCastPreset, restPoseClip } from '../adapters/castPresets.ts';
import { DEFAULT_LOOK, getLook } from '../adapters/looks.ts';

export interface ExploreCandidateInput {
  label?: string;
  cast?: string;
  state?: string;
  weapon?: WeaponId | null;
  look?: string;
  row?: number;
  key?: number;
}

export interface ExploreCandidateScore {
  index: number;
  label: string;
  cast: string;
  state: string;
  weapon: string | null;
  look: string;
  row: number;
  key: number;
  cell: [number, number];
  errors: number;
  warnings: number;
  min_margin_px: number;
  opaque_area_px: number;
  colours: number;
  vtaper_lat_to_waist_ratio: number;
  weapon_width_8dir_min_px?: number;
  silhouette_negative_space_px: number;
  score: number;
}

export interface ExploreGridResult {
  width: number;
  height: number;
  png: Uint8Array;
  candidates: ExploreCandidateScore[];
  rankedOrder: number[];
}

export function exploreCandidateGrid(
  inputs: readonly ExploreCandidateInput[],
  opts: { scale?: number; columns?: number } = {},
): ExploreGridResult {
  if (inputs.length === 0 || inputs.length > 6) {
    throw new Error('exploreCandidateGrid takes 1 to 6 candidates');
  }

  const scale = Math.max(4, Math.min(12, opts.scale ?? 6));
  const cols = Math.max(1, Math.min(inputs.length, opts.columns ?? (inputs.length <= 4 ? 2 : 3)));
  const rows = Math.ceil(inputs.length / cols);

  const renderedCells: { cellW: number; cellH: number; rgba: Uint8Array; score: ExploreCandidateScore }[] = [];

  for (let idx = 0; idx < inputs.length; idx++) {
    const c = inputs[idx];
    const cast = c.cast ?? 'hero_vagabond';
    const state = c.state ?? 'idle_armed';
    const lookId = c.look ?? DEFAULT_LOOK;
    const lookSpec = getLook(lookId);
    const row = Math.max(0, Math.min(7, c.row ?? 0));
    const preset = getCastPreset(cast);
    const ramps = RAMP_SPECS[preset.ramp_spec] ?? RAMP_SPECS.hero;
    const palette = PALETTES[ramps.palette];

    const isRest = state === 'rest';
    let weaponId: WeaponId | null = c.weapon !== undefined ? c.weapon : !isRest && STATE_SPECS[state as GameplayState]?.armed ? 'moon_greatsword' : null;
    let weapons: WeaponSpec[] | undefined;
    if (weaponId) {
      try {
        weapons = WEAPONS[weaponId]({ ramp_spec: preset.ramp_spec, scale: presetScale(preset) });
      } catch {
        weaponId = null;
      }
    }

    const clip = isRest ? restPoseClip(preset) : gameplayClip(state as GameplayState, { preset, weapon: weaponId ?? undefined });
    const key = Math.max(0, Math.min(clip.keys.length - 1, c.key ?? 0));
    const cell: [number, number] = isRest ? [preset.cell[0], preset.cell[1]] : stateCell(preset, state as GameplayState);
    const track = poseTrack(preset, clip);

    const fb = new FrameSceneBuilder(key, clip.keys[key].t_ms);
    appendCharacter(fb, preset, track, track.key_ticks[key], {
      extras: castExtras(preset.id),
      weapons,
      weaponScale: weapons && !isRest && weaponId ? clipWeaponScale(state as GameplayState, weaponId)?.[key] : undefined,
      t_ms: clip.keys[key].t_ms,
      period_ms: clip.period_ms,
    });
    const scene = fb.finish();
    const camera = standardCamera(cell[0], cell[1], preset.metres_per_texel);
    const sheet = renderSheet({
      character: cast,
      anim: state,
      weapon: weaponId,
      weapons: weapons?.map((w) => w.id),
      camera,
      look: lookSpec,
      palette,
      ramps,
      scenes: [scene],
      fps: clip.fps,
      loop: clip.periodic,
      base_tick_ms: clip.base_tick_ms,
      rel_durations: [clip.keys[key].rel_duration],
      key_flags: [clip.keys[key].flags],
      seed: 1,
    });

    const crit = critiqueSheet({
      cell,
      columns: 1,
      rows: 8,
      diffuse: { width: sheet.width, height: sheet.height, rgba: sheet.diffuseRgba },
      emission: sheet.hasEmission ? { width: sheet.width, height: sheet.height, rgba: sheet.emissionRgba } : null,
      lit: Boolean(weapons),
      loop: false,
    });

    const tel = craftReadabilityTelemetry({
      preset,
      cells: sheet.cells,
      weaponPartIds: weapons ? [PART.weapon, PART.weapon_b] : undefined,
    });

    const m = crit.cells[row];
    const singleRgba = new Uint8Array(cell[0] * cell[1] * 4);
    for (let y = 0; y < cell[1]; y++) {
      for (let x = 0; x < cell[0]; x++) {
        const sOff = ((row * cell[1] + y) * sheet.width + x) * 4;
        const dOff = (y * cell[0] + x) * 4;
        singleRgba[dOff] = sheet.diffuseRgba[sOff];
        singleRgba[dOff + 1] = sheet.diffuseRgba[sOff + 1];
        singleRgba[dOff + 2] = sheet.diffuseRgba[sOff + 2];
        singleRgba[dOff + 3] = sheet.diffuseRgba[sOff + 3];
      }
    }

    const compositeScore =
      Math.round(
        (100 - crit.errors * 35 - crit.warnings * 6 + Math.min(12, m.margin) * 1.5 + Math.min(12, m.colours) * 1.8 + Math.min(25, tel.silhouette_negative_space_px * 0.4)) *
          100,
      ) / 100;

    renderedCells.push({
      cellW: cell[0],
      cellH: cell[1],
      rgba: singleRgba,
      score: {
        index: idx,
        label: c.label ?? `#${idx + 1} ${cast}/${lookId}`,
        cast,
        state,
        weapon: weaponId,
        look: lookId,
        row,
        key,
        cell,
        errors: crit.errors,
        warnings: crit.warnings,
        min_margin_px: crit.summary.min_margin,
        opaque_area_px: m.area,
        colours: m.colours,
        vtaper_lat_to_waist_ratio: tel.vtaper_lat_to_waist_ratio,
        ...(tel.weapon_width_8dir_min_px !== undefined ? { weapon_width_8dir_min_px: tel.weapon_width_8dir_min_px } : {}),
        silhouette_negative_space_px: tel.silhouette_negative_space_px,
        score: compositeScore,
      },
    });
  }

  const maxCellW = Math.max(...renderedCells.map((r) => r.cellW));
  const maxCellH = Math.max(...renderedCells.map((r) => r.cellH));
  const tileW = maxCellW * scale;
  const tileH = maxCellH * scale;
  const pad = 10;
  const headerH = 20;
  const outW = pad + cols * (tileW + pad);
  const outH = pad + rows * (tileH + headerH + pad);
  const outRgba = new Uint8Array(outW * outH * 4);
  for (let i = 0; i < outW * outH; i++) {
    outRgba[i * 4] = 16;
    outRgba[i * 4 + 1] = 20;
    outRgba[i * 4 + 2] = 28;
    outRgba[i * 4 + 3] = 255;
  }

  const rankedOrder = renderedCells
    .map((r) => r.score)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((s) => s.index);

  const diagTarget = { width: outW, height: outH, rgba: outRgba };

  for (let idx = 0; idx < renderedCells.length; idx++) {
    const item = renderedCells[idx];
    const gc = idx % cols;
    const gr = Math.floor(idx / cols);
    const ox = pad + gc * (tileW + pad);
    const oy = pad + gr * (tileH + headerH + pad);
    const rankPos = rankedOrder.indexOf(idx) + 1;
    const isWinner = rankPos === 1;

    const barRgb = isWinner ? [36, 132, 88] : [42, 54, 78];
    for (let y = 0; y < headerH - 2; y++) {
      for (let x = 0; x < tileW; x++) {
        const o = ((oy + y) * outW + (ox + x)) * 4;
        outRgba[o] = barRgb[0];
        outRgba[o + 1] = barRgb[1];
        outRgba[o + 2] = barRgb[2];
      }
    }

    const rawHeader = `#${rankPos} ${item.score.label} (${item.score.score.toFixed(1)})`;
    const maxChars = Math.max(8, Math.floor((tileW - 10) / 8));
    const clippedHeader = rawHeader.length > maxChars ? rawHeader.slice(0, maxChars) : rawHeader;
    drawDiagnosticText(diagTarget, clippedHeader, ox + 5, oy + 4, [242, 247, 255], 2);

    // Per-tile integer nearest-neighbour upscale so mixed 64x64 / 96x96 / 160x160 cells fill the tile cleanly without oversized margins.
    const itemScale = Math.max(1, Math.floor(Math.min(tileW / item.cellW, tileH / item.cellH)));
    const xPad = Math.floor((tileW - item.cellW * itemScale) * 0.5);
    const yPad = Math.floor((tileH - item.cellH * itemScale) * 0.5);
    for (let ty = 0; ty < item.cellH; ty++) {
      for (let tx = 0; tx < item.cellW; tx++) {
        const checker = ((tx + ty) & 1) === 0 ? 28 : 36;
        const sOff = (ty * item.cellW + tx) * 4;
        const a = item.rgba[sOff + 3] / 255;
        const r = Math.round(checker * (1 - a) + item.rgba[sOff] * a);
        const g = Math.round((checker + 2) * (1 - a) + item.rgba[sOff + 1] * a);
        const b = Math.round((checker + 6) * (1 - a) + item.rgba[sOff + 2] * a);
        for (let sy = 0; sy < itemScale; sy++) {
          for (let sx = 0; sx < itemScale; sx++) {
            const dOff = ((oy + headerH + yPad + ty * itemScale + sy) * outW + (ox + xPad + tx * itemScale + sx)) * 4;
            outRgba[dOff] = r;
            outRgba[dOff + 1] = g;
            outRgba[dOff + 2] = b;
            outRgba[dOff + 3] = 255;
          }
        }
      }
    }
  }

  return {
    width: outW,
    height: outH,
    png: encodePng(outW, outH, outRgba),
    candidates: renderedCells.map((r) => r.score),
    rankedOrder,
  };
}
