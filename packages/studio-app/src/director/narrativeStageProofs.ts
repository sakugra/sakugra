/**
 * Deterministic 3D perspective raycast G-buffer proofs for grounded `sakugra_create` scene archetypes.
 * Pure `detMath` + `evalStyleCartridgePixelInto`; zero `node:*` imports, <= 14 KB, LF-only.
 */
import {
  PART_ACCENT as P_ACC, PI, STYLE_CARTRIDGE_BY_ID, clamp, clamp01, cos, detHash01,
  evalStyleCartridgePixelInto, pow, resolveStyleCartridge, sin, smoothstep, tan,
  type CartridgeSurfaceSample,
} from '@sakugra/contracts';

export type GroundedArchetypeId = 'crt_analog_room' | 'seated_tabletop_3d' | 'architectural_horizon' | 'found_footage_corridor';

const RULES: readonly (readonly [GroundedArchetypeId, RegExp, string])[] = [
  ['crt_analog_room', /\b(crt|tv|television|monitor|desk|vhs|analog|oscilloscope|tape reel|bedroom|editing room|meadow|minidv|nightshot|camcorder|piano|studio)\b/i, 'CRT editing desk'],
  ['seated_tabletop_3d', /\b(table|tabletop|poker|card game|board game|cafe|diner|showdown|seated|heist|cards)\b/i, 'Seated tabletop'],
  ['found_footage_corridor', /\b(corridor|catacomb|hallway|found footage|backrooms|tunnel|stairwell|fluorescent|horror|stalker|abyssal|rov|submersible|garage|alley)\b/i, 'Perspective corridor'],
  ['architectural_horizon', /\b(horizon|eclipse|cathedral|monolith|courtyard|skyline|bridge|brutalist|black hole|observatory|forest|ocean|rooftop|temple|city)\b/i, 'Architectural horizon'],
];

export const GROUNDED_ARCHETYPE_IDS: readonly GroundedArchetypeId[] = RULES.map(([id]) => id);

export const isGroundedArchetype = (subject: string | null | undefined): subject is GroundedArchetypeId =>
  typeof subject === 'string' && GROUNDED_ARCHETYPE_IDS.includes(subject as GroundedArchetypeId);

export function matchGroundedArchetype(idea: string): GroundedArchetypeId | null {
  for (const [id, rx] of RULES) if (rx.test(idea)) return id;
  return null;
}

export const groundedArchetypeLabel = (id: GroundedArchetypeId): string => RULES.find(([r]) => r === id)?.[2] ?? id;

export interface GroundedArchetypeProof {
  readonly rgba: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly negativeSpacePct: number;
  readonly subjectLabel: string;
}

type V3 = readonly [number, number, number];
type Prim = readonly ['B' | 'E' | 'Y' | 'Z', V3, V3, number, number, number, number, number?, number?];
interface Hit { t: number; nx: number; ny: number; nz: number; part: number; hex: number; luma: number; spark: number; hx: number; hy: number; hz: number; tag: number; }

const norm3 = (x: number, y: number, z: number): [number, number, number] => { const l = Math.sqrt(x * x + y * y + z * z) || 1; return [x / l, y / l, z / l]; };
const sv = (h: Hit, t: number, nx: number, ny: number, nz: number, p: Prim, hx: number, hy: number, hz: number): void => {
  h.t = t; h.nx = nx; h.ny = ny; h.nz = nz; h.part = p[4]; h.hex = p[5]; h.luma = p[6];
  h.spark = p[7] ?? 0; h.hx = hx; h.hy = hy; h.hz = hz; h.tag = p[8] ?? 0;
};

function hitPrim(ro: V3, rd: V3, p: Prim, h: Hit): void {
  const [kind, c, sz, yaw] = p, cy = cos(yaw), sy = sin(yaw);
  const px = ro[0] - c[0], oy = ro[1] - c[1], pz = ro[2] - c[2];
  const ox = cy * px - sy * pz, oz = sy * px + cy * pz;
  const dx = cy * rd[0] - sy * rd[2], dy = rd[1], dz = sy * rd[0] + cy * rd[2];
  if (kind === 'B') {
    let t0 = 0.04, t1 = h.t, ax = 0, ay = 0, az = 0;
    for (let i = 0; i < 3; i++) {
      const o = i ? (i === 1 ? oy : oz) : ox, d = i ? (i === 1 ? dy : dz) : dx, he = sz[i];
      if (Math.abs(d) < 1e-8) { if (o < -he || o > he) return; continue; }
      let a = (-he - o) / d, b = (he - o) / d, s = -1;
      if (a > b) { const m = a; a = b; b = m; s = 1; }
      if (a > t0) { t0 = a; ax = i === 0 ? s : 0; ay = i === 1 ? s : 0; az = i === 2 ? s : 0; }
      if (b < t1) t1 = b;
      if (t0 > t1) return;
    }
    if (ax || ay || az) sv(h, t0, cy * ax + sy * az, ay, -sy * ax + cy * az, p, ox + dx * t0, oy + dy * t0, oz + dz * t0);
    return;
  }
  if (kind === 'E') {
    const ux = ox / sz[0], uy = oy / sz[1], uz = oz / sz[2], vx = dx / sz[0], vy = dy / sz[1], vz = dz / sz[2];
    const a = vx * vx + vy * vy + vz * vz, b = ux * vx + uy * vy + uz * vz, disc = b * b - a * (ux * ux + uy * uy + uz * uz - 1);
    if (disc < 0) return;
    const t = (-b - Math.sqrt(disc)) / a;
    if (t < 0.04 || t >= h.t) return;
    const lx = ux + vx * t, ly = uy + vy * t, lz = uz + vz * t, [nx, ny, nz] = norm3(lx / sz[0], ly / sz[1], lz / sz[2]);
    sv(h, t, cy * nx + sy * nz, ny, -sy * nx + cy * nz, p, lx, ly, lz);
    return;
  }
  const zA = kind === 'Z', r = sz[0], hs = sz[1], v0 = zA ? oy : oz, dv = zA ? dy : dz, w0 = zA ? oz : oy, dw = zA ? dz : dy, a = dx * dx + dv * dv;
  if (a > 1e-8) {
    const b = ox * dx + v0 * dv, disc = b * b - a * (ox * ox + v0 * v0 - r * r);
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / a, w = w0 + dw * t;
      if (t > 0.04 && t < h.t && Math.abs(w) <= hs) {
        const hu = ox + dx * t, hv = v0 + dv * t, [nu, nv] = norm3(hu, hv, 0);
        sv(h, t, cy * nu + sy * (zA ? 0 : nv), zA ? nv : 0, -sy * nu + cy * (zA ? 0 : nv), p, hu, zA ? hv : w, zA ? w : hv);
      }
    }
  }
  if (Math.abs(dw) > 1e-7) for (const s of [-1, 1] as const) {
    const t = (s * hs - w0) / dw, hu = ox + dx * t, hv = v0 + dv * t;
    if (t > 0.04 && t < h.t && hu * hu + hv * hv <= r * r) sv(h, t, sy * (zA ? s : 0), zA ? 0 : s, cy * (zA ? s : 0), p, hu, zA ? hv : s * hs, zA ? s * hs : hv);
  }
}

const SCENES: Readonly<Record<GroundedArchetypeId, readonly Prim[]>> = {
  crt_analog_room: [
    ['B',[0.02,-0.05,0.08],[1.28,0.05,0.7],0.06,1,0x423c38,0.28],['B',[-0.24,0.06,0.05],[0.32,0.06,0.22],0.26,2,0x686662,0.42],
    ['B',[-0.24,0.44,0.05],[0.46,0.36,0.26],0.26,1,0xbcb4a6,0.68],['B',[-0.32,0.43,-0.26],[0.28,0.22,0.22],0.26,2,0x847e76,0.45],
    ['B',[-0.17,0.45,0.3],[0.37,0.28,0.04],0.26,3,0x2e3034,0.22],['E',[-0.15,0.46,0.31],[0.32,0.23,0.075],0.26,P_ACC,0x82eec4,0.92,0.9,1],
    ['B',[0.56,0.16,0.16],[0.32,0.16,0.22],-0.22,2,0x52565e,0.48],
    ['Z',[0.41,0.21,0.37],[0.095,0.025,0],-0.22,3,0xcecac0,0.72],['Z',[0.65,0.21,0.31],[0.095,0.025,0],-0.22,3,0xcecac0,0.72],
    ['Z',[0.41,0.21,0.39],[0.032,0.028,0],-0.22,P_ACC,0xe05c36,0.82,0.4],['Z',[0.65,0.21,0.33],[0.032,0.028,0],-0.22,P_ACC,0xe05c36,0.82,0.4],
  ],
  seated_tabletop_3d: [
    ['Y',[0,1.24,0],[0.18,0.07,0],0,2,0xc4b28a,0.68,0.3],['Y',[0,1.17,0],[0.11,0.02,0],0,P_ACC,0xfce2a8,0.98,0.95],
    ['Y',[0,0,0],[0.94,0.045,0],0,1,0x3e5c4a,0.56,0,2],
    ...([[-0.14,0.09,0.08,0.045],[0.11,0.11,-0.06,0.065],[0.02,0.08,0.16,0.035]] as const).map(([x,y,z,h]):Prim=>['Y',[x,y,z],[0.055,h,0],0,P_ACC,0xde4430,0.88,0.5]),
    ...([[-0.26,0.24,0.25],[0.24,0.26,-0.3],[-0.04,-0.18,0.1],[0.08,-0.04,-0.15]] as const).map(([x,z,w]):Prim=>['B',[x,0.053,z],[0.075,0.008,0.105],w,2,0xf2ecde,0.92]),
    ...([[-0.96,0.34,0.24,0.45],[0.96,0.34,0.24,-0.45],[-0.48,0.38,-0.82,0.18],[0.48,0.38,-0.82,-0.18]] as const).flatMap(([x,y,z,w]): Prim[] => [
      ['E',[x,y-0.06,z],[0.23,0.26,0.17],w,3,0x2c303a,0.26],['E',[x,y+0.29,z],[0.11,0.135,0.115],w,3,0x40424c,0.36],
    ]),
  ],
  found_footage_corridor: [
    ['B',[0,0,-1],[0.68,0.04,1.65],0,1,0x585c62,0.44],['B',[-0.68,0.48,-1],[0.05,0.46,1.65],0,2,0x4a4e54,0.36],
    ['B',[0.68,0.48,-1],[0.05,0.46,1.65],0,2,0x4a4e54,0.36],['B',[0,0.48,-2.62],[0.7,0.48,0.06],0,2,0x2e3238,0.26],
    ['B',[0,0.38,-2.56],[0.22,0.36,0.04],0,P_ACC,0xeeba7c,0.95,0.92],
    ...[0.35,-0.45,-1.25,-2.05].flatMap((z): Prim[] => [
      ['B',[-0.6,0.48,z],[0.09,0.46,0.08],0,3,0x787c82,0.54],['B',[0.6,0.48,z],[0.09,0.46,0.08],0,3,0x787c82,0.54],['B',[0,0.9,z],[0.69,0.08,0.08],0,3,0x7c8086,0.56],
    ]),
  ],
  architectural_horizon: [
    ['B',[0,-0.02,-1.4],[2.4,0.02,2.9],0,1,0x424854,0.34,0,3],['B',[-0.52,0.72,-1.2],[0.21,0.72,0.22],0,2,0x94928c,0.62],
    ['B',[0.52,0.72,-1.2],[0.21,0.72,0.22],0,2,0x94928c,0.62],['B',[0,1.32,-1.2],[0.84,0.14,0.24],0,2,0xa4a098,0.68],
    ['B',[-0.92,0.22,-1.25],[0.22,0.22,0.24],0,3,0x707276,0.48],['B',[0.92,0.22,-1.25],[0.22,0.22,0.24],0,3,0x707276,0.48],
    ['E',[0,0.8,-1.42],[0.21,0.21,0.21],0,P_ACC,0xf46c42,0.96,0.95],
  ],
};

function chamferSdf(ins: Uint8Array, w: number, h: number): Float32Array {
  const n = w * h, out = new Float32Array(n), inn = new Float32Array(n), d2 = 1.41421356;
  for (let i = 0; i < n; i++) { out[i] = ins[i] ? 1e6 : 0; inn[i] = ins[i] ? 0 : 1e6; }
  const sw = (d: Float32Array, y0: number, y1: number, dy: number, x0: number, x1: number, dx: number) => {
    for (let y = y0; y !== y1; y += dy) for (let x = x0; x !== x1; x += dx) {
      const k = y * w + x, py = y - dy; let v = d[k];
      if (x - dx >= 0 && x - dx < w) v = Math.min(v, d[k - dx] + 1);
      if (py >= 0 && py < h) v = Math.min(v, d[py * w + x] + 1, x > 0 ? d[py * w + x - 1] + d2 : 1e6, x + 1 < w ? d[py * w + x + 1] + d2 : 1e6);
      d[k] = v;
    }
  };
  for (const d of [out, inn]) { sw(d, 0, h, 1, 0, w, 1); sw(d, h - 1, -1, -1, w - 1, -1, -1); }
  const norm = 1 / Math.max(w, h), sdf = new Float32Array(n);
  for (let i = 0; i < n; i++) sdf[i] = (ins[i] ? 0.5 - out[i] : inn[i] - 0.5) * norm;
  return sdf;
}

const CAMS: Readonly<Record<GroundedArchetypeId, readonly [V3, V3, number]>> = {
  crt_analog_room: [[0.34, 0.72, 2.52], [0.02, 0.34, 0.04], 40],
  seated_tabletop_3d: [[0, 1.38, 2.48], [0, 0.28, 0], 42],
  found_footage_corridor: [[0, 0.48, 2.85], [0, 0.44, -2.5], 44],
  architectural_horizon: [[0, 0.56, 2.95], [0, 0.46, -1.2], 39],
};

export function renderGroundedArchetypeProof(
  archetype: GroundedArchetypeId, cartridgeId: string, width: number, height: number, seed: number,
): GroundedArchetypeProof {
  const spec = resolveStyleCartridge(cartridgeId) ?? STYLE_CARTRIDGE_BY_ID.dore_engraving;
  const n = width * height, [pos, tgt, fov] = CAMS[archetype], prims = SCENES[archetype];
  const fwd = norm3(tgt[0] - pos[0], tgt[1] - pos[1], tgt[2] - pos[2]), right = norm3(-fwd[2], 0, fwd[0]);
  const up: V3 = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  const asp = width / height, th = tan((fov * PI) / 360) * (asp < 1 ? 0.85 / clamp(asp, 0.55, 1) : 1), key = norm3(-0.48, 0.62, 0.62);
  const dep = new Float32Array(n), prt = new Uint8Array(n), ins = new Uint8Array(n), nrm = new Float32Array(n * 3);
  const lum = new Float32Array(n), rim = new Float32Array(n), spk = new Float32Array(n), hex = new Uint32Array(n);
  const h: Hit = { t: 1e9, nx: 0, ny: 0, nz: 1, part: 0, hex: 0, luma: 0, spark: 0, hx: 0, hy: 0, hz: 0, tag: 0 };
  let cnt = 0;
  for (let y = 0; y < height; y++) {
    const v = (1 - ((y + 0.5) / height) * 2) * th;
    for (let x = 0; x < width; x++) {
      const k = y * width + x, u = (((x + 0.5) / width) * 2 - 1) * asp * th;
      const rd = norm3(fwd[0] + right[0] * u + up[0] * v, fwd[1] + right[1] * u + up[1] * v, fwd[2] + right[2] * u + up[2] * v);
      h.t = 1e9; h.part = h.tag = 0;
      for (let i = 0; i < prims.length; i++) hitPrim(pos, rd, prims[i], h);
      if (h.t >= 1e8) continue;
      if (h.tag === 1) {
        const tr = smoothstep(0.11, 0.02, Math.abs(h.hy - sin(h.hx * 9.5 + seed * 0.17) * 0.24));
        h.luma = clamp01((0.68 + 0.32 * tr) * ((Math.floor((h.hy + 1) * 18) & 1) ? 0.86 : 1)); h.spark = 0.55 + 0.45 * tr;
      } else if (h.tag === 2 && h.ny > 0.5) {
        const r2 = h.hx * h.hx + h.hz * h.hz;
        if (r2 > 0.64) { h.hex = 0x603e2a; h.luma = 0.4; } else h.luma = 0.38 + 0.48 * smoothstep(0.85, 0.1, Math.sqrt(r2));
      } else if (h.tag === 3 && h.ny > 0.5) h.luma = 0.26 + 0.42 * smoothstep(0.32, 0.02, Math.abs(h.hx)) * smoothstep(-4, 0.2, h.hz);
      ins[k] = 1; cnt++; dep[k] = h.t; prt[k] = h.part; hex[k] = h.hex;
      const cnx = h.nx * right[0] + h.ny * right[1] + h.nz * right[2], cny = h.nx * up[0] + h.ny * up[1] + h.nz * up[2], cnz = -(h.nx * fwd[0] + h.ny * fwd[1] + h.nz * fwd[2]), k3 = k * 3;
      nrm[k3] = cnx; nrm[k3 + 1] = cny; nrm[k3 + 2] = cnz;
      const fres = pow(1 - clamp01(cnz), 2.3), ndotl = clamp01(cnx * key[0] + cny * key[1] + cnz * key[2]);
      const lit = archetype === 'found_footage_corridor'
        ? clamp01(h.luma * (0.16 + 1.05 * pow(clamp01(rd[0] * fwd[0] + rd[1] * fwd[1] + rd[2] * fwd[2]), 4.5) / (1 + 0.08 * h.t * h.t)) + h.spark * 0.6)
        : h.luma * (0.34 + 0.66 * ndotl);
      lum[k] = clamp01(lit + fres * 0.14 + (detHash01(x, y, seed + 41) - 0.5) * 0.03);
      rim[k] = clamp01(fres * 0.88); spk[k] = h.spark;
    }
  }
  const sdf = chamferSdf(ins, width, height), rgba = new Uint8Array(n * 4);
  const bg = { x: 0, y: 0, width, height, sdf: 1, nx: 0, ny: 0, nz: 1, luma: 0, edgeGx: 0, edgeGy: 0, edgeMag: 0, partId: 0, constructionMask: 0, sparkMask: 0, rimMask: 0, albedoR: 0, albedoG: 0, albedoB: 0, shadow: 1, depth: 1 };
  const fg = { ...bg }, cr = (a: number, b: number) => nrm[a] * nrm[b] + nrm[a + 1] * nrm[b + 1] + nrm[a + 2] * nrm[b + 2] < 0.72;
  for (let y = 0; y < height; y++) {
    bg.y = fg.y = y;
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      if (!ins[k]) { bg.x = x; bg.sdf = sdf[k]; evalStyleCartridgePixelInto(spec, bg as CartridgeSurfaceSample, rgba, k * 4); continue; }
      const l = x > 0 ? k - 1 : k, r = x + 1 < width ? k + 1 : k, u = y > 0 ? k - width : k, d = y + 1 < height ? k + width : k;
      const dzx = ins[r] && ins[l] ? (dep[r] - dep[l]) / Math.max(dep[k], 0.1) : 1, dzy = ins[d] && ins[u] ? (dep[d] - dep[u]) / Math.max(dep[k], 0.1) : 1;
      const k3 = k * 3, c = hex[k], eMag = !ins[l] || !ins[r] || !ins[u] || !ins[d] ? 1 : prt[l] !== prt[r] || prt[u] !== prt[d] || Math.abs(dzx) > 0.08 || Math.abs(dzy) > 0.08 ? 0.88 : cr(l * 3, r * 3) || cr(u * 3, d * 3) ? 0.68 : 0;
      fg.x = x; fg.sdf = sdf[k]; fg.nx = nrm[k3]; fg.ny = nrm[k3 + 1]; fg.nz = nrm[k3 + 2]; fg.luma = lum[k];
      fg.edgeGx = clamp(dzx * 4, -1, 1); fg.edgeGy = clamp(dzy * 4, -1, 1); fg.edgeMag = eMag;
      fg.partId = prt[k]; fg.sparkMask = spk[k]; fg.rimMask = Math.max(rim[k], eMag * 0.82);
      fg.albedoR = (c >> 16) & 255; fg.albedoG = (c >> 8) & 255; fg.albedoB = c & 255; fg.depth = clamp01(dep[k] / 8);
      evalStyleCartridgePixelInto(spec, fg as CartridgeSurfaceSample, rgba, k * 4);
    }
  }
  return { rgba, width, height, negativeSpacePct: Math.round(((n - cnt) / Math.max(1, n)) * 10000) / 100, subjectLabel: groundedArchetypeLabel(archetype) };
}
