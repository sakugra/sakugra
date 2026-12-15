import { describe, expect, it } from 'vitest';
import { hashFrameScene, PART_CLASS, TRI_FLAG, validateFrameScene } from '@sakugra/contracts';
import {
  ALLOWED_SPDX_LICENSES,
  assertCleanOpticalProvenance,
  BLOCKED_DIFFUSION_MODELS,
  BLOCKED_NC_MODELS,
  decodeBase64Bytes,
  decodeQuantizedModularBust,
  MODULAR_HEAD_PART,
  modularHeadToFrameScene,
  parseModularHeadGlb,
  type OpticalProvenanceReceipt,
  type QuantizedModularBust,
} from '../src/modularHeadImport.ts';

function validReceipt(): OpticalProvenanceReceipt {
  return {
    schema: 'sakugra.optical_multiview_provenance.v1',
    studio: 'Sakugra Atelier',
    capture_method: 'optical_multiview_turnaround',
    subject: 'Sakugra Founder Atelier Modular Bust',
    zero_ai_attestation: {
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
      diffusion_weights_loaded: false,
      cc_by_nc_models_used: [],
      zero_rgb_photo_pii: true,
    },
    spdx_models_used: [
      { name: 'MoGe-2-ViTL', repo_id: 'Ruicheng/moge-2-vitl-normal-onnx', spdx: 'MIT' },
      { name: 'OpenCV-MultiView-Dense-Stereo', repo_id: 'opencv/farneback-patchmatch-stereo', spdx: 'Apache-2.0' },
      { name: 'Sakugra-Photometric-SfS-1024', repo_id: 'sakugra/photometric-sfs-1024', spdx: 'MIT' },
      { name: 'Sakugra-Nehab2005-Multigrid-PCG', repo_id: 'sakugra/nehab-multigrid-pcg', spdx: 'MIT' },
    ],
  };
}

function encodeB64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

function buildQuantizedTestBust(): QuantizedModularBust {
  // 8 vertices forming 4 triangles covering BUST (8), SOCKET (12), HAIR (14), PLINTH (13), BEARD (15)
  const verts: [number, number, number][] = [
    [-0.4, 0.0, 2.7],
    [0.4, 0.0, 2.7],
    [0.0, 1.0, 3.5],
    [-0.35, 1.4, 2.8],
    [0.35, 1.4, 2.8],
    [0.0, 2.2, 2.7],
    [-0.25, 2.7, 3.1],
    [0.25, 2.7, 3.1],
  ];
  const min: [number, number, number] = [-0.4, 0.0, 2.7];
  const max: [number, number, number] = [0.4, 2.7, 3.5];
  const qBuf = new ArrayBuffer(verts.length * 6);
  const qDv = new DataView(qBuf);
  let pqx = 0;
  let pqy = 0;
  let pqz = 0;
  for (let v = 0; v < verts.length; v++) {
    const qx = Math.round(((verts[v][0] - min[0]) / (max[0] - min[0])) * 32767);
    const qy = Math.round(((verts[v][1] - min[1]) / (max[1] - min[1])) * 32767);
    const qz = Math.round(((verts[v][2] - min[2]) / (max[2] - min[2])) * 32767);
    qDv.setInt16(v * 6, qx - pqx, true);
    qDv.setInt16(v * 6 + 2, qy - pqy, true);
    qDv.setInt16(v * 6 + 4, qz - pqz, true);
    pqx = qx;
    pqy = qy;
    pqz = qz;
  }

  const tris = [
    [0, 1, 2],
    [3, 4, 5],
    [3, 5, 6],
    [5, 6, 7],
    [3, 4, 2],
  ];
  const flat = tris.flat();
  const iBuf = new ArrayBuffer(flat.length * 2);
  const iDv = new DataView(iBuf);
  let prev = 0;
  for (let i = 0; i < flat.length; i++) {
    iDv.setInt16(i * 2, flat[i] - prev, true);
    prev = flat[i];
  }

  return {
    schema: 'sakugra.founder_atelier_bust.v1',
    vertexCount: verts.length,
    triangleCount: tris.length,
    bounds: { min, max },
    posDeltaI16B64: encodeB64(new Uint8Array(qBuf)),
    idxDeltaI16B64: encodeB64(new Uint8Array(iBuf)),
    partRle: [MODULAR_HEAD_PART.PLINTH, 1, MODULAR_HEAD_PART.BUST, 1, MODULAR_HEAD_PART.SOCKET, 1, MODULAR_HEAD_PART.HAIR, 1, MODULAR_HEAD_PART.BEARD, 1],
    provenance: validReceipt(),
  };
}

function buildMultiPartModularGlb(): Uint8Array {
  const pos = new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    0.2, 0.2, 0.1, 0.3, 0.2, 0.1, 0.25, 0.3, 0.1,
    -0.3, 0.8, 0.0, 0.3, 0.8, 0.0, 0.0, 1.1, 0.0,
    -0.2, -0.2, 0.0, 0.2, -0.2, 0.0, 0.0, -0.4, 0.0,
  ]);
  const nrm = new Float32Array([
    0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1, 0, 0, 1,
  ]);
  const idx = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const bin = new Uint8Array(pos.byteLength + nrm.byteLength + idx.byteLength);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(nrm.buffer), pos.byteLength);
  bin.set(new Uint8Array(idx.buffer), pos.byteLength + nrm.byteLength);

  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2, 3] }],
    nodes: [
      { name: 'Cranium', mesh: 0 },
      { name: 'Eyeball_L', mesh: 1 },
      { name: 'HairCap', mesh: 2 },
      { name: 'BeardShell', mesh: 3 },
    ],
    materials: [{ name: 'Cranium' }, { name: 'Eyeball_L' }, { name: 'HairCap' }, { name: 'BeardShell' }],
    meshes: [0, 1, 2, 3].map((m) => ({
      name: ['Cranium', 'Eyeball_L', 'HairCap', 'BeardShell'][m],
      primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: m + 2, material: m, mode: 4 }],
    })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 12, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 12, type: 'VEC3' },
      { bufferView: 2, byteOffset: 0, componentType: 5125, count: 3, type: 'SCALAR' },
      { bufferView: 2, byteOffset: 12, componentType: 5125, count: 3, type: 'SCALAR' },
      { bufferView: 2, byteOffset: 24, componentType: 5125, count: 3, type: 'SCALAR' },
      { bufferView: 2, byteOffset: 36, componentType: 5125, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: nrm.byteLength },
      { buffer: 0, byteOffset: pos.byteLength + nrm.byteLength, byteLength: idx.byteLength },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  };

  let jStr = JSON.stringify(gltf);
  while (jStr.length % 4 !== 0) jStr += ' ';
  const jBytes = new TextEncoder().encode(jStr);
  const total = 12 + 8 + jBytes.byteLength + 8 + bin.byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jBytes.byteLength, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jBytes, 20);
  const binOff = 20 + jBytes.byteLength;
  dv.setUint32(binOff, bin.byteLength, true);
  dv.setUint32(binOff + 4, 0x004e4942, true);
  out.set(bin, binOff + 8);
  return out;
}

describe('assertCleanOpticalProvenance', () => {
  it('accepts clean commercial MIT/Apache-2.0 zero-diffusion receipt', () => {
    expect(ALLOWED_SPDX_LICENSES).toContain('MIT');
    expect(ALLOWED_SPDX_LICENSES).toContain('Apache-2.0');
    expect(BLOCKED_DIFFUSION_MODELS).toContain('marigold');
    expect(BLOCKED_NC_MODELS).toContain('sapiens');
    expect(() => assertCleanOpticalProvenance(validReceipt())).not.toThrow();
  });

  it('rejects diffusion models, non-zero ai_generated_pixels, CC-BY-NC models, and banned phrases', () => {
    const r1 = validReceipt();
    expect(() => assertCleanOpticalProvenance({ ...r1, zero_ai_attestation: { ...r1.zero_ai_attestation, ai_generated_pixels: 1 } })).toThrow();
    expect(() => assertCleanOpticalProvenance({ ...r1, zero_ai_attestation: { ...r1.zero_ai_attestation, diffusion_weights_loaded: true } })).toThrow();
    expect(() => assertCleanOpticalProvenance({ ...r1, zero_ai_attestation: { ...r1.zero_ai_attestation, cc_by_nc_models_used: ['sapiens-normal'] } })).toThrow();
    expect(() => assertCleanOpticalProvenance({ ...r1, spdx_models_used: [{ name: 'Marigold-Normals', spdx: 'Apache-2.0' }] })).toThrow();
    expect(() => assertCleanOpticalProvenance({ ...r1, spdx_models_used: [{ name: 'DSINE', spdx: 'MIT' }] })).toThrow();
    expect(() => assertCleanOpticalProvenance({ ...r1, spdx_models_used: [{ name: 'MoGe-2-ViTL', spdx: 'CC-BY-NC-4.0' }] })).toThrow();
    expect(() => assertCleanOpticalProvenance({ ...r1, subject: 'Reconstructed from generated views' })).toThrow();
  });
});

describe('decodeBase64Bytes', () => {
  it('decodes arbitrary byte payloads cleanly and rejects malformed input', () => {
    const raw = new Uint8Array([0, 1, 127, 128, 254, 255, 42]);
    const decoded = decodeBase64Bytes(encodeB64(raw));
    expect(Array.from(decoded)).toEqual(Array.from(raw));
    expect(decodeBase64Bytes('').byteLength).toBe(0);
    expect(() => decodeBase64Bytes('abc!')).toThrow();
    expect(() => decodeBase64Bytes('ab')).toThrow();
  });
});

describe('decodeQuantizedModularBust & modularHeadToFrameScene', () => {
  it('decodes int16 delta bust deterministically within expected bounds and validates FrameScene', () => {
    const payload = buildQuantizedTestBust();
    const assetA = decodeQuantizedModularBust(payload);
    const assetB = decodeQuantizedModularBust(payload);

    expect(assetA.mesh.vertexCount).toBe(8);
    expect(assetA.mesh.triangleCount).toBe(5);
    expect(assetA.hasHairCap).toBe(true);
    expect(assetA.hasBeardShell).toBe(true);
    expect(assetA.hasPlinth).toBe(true);
    expect(assetA.mesh.bounds.min[0]).toBeGreaterThanOrEqual(-0.55);
    expect(assetA.mesh.bounds.max[0]).toBeLessThanOrEqual(0.55);
    expect(assetA.mesh.bounds.min[1]).toBeGreaterThanOrEqual(0);
    expect(assetA.mesh.bounds.max[1]).toBeLessThanOrEqual(2.88);
    expect(assetA.mesh.bounds.min[2]).toBeGreaterThanOrEqual(2.62);
    expect(assetA.mesh.bounds.max[2]).toBeLessThanOrEqual(3.60);

    const sceneA = modularHeadToFrameScene(assetA, { yawRad: 0.25, pitchRad: -0.05, scale: 1.0, offset: [0, 0, 0] });
    const sceneB = modularHeadToFrameScene(assetB, { yawRad: 0.25, pitchRad: -0.05, scale: 1.0, offset: [0, 0, 0] });
    expect(validateFrameScene(sceneA)).toEqual([]);
    expect(hashFrameScene(sceneA)).toBe(hashFrameScene(sceneB));

    // Verify hair/beard/plinth toggles and PART_CLASS / TRI_FLAG assignments.
    const noHair = modularHeadToFrameScene(assetA, { showHairCap: false, showBeardShell: false, showPlinth: false });
    expect(validateFrameScene(noHair)).toEqual([]);
    expect(noHair.indices.length / 3).toBe(2);
    expect(Array.from(sceneA.triPartClass)).toContain(PART_CLASS.hair);
    expect(Array.from(sceneA.triPartClass)).toContain(PART_CLASS.face);
    expect(Array.from(sceneA.triFlags).some((f) => (f & TRI_FLAG.shell) !== 0)).toBe(true);
  });
});

describe('parseModularHeadGlb', () => {
  it('parses multi-part GLB named materials into semantic modular head parts', () => {
    const glb = buildMultiPartModularGlb();
    const asset = parseModularHeadGlb(glb, validReceipt());
    expect(asset.mesh.triangleCount).toBe(4);
    expect(asset.hasHairCap).toBe(true);
    expect(asset.hasBeardShell).toBe(true);
    expect(asset.parts.map((p) => p.partId)).toEqual([
      MODULAR_HEAD_PART.BUST,
      MODULAR_HEAD_PART.SOCKET,
      MODULAR_HEAD_PART.HAIR,
      MODULAR_HEAD_PART.BEARD,
    ]);
    const scene = modularHeadToFrameScene(asset, { showBeardShell: false });
    expect(validateFrameScene(scene)).toEqual([]);
    expect(scene.indices.length / 3).toBe(3);
  });

  it('rejects commercial_use_allowed=false receipts and decodes v2 varint-zigzag bust payloads', () => {
    const ncReceipt = { ...validReceipt(), commercial_use_allowed: false };
    expect(() => assertCleanOpticalProvenance(ncReceipt)).toThrow(/commercial_use_allowed/);

    const encodeVarint = (vals: number[]): string => {
      const out: number[] = [];
      for (const v of vals) {
        let zz = v < 0 ? ((-v << 1) - 1) >>> 0 : (v << 1) >>> 0;
        while (zz >= 0x80) {
          out.push((zz & 0x7f) | 0x80);
          zz >>>= 7;
        }
        out.push(zz & 0x7f);
      }
      return Buffer.from(out).toString('base64');
    };
    const v2Payload: QuantizedModularBust = {
      schema: 'sakugra.founder_atelier_bust.v2',
      quantBits: 12,
      vertexCount: 3,
      triangleCount: 1,
      bounds: { min: [-0.5, 0.0, 2.65], max: [0.5, 2.85, 3.55] },
      posVarintB64: encodeVarint([0, 0, 0, 4095, 0, 0, -2048, 4095, 4095]),
      idxVarintB64: encodeVarint([0, 1, 1]),
      partRle: [MODULAR_HEAD_PART.BUST, 1],
      provenance: { ...validReceipt(), commercial_use_allowed: true },
    };
    const decoded = decodeQuantizedModularBust(v2Payload);
    expect(decoded.mesh.vertexCount).toBe(3);
    expect(decoded.mesh.triangleCount).toBe(1);
    expect(decoded.mesh.positions[0]).toBeCloseTo(-0.5, 4);
    expect(decoded.mesh.positions[3]).toBeCloseTo(0.5, 4);
  });
});
