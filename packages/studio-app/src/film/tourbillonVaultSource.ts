import { clamp, clamp01, detHash01, type Vec3 } from '@sakugra/contracts';
import { p5, p6 } from '@sakugra/asset-vault';
import { computeThreePointShading, type CartridgeGbuffer, type ResolvedLightRig } from '@sakugra/pixel-renderer';
import {
  brushedSteelFinish, depthAoKernel, filmic, newDepthAoResult, newFinishResult,
  plateFinish, sampleDepthAo, sampleWatchStudioEnv, satinFinish, schlickF, schlickGrazing,
} from '@sakugra/pixel-renderer/optics';
import {
  evalMusicLockedTourbillonState,
  evalTourbillonCamera,
  evalTourbillonMusicPulse,
  type TourbillonCameraPose,
  type TourbillonMusicPulse,
  type TourbillonStemDrive,
} from './tourbillonMusicSync.ts';

export {
  evalMusicLockedTourbillonState,
  evalTourbillonCamera,
  evalTourbillonMusicPulse,
  type TourbillonCameraPose,
  type TourbillonMusicPulse,
  type TourbillonStemDrive,
};

/** Tourbillon stage: 5.2 m / 38 deg camera; 42 mm bezel fills ~72% of the 9:16 width, lifted slightly above the HUD. */
export const TOURBILLON_REFERENCE_DEPTH = 5.2;
export const TOURBILLON_WORLD_WIDTH = 2 * TOURBILLON_REFERENCE_DEPTH * Math.tan(38 * Math.PI / 360) * 9 / 16;
export const TOURBILLON_FILL = 0.72;
export const TOURBILLON_FIT = 2 * p6.TOURBILLON_GEOM.bezelOuterR / (TOURBILLON_FILL * TOURBILLON_WORLD_WIDTH);

/** True native-resolution zoom & pan framing for Calibre I (zero dolly cancellation; shared by all layers & VFX). */
export function tourbillonZoomFraming(
  pose: Pick<TourbillonCameraPose, 'zoom' | 'focus'>,
  width: number,
  height: number,
): { readonly cameraWidth: number; readonly targetOffset: Vec3 } {
  const basePlaneWidth = TOURBILLON_WORLD_WIDTH * (width / height) / (9 / 16);
  const baseCameraWidth = basePlaneWidth * TOURBILLON_FIT;
  const zoom = Math.max(0.5, pose.zoom);
  const cameraWidth = baseCameraWidth / zoom;
  const liftBlend = clamp01(1 - (zoom - 1.05) / 0.85);
  const lift = -0.06 * liftBlend;
  return {
    cameraWidth,
    targetOffset: [pose.focus[0], pose.focus[1] - lift, pose.focus[2]],
  };
}

const TP = p6.TOURBILLON_PART;
const HOROLOGY_CHIAROSCURO_PIGMENTS: Readonly<Record<number, Vec3>> = {
  [TP.MAINPLATE]: [118, 124, 136],
  [TP.BRIDGE_COQ]: [142, 150, 164],
  [TP.SAPPHIRE_BEZEL]: [152, 176, 204],
  [TP.BARREL]: [204, 156, 62],
  [TP.MAINSPRING]: [36, 82, 164],
  [TP.GOING_TRAIN_BRASS]: [216, 168, 72],
  [TP.STEEL_PINIONS]: [172, 180, 194],
  [TP.TOURBILLON_CAGE]: [178, 186, 198],
  [TP.BLUED_SCREWS]: [36, 94, 198],
  [TP.ESCAPE_WHEEL]: [228, 178, 66],
  [TP.PALLET_FORK]: [192, 200, 214],
  [TP.ENTRY_RUBY]: [196, 20, 56],
  [TP.EXIT_RUBY]: [212, 26, 64],
  [TP.IMPULSE_PIN]: [232, 38, 76],
  [TP.BALANCE_WHEEL]: [220, 176, 80],
  [TP.HAIRSPRING]: [48, 114, 220],
};

const HOROLOGY_COPPERPLATE_PIGMENTS: Readonly<Record<number, Vec3>> = {
  [TP.MAINPLATE]: [212, 206, 194],
  [TP.BRIDGE_COQ]: [224, 218, 206],
  [TP.SAPPHIRE_BEZEL]: [172, 184, 198],
  [TP.BARREL]: [216, 184, 122],
  [TP.MAINSPRING]: [32, 68, 128],
  [TP.GOING_TRAIN_BRASS]: [222, 190, 126],
  [TP.STEEL_PINIONS]: [188, 186, 182],
  [TP.TOURBILLON_CAGE]: [204, 202, 198],
  [TP.BLUED_SCREWS]: [30, 63, 115],
  [TP.ESCAPE_WHEEL]: [218, 178, 102],
  [TP.PALLET_FORK]: [178, 176, 172],
  [TP.ENTRY_RUBY]: [214, 54, 31],
  [TP.EXIT_RUBY]: [214, 54, 31],
  [TP.IMPULSE_PIN]: [228, 62, 36],
  [TP.BALANCE_WHEEL]: [226, 192, 124],
  [TP.HAIRSPRING]: [30, 63, 115],
};

/**
 * Photorealistic Zero-AI horological PBR material shader for Calibre I:
 * - Analytic studio softbox environment reflections + Schlick metallic Fresnel
 * - Depth-buffer screen-space contact ambient occlusion (SSAO) & key-light cast drop shadows between stacked strata
 * - Hand-beveled anglage edge specular catchlights on tooth/bridge depth discontinuities
 * - Circular perlage & anisotropic Côtes de Genève micro-normal striping
 * - Deep gemstone optics on synthetic rubies + warm filmic tone mapping
 */
export function shadeTourbillonMaterials(
  g: CartridgeGbuffer & { readonly depth?: Float32Array; readonly worldPos?: Float32Array },
  rig: ResolvedLightRig,
  _frame: number,
  rubyFlash01: number,
  mode: 'take_a_chiaroscuro' | 'take_b_copperplate',
  stemDrive?: TourbillonStemDrive,
): Uint8Array {
  const { width, height, diffuseRgba, normalRgba, partIds } = g;
  const depth = g.depth;
  const worldPos = g.worldPos;
  const rgba = new Uint8Array(diffuseRgba.length);
  const isCopper = mode === 'take_b_copperplate';
  const palette = isCopper ? HOROLOGY_COPPERPLATE_PIGMENTS : HOROLOGY_CHIAROSCURO_PIGMENTS;
  const normal: Vec3 = [0, 0, 1];
  const light = { rgb: [0, 0, 0] as Vec3, rim: 0, luma: 0 };
  const key = rig.key?.direction ?? [-0.56, 0.54, 0.62];
  const half = p5.v3unit(p5.v3add(key, [0, 0, 1]));
  const drums01 = clamp01(stemDrive?.drums01 ?? 0);
  const bass01 = clamp01(stemDrive?.bass01 ?? 0);
  const music01 = clamp01(stemDrive?.music01 ?? 0);
  const flash = clamp01(Math.max(rubyFlash01, drums01 * 0.72));

  const aoKernel = depthAoKernel(width);
  const aoOut = newDepthAoResult();
  const finish = newFinishResult();

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      if (!diffuseRgba[o + 3]) continue;
      const part = partIds![i];
      const pigment = palette[part] ?? [180, 180, 180];
      let nx = normalRgba![o] / 127.5 - 1;
      let ny = normalRgba![o + 1] / 127.5 - 1;
      let nz = normalRgba![o + 2] / 127.5 - 1;

      const isPlate = part === TP.MAINPLATE || part === TP.BRIDGE_COQ;
      const isBrass = part === TP.BARREL || part === TP.GOING_TRAIN_BRASS || part === TP.ESCAPE_WHEEL || part === TP.BALANCE_WHEEL;
      const isBlued = part === TP.BLUED_SCREWS || part === TP.MAINSPRING || part === TP.HAIRSPRING;
      const isRuby = part === TP.ENTRY_RUBY || part === TP.EXIT_RUBY || part === TP.IMPULSE_PIN;
      const isSteel = part === TP.TOURBILLON_CAGE || part === TP.STEEL_PINIONS || part === TP.PALLET_FORK || part === TP.SAPPHIRE_BEZEL;

      // World coordinates for view-stable brushed grain, circular perlage, and Geneva striping.
      const wx = worldPos ? worldPos[i * 3] : (x - width * 0.5) / Math.max(1, width);
      const wy = worldPos ? worldPos[i * 3 + 1] : (height * 0.5 - y) / Math.max(1, height);
      const grain = detHash01(x, y, 1800) - 0.5;

      // Depth-based Contact AO, directional key-light cast shadow, and hand-beveled anglage normal tilt!
      let ao = 1;
      let castShadow = 1;
      let bevelBoost = 0;
      if (depth) {
        sampleDepthAo(aoOut, aoKernel, depth, diffuseRgba, width, height, x, y);
        ao = aoOut.ao;
        castShadow = aoOut.castShadow;
        bevelBoost = aoOut.bevelBoost;
        // Anglage chamfer normal perturbation along sharp metallic edges.
        if (bevelBoost > 0.05 && !isCopper) {
          nx += aoOut.gradX * aoOut.bevelScale;
          ny += aoOut.gradY * aoOut.bevelScale;
        }
      }

      // Authentic horological surface finishes perturbing micro-normals & anisotropic sheen.
      let finishMod = 1;
      if (isPlate) {
        plateFinish(finish, wx, wy);
        nx += finish.dnx;
        ny += finish.dny;
        finishMod = finish.finishMod;
      } else if (isBrass) {
        satinFinish(finish, wx, wy, grain);
        nx += finish.dnx;
        ny += finish.dny;
        finishMod = finish.finishMod;
      } else if (isSteel) {
        brushedSteelFinish(finish, wx, wy, grain);
        nx += finish.dnx;
        finishMod = finish.finishMod;
      }

      const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      normal[0] = nx / nLen;
      normal[1] = ny / nLen;
      normal[2] = Math.max(0.05, nz / nLen);

      if (isCopper) {
        // Preserve Take B Copperplate editorial engraving path cleanly.
        const shadow = (0.68 + 0.32 * normal[2]) * ao * (0.7 + 0.3 * castShadow);
        computeThreePointShading(normal, shadow, rig, light);
        const ndh = Math.max(0, p5.v3dot(normal, half));
        const spec = (ndh ** 28) * (isRuby ? 1.1 : 0.55);
        for (let c = 0; c < 3; c++) {
          const irr = Math.sqrt(clamp01(light.rgb[c])) * 0.62;
          const lit = pigment[c] * (0.44 + 0.16 * normal[2] + irr) * finishMod * (0.65 + 0.35 * ao);
          rgba[o + c] = clamp(Math.round(lit + spec * 240 + grain * 4), 0, 255);
        }
        rgba[o + 3] = 255;
        continue;
      }

      // Take A: Photorealistic Watchmaker Workshop Studio PBR!
      const shadowTerm = (0.62 + 0.38 * normal[2]) * ao * castShadow;
      computeThreePointShading(normal, shadowTerm, rig, light);

      // View reflection vector R = 2(N.V)N - V for V = [0, 0, 1].
      const ndv = clamp01(normal[2]);
      const rx = 2 * ndv * normal[0];
      const ry = 2 * ndv * normal[1];
      const rz = 2 * ndv * normal[2] - 1;
      const env = sampleWatchStudioEnv(rx, ry, rz, flash);

      // Schlick Fresnel F0 & metallic/dielectric response per real horological material.
      const fres = schlickGrazing(ndv);
      let metalness = 0.85;
      let specPow = 42;
      let specAmt = 0.85;
      let f0: Vec3 = [0.70, 0.72, 0.76];
      let albedo: Vec3 = [pigment[0] / 255, pigment[1] / 255, pigment[2] / 255];

      if (isBrass) {
        albedo = [0.84, 0.63, 0.25];
        f0 = [0.98, 0.79, 0.38];
        metalness = 0.88;
        specPow = 36;
        specAmt = 1.05;
      } else if (isPlate) {
        albedo = [0.58, 0.56, 0.55];
        f0 = [0.72, 0.70, 0.68];
        metalness = 0.72;
        specPow = 24;
        specAmt = 0.55;
      } else if (isSteel) {
        albedo = [0.64, 0.66, 0.70];
        f0 = [0.76, 0.79, 0.84];
        metalness = 0.92;
        specPow = 68;
        specAmt = 1.15;
      } else if (isBlued) {
        albedo = [0.11, 0.24, 0.54];
        f0 = [0.24, 0.46, 0.86];
        metalness = 0.84;
        specPow = 54;
        specAmt = 1.10;
      } else if (isRuby) {
        albedo = [0.54, 0.04, 0.14];
        f0 = [0.12, 0.08, 0.09];
        metalness = 0.12;
        specPow = 96;
        specAmt = 1.65;
      }

      const ndh = Math.max(0, p5.v3dot(normal, half));
      const directSpec = (ndh ** specPow) * specAmt * castShadow * (1 + bevelBoost * 0.85);
      const anglageGlint = bevelBoost * 0.24 * (0.4 + 0.6 * castShadow);
      // Audio-stem reactive material luminescence (zero jitter; each physical material sings with its stem!):
      //   - Crimson Rubies -> ignite vividly on snare/kick drum transients (`drums01` + `flash`).
      //   - Royal-Blue Hairspring & Mainspring -> breathe radiant sapphire glow on long singing synth chords (`music01`).
      //   - 18k Brass Barrel & Gears -> warm golden torque gleam on rolling bass notes (`bass01`).
      const rubyCaustic = isRuby ? (0.36 + 0.95 * flash + 0.40 * drums01) * (0.45 + 0.55 * ndv) : 0;
      const blueSynthGlow = isBlued ? music01 * 0.50 * (0.50 + 0.50 * ndv) : 0;
      const brassBassGlow = isBrass ? bass01 * 0.24 * (0.45 + 0.55 * ndv) : 0;

      for (let c = 0; c < 3; c++) {
        const F = schlickF(f0[c], fres);
        const diffuse = albedo[c] * (1 - metalness * 0.68) * (0.14 + light.rgb[c] * 0.95) * shadowTerm * finishMod;
        const reflected = env[c] * F * (0.62 + 0.52 * metalness) * (0.55 + 0.45 * ao) * finishMod;
        const keyTint = isRuby ? [1.0, 0.92, 0.94][c] : [1.04, 0.93, 0.78][c];
        const specCol = (directSpec * (isRuby ? 1 : f0[c]) + anglageGlint * f0[c]) * keyTint;
        const rubyCore = rubyCaustic * [0.98, 0.12, 0.28][c];
        const synthCore = blueSynthGlow * [0.22, 0.52, 1.0][c];
        const bassCore = brassBassGlow * [1.0, 0.76, 0.28][c];
        const linear = diffuse + reflected + specCol + rubyCore + synthCore + bassCore;
        const mapped = filmic(linear * 1.18) * 255 + grain * 2.5;
        rgba[o + c] = clamp(Math.round(mapped), 0, 255);
      }
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}
