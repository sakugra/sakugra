import { describe, expect, it } from 'vitest';
import * as c from '../src/index.ts';

describe('2.3.0 CinemaSceneDoc, CameraRig, Material, Node & Foley schemas', () => {
  const validDoc: c.CinemaSceneDoc = {
    schema_version: c.SCHEMA_VERSION,
    slug: 'wall_street_lightspeed',
    title: 'Wall Street vs. Speed of Light',
    bpm: 174,
    fps: 60,
    duration: 12.0,
    aspect: '9:16',
    audioFile: null,
    voiceoverActive: false,
    acousticSpace: 'blasted_rock_tunnel',
    timeWarp: [
      { t: 0, simTime: 0 },
      { t: 4.0, simTime: 4.0 },
      { t: 6.5, simTime: 4.12 },
      { t: 8.0, simTime: 3.4 },
      { t: 12.0, simTime: 8.0 },
    ],
    materials: [
      { id: 'mat_titanium', kind: 'PBR_BRUSHED_METAL', albedoHex: 'c8d4e6', roughness: 0.24, metallic: 0.94, anisotropy: 0.78 },
      { id: 'mat_prism', kind: 'DISPERSIVE_GLASS', albedoHex: 'e8f6ff', roughness: 0.04, ior: 1.52, cauchyDispersion: 0.045 },
      { id: 'mat_laser', kind: 'LASER_BEAM_VOLUMETRIC', albedoHex: '3ce8ff', emissionHex: '3ce8ff', emissionEnergy: 12.0 },
    ],
    cameraRigs: [
      {
        id: 'rig_dolly',
        name: 'Tunnel Spline Dolly',
        mode: 'SPLINE_DOLLY',
        position: [0, 2.2, 12],
        target: [0, 1.0, 0],
        fov: 48,
        rollDeg: 0,
        spline: [
          { t: 0, position: [0, 6.0, 18], target: [0, 1.2, 0], fov: 52, rollDeg: 0 },
          { t: 4, position: [0.4, 1.4, 4.2], target: [0, 1.0, -2], fov: 44, rollDeg: -3 },
        ],
        envelopeMod: { source: 'sub', fovBoostDeg: 2.5, shakeAmp: 0.03 },
      },
      {
        id: 'rig_orbit',
        name: 'Prism Bullet-Time 180',
        mode: 'BULLET_TIME_ORBIT',
        position: [0, 1.3, 3.2],
        target: [0, 1.1, 0],
        fov: 40,
        rollDeg: -4,
        orbitRadius: 3.2,
        orbitStartDeg: -90,
        orbitEndDeg: 90,
        orbitHeight: 1.35,
      },
      {
        id: 'rig_vertigo',
        name: 'Chronograph Vertigo Zoom',
        mode: 'VERTIGO_DOLLY_ZOOM',
        position: [0, 1.1, 4.0],
        target: [0, 1.1, 0],
        fov: 35,
        rollDeg: 0,
        vertigoSubjectWidthM: 1.8,
        vertigoStartDistM: 1.6,
        vertigoEndDistM: 6.4,
      },
    ],
    cameraCuts: [
      { id: 'cut_0', start: 0, end: 4.0, rigId: 'rig_dolly', transition: 'HARD_CUT', label: 'Earth to Shaft' },
      { id: 'cut_1', start: 4.0, end: 8.0, rigId: 'rig_orbit', transition: 'FLASH_CUT', beatSyncMode: 'narrative_hold', label: 'Bullet-Time Prism' },
      { id: 'cut_2', start: 8.0, end: 12.0, rigId: 'rig_vertigo', transition: 'WHIP_BLUR', label: 'Microwave Dish Vertigo' },
    ],
    nodes: [
      {
        id: 'allegheny_ridge',
        name: 'Allegheny Rock Bore',
        kind: 'TERRAIN_HEIGHTFIELD',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        materialId: 'mat_titanium',
        seed: 827,
        terrain: { widthM: 32, depthM: 48, reliefM: 9.5, boreTunnel: { radiusM: 2.4, axisZ: true } },
      },
      {
        id: 'core_prism',
        name: 'Fiber Cauchy Prism',
        kind: 'CRYSTAL_PRISM',
        position: [0, 1.15, 0],
        rotation: [12, 28, 0],
        scale: [1, 1, 1],
        materialId: 'mat_prism',
        shatter: { triggerSimTime: 4.05, shardCount: 42, impulse: 5.2 },
      },
      {
        id: 'sky_link',
        name: 'Line-of-Sight Microwave Laser',
        kind: 'LASER_BEAM',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        materialId: 'mat_laser',
        beam: { from: [0, 1.15, -24], to: [0, 1.15, 24], radiusM: 0.08, pulseHz: 12 },
      },
      {
        id: 'hook_caption',
        name: 'Hook Card',
        kind: 'HUD_CALLOUT',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        hud: { headline: 'GLASS IS 31% TOO SLOW', subline: '4.18 MS SAVED IN AIR', startSec: 0.05, endSec: 3.4, anchorYFrac: 0.2, silentReadSafe: true },
      },
    ],
    foleyCues: [
      { id: 'cue_tick', kind: 'watch_escapement_tick', startSec: 0.1, gainDb: -4, pan: -0.15, space: 'tight_chronograph_booth' },
      { id: 'cue_blast', kind: 'rock_dynamite_blast', startSec: 2.2, gainDb: -1.5, pan: 0, space: 'blasted_rock_tunnel' },
      { id: 'cue_glass', kind: 'glass_shatter_heavy', startSec: 4.05, gainDb: -1.0, pan: 0.1, followTimeWarp: true },
    ],
    postFx: {
      bloomIntensity: 0.72,
      chromaticDispersion: 0.28,
      asciiEdgeMix: 0.36,
      beatGateAscii: true,
      shockwaveTimes: [4.05],
      vignette: 0.32,
    },
  };

  it('validates a complete 2.3.0 CinemaSceneDoc including reverse-rewind simTime curves', () => {
    expect(c.validate(c.CinemaSceneDoc, validDoc)).toEqual([]);
  });

  it('rejects SPLINE_DOLLY without control points, VERTIGO without subject width, unknown rigId, or decreasing timeWarp t', () => {
    const badSpline = structuredClone(validDoc);
    badSpline.cameraRigs[0] = { ...badSpline.cameraRigs[0], spline: undefined };
    expect(c.validate(c.CinemaSceneDoc, badSpline).join('\n')).toMatch(/SPLINE_DOLLY/);

    const badVertigo = structuredClone(validDoc);
    badVertigo.cameraRigs[2] = { ...badVertigo.cameraRigs[2], vertigoSubjectWidthM: undefined };
    expect(c.validate(c.CinemaSceneDoc, badVertigo).join('\n')).toMatch(/VERTIGO_DOLLY_ZOOM/);

    const badRigRef = structuredClone(validDoc);
    badRigRef.cameraCuts[1] = { ...badRigRef.cameraCuts[1], rigId: 'missing_rig' };
    expect(c.validate(c.CinemaSceneDoc, badRigRef).join('\n')).toMatch(/unknown camera rig/);

    const badWarp = structuredClone(validDoc);
    badWarp.timeWarp = [{ t: 2.0, simTime: 2.0 }, { t: 1.5, simTime: 1.5 }];
    expect(c.validate(c.CinemaSceneDoc, badWarp).join('\n')).toMatch(/non-decreasing/);
  });
});
