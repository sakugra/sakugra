/**
 * Compiles a Sakugra `StageSceneDoc` into a Godot 4.7 `MemoryStageSpec` JSON contract
 * paired with `packages/sakugra-pack/godot/memory_fx_rack.gdshader` and `memory_stage.gd`.
 */
import { MemoryStageSpec, SCHEMA_VERSION, assertValid, type AudioAnalysisSpec, type StageSceneDoc } from '@sakugra/contracts';
import { FX_DEFINITIONS, evaluateFxRackAt } from './fxCompositor.ts';

export function compileMemoryStage(
  doc: StageSceneDoc,
  audio?: AudioAnalysisSpec | null,
  opts: { sampleHz?: number; viewport?: [number, number] } = {},
): MemoryStageSpec {
  const sampleHz = Math.max(4, Math.min(60, opts.sampleHz ?? 15));
  const totalSamples = Math.max(2, Math.ceil(doc.duration * sampleHz) + 1);
  const vp: [number, number] = opts.viewport ?? (doc.aspect === '9:16' ? [360, 640] : doc.aspect === '1:1' ? [360, 360] : [640, 360]);

  const fxKeyframes: Record<string, { t: number; v: number }[]> = {};
  for (const def of FX_DEFINITIONS) fxKeyframes[def.key] = [];

  for (let i = 0; i < totalSamples; i++) {
    const t = Math.min(doc.duration, Math.round((i / sampleHz) * 1000) / 1000);
    const evalFx = evaluateFxRackAt(doc, audio, t);
    for (const def of FX_DEFINITIONS) {
      fxKeyframes[def.key].push({
        t,
        v: Math.min(2, Math.max(0, Math.round(evalFx.values[def.key] * 1000) / 1000)),
      });
    }
  }

  const project2d = (pos: readonly [number, number, number]): [number, number] => [
    Math.round(vp[0] * 0.5 + pos[0] * (vp[0] * 0.24)),
    Math.round(vp[1] * 0.78 - pos[1] * (vp[1] * 0.22)),
  ];

  const spec: MemoryStageSpec = {
    schema_version: SCHEMA_VERSION,
    memory_id: doc.slug,
    title: doc.title,
    viewport: vp,
    fps: doc.fps,
    duration: doc.duration,
    bpm: doc.bpm,
    cuts: doc.cameraCuts.map((c) => {
      const cam = doc.cameras.find((cm) => cm.id === c.cameraId) ?? doc.cameras[0];
      return {
        id: c.id,
        start: c.start,
        end: c.end,
        transition: c.transition,
        zoom: Math.round((46 / Math.max(15, cam.fov)) * 100) / 100,
        pan_px: [Math.round(cam.target[0] * 60), Math.round((1 - cam.target[1]) * 40)],
        roll_deg: cam.rollDeg,
        shake: cam.handheldShake,
      };
    }),
    cast_tracks: doc.actors
      .filter((a) => a.renderMode === 'SAKUGRA_ACTOR')
      .map((a) => {
        const clip = a.clips[0];
        const endPos = a.endPosition ?? a.position;
        return {
          id: a.id,
          character: a.character ?? 'hero_vagabond',
          weapon: a.weapon ?? null,
          anim: clip?.stateOrClip ?? 'idle_unarmed',
          dir: 's' as const,
          start: clip?.start ?? 0,
          duration: clip?.duration ?? doc.duration,
          start_px: project2d(a.position),
          end_px: project2d(endPos),
          scale: a.scale,
        };
      }),
    shatter_props: doc.props.map((p) => ({
      id: p.id,
      kind: p.kind,
      origin_px: project2d(p.position),
      trigger_sec: p.triggerTime ?? 0,
      accent_hex: p.accentHex,
      shards_count: p.shardCount ?? (p.kind === 'SHATTER_VESSEL' ? 38 : 0),
      seed: p.seed ?? 14809,
      impulse: p.impulse ?? (p.kind === 'SHATTER_VESSEL' ? 3.8 : 0),
    })),
    fx_keyframes: fxKeyframes,
  };

  assertValid(MemoryStageSpec, spec, `MemoryStageSpec(${doc.slug})`);
  return spec;
}
