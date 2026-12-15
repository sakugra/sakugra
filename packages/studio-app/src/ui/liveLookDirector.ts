/**
 * Live AI & Look-Dev scene steering, Wildcard A/B split compositor, and hardware WebGL2 probe (`liveLookDirector.ts`).
 *
 * Pure browser/worker-safe TypeScript (zero `node:*` imports, zero generative pixels).
 * Translates natural-language prompts directly into deterministic 3D scene, Style Cartridge,
 * lighting, yaw, grading, Detail stop, Environment feel, and Wildcard A/B counter-pitch updates.
 */
import {
  DETAIL_DEFAULT,
  STYLE_CARTRIDGES,
  clamp,
  clampDetail,
  compileDetailProfile,
  resolveEffectiveComputeMode,
  type CompanionEnvironmentMode,
  type ComputeMode,
  type EffectiveComputeMode,
} from '@sakugra/contracts';
import { GpuViewportEngine } from '@sakugra/pixel-renderer';
import { planCreativeIdea } from '../coDirector.ts';
import { buildFaithfulAndWildcardPitches } from '../director/wildcardCounterPitch.ts';

export interface LiveSteerInput {
  readonly prompt: string;
  readonly currentSceneId: string;
  readonly currentCartridge: string;
  readonly currentLightAz: number;
  readonly currentYawDeg: number;
  readonly currentContrast: number;
  readonly currentWarmth: number;
  readonly currentDetail: number;
  readonly currentEnvironmentMode: CompanionEnvironmentMode;
  readonly wildcardCounterPitch: boolean;
}

export interface LiveSteerDecision {
  readonly prompt: string;
  readonly sceneId: string;
  readonly sceneChanged: boolean;
  readonly cartridgeId: string;
  readonly cartridgeShortCode: string;
  readonly cartridgeTitle: string;
  readonly wildcardEnabled: boolean;
  readonly wildcardCartridgeId: string;
  readonly wildcardShortCode: string;
  readonly wildcardTitle: string;
  readonly wildcardRationale: string;
  readonly lightAz: number;
  readonly yawDeg: number;
  readonly contrast: number;
  readonly warmth: number;
  readonly detail: number;
  readonly detailChanged: boolean;
  readonly environmentMode: CompanionEnvironmentMode;
  readonly environmentChanged: boolean;
  readonly touchedControls: string[];
  readonly summary: string;
  readonly whyWeTrimmedThis: string;
  readonly recipeCall: { tool: string; args: Record<string, unknown> };
}

const SCENE_KEYWORDS: readonly { id: string; pattern: RegExp }[] = [
  { id: 'shinobi_katana', pattern: /\b(shinobi|katana|samurai|ninja|warrior|slash|iaijutsu|blade|sword)\b/i },
  { id: 'f31_totem', pattern: /\b(totem|penrose|monolith|obelisk|impossible\s+stair)\b/i },
  { id: 'founder_bust', pattern: /\b(bust|statue|sculpt|marble\s+head|portrait\s+bust|plinth)\b/i },
  { id: 'breakcore_stage', pattern: /\b(breakcore|timeline\s+cut|music\s+stage|beat\s+cut)\b/i },
  { id: 'f28_portal', pattern: /\b(courtyard|dreamscape|sunlit\s+arch|colonnade|archway)\b/i },
];

function matchExplicitCartridge(prompt: string): (typeof STYLE_CARTRIDGES)[number] | null {
  const norm = prompt.trim().toLowerCase();
  if (!norm) return null;
  // 1. Exact shortcode token match (e.g., "B10", "D16", "E25", "A01", "F28")
  for (const c of STYLE_CARTRIDGES) {
    const code = c.shortCode.toLowerCase();
    const numCode = code.slice(0, 3); // e.g. b10, d16, e25
    const re = new RegExp(`\\b(${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${numCode})\\b`, 'i');
    if (re.test(norm)) return c;
  }
  // 2. Exact cartridge id match
  for (const c of STYLE_CARTRIDGES) {
    if (norm.includes(c.id.toLowerCase())) return c;
  }
  return null;
}

/** Resolve a Wildcard Take-B companion cartridge for any active hero cartridge. */
export function resolveWildcardPair(
  idea: string,
  faithfulCartridgeId: string,
): { takeAId: string; takeACode: string; takeATitle: string; takeBId: string; takeBCode: string; takeBTitle: string; rationale: string } {
  const safeId =
    faithfulCartridgeId !== 'native' && STYLE_CARTRIDGES.some((c) => c.id === faithfulCartridgeId)
      ? faithfulCartridgeId
      : 'dreamscape_sunlit_portal';
  const pair = buildFaithfulAndWildcardPitches(idea || 'dramatic architectural shot', safeId, {
    renderIntent: 'motion_60fps',
  });
  const specA = STYLE_CARTRIDGES.find((c) => c.id === pair.takeA.heroCartridgeId) ?? STYLE_CARTRIDGES[0];
  let specB = STYLE_CARTRIDGES.find((c) => c.id === pair.takeB.heroCartridgeId) ?? STYLE_CARTRIDGES[1];
  if (specB.id === specA.id) {
    specB = STYLE_CARTRIDGES.find((c) => c.id === 'risograph_2ink' && c.id !== specA.id) ?? STYLE_CARTRIDGES.find((c) => c.id !== specA.id) ?? specA;
  }
  return {
    takeAId: specA.id,
    takeACode: specA.shortCode,
    takeATitle: specA.title,
    takeBId: specB.id,
    takeBCode: specB.shortCode,
    takeBTitle: specB.title,
    rationale: pair.whyWildcardBreaksCreativeBlock,
  };
}

/** Deterministically steer the active animated 3D Monitor scene from a natural-language prompt. */
export function steerLiveMonitorPrompt(inp: LiveSteerInput): LiveSteerDecision {
  const prompt = inp.prompt.trim() || 'polish dramatic lighting and crisp ink silhouette';
  const lower = prompt.toLowerCase();
  const touched: string[] = [];

  // 1. Scene selection: preserve active scene unless user explicitly asks for another starter subject
  let sceneId = inp.currentSceneId;
  for (const cand of SCENE_KEYWORDS) {
    if (cand.pattern.test(lower)) {
      sceneId = cand.id;
      break;
    }
  }
  const sceneChanged = sceneId !== inp.currentSceneId;

  // 2. Style Cartridge via explicit token or Co-Director + Restraint Law
  const plan = planCreativeIdea(prompt, { history: true, intent: 'motion_60fps' });
  const explicitCart = matchExplicitCartridge(prompt);
  const keepCurrentOnlyForPureGradeEdit =
    !explicitCart &&
    inp.currentCartridge !== 'native' &&
    /\b(warmer|cooler|colder|brighter|darker|calmer|softer|turn\s+left|turn\s+right|more\s+detail|less\s+detail|backlight|rim\s+light|torch|lantern|wet\s+night|dry\s+rag)\b/i.test(lower) &&
    !/\b(style|cartridge|risograph|engraving|dore|noir|ascii|lidar|point\s*cloud|chrome|woodcut|linocut|halftone|comic|zine|blueprint|xray|x-ray|deco|totem|dreamscape|sfumato|sakuga)\b/i.test(lower);

  const chosenSpec = explicitCart
    ? explicitCart
    : keepCurrentOnlyForPureGradeEdit
      ? (STYLE_CARTRIDGES.find((c) => c.id === inp.currentCartridge) ?? plan.cartridge)
      : plan.cartridge;

  if (chosenSpec.id !== inp.currentCartridge) touched.push('cartridge');

  // 3. Environment Mode
  let environmentMode: CompanionEnvironmentMode = inp.currentEnvironmentMode;
  if (/\b(wet|rain|rainy|nocturne|night\s+water|puddle|flooded|water\s+mirror|reflection)\b/i.test(lower)) {
    environmentMode = 'wet_night';
  } else if (/\b(torch|lantern|candle|ember|fire|flame|raking|hearth|bonfire)\b/i.test(lower)) {
    environmentMode = 'raking_torch';
  } else if (/\b(dry\s+rag|bare\s+paper|archival\s+rag|daylight|clean\s+paper)\b/i.test(lower)) {
    environmentMode = 'dry_rag';
  }
  const environmentChanged = environmentMode !== inp.currentEnvironmentMode;

  // 4. Key Light Azimuth (-180..180, snapped to 5 deg steps)
  let lightAz = inp.currentLightAz;
  const explicitLight = lower.match(/(?:light|azimuth)\s*(-?\d{1,3})\s*(?:deg|°)?/);
  if (explicitLight) {
    lightAz = clamp(Math.round(Number(explicitLight[1]) / 5) * 5, -180, 180);
  } else if (/\b(backlight|backlit|rim\s*light|silhouette\s+light)\b/i.test(lower)) {
    lightAz = 145;
  } else if (/\b(right\s+light|from\s+(?:the\s+)?right)\b/i.test(lower)) {
    lightAz = 65;
  } else if (/\b(left\s+light|from\s+(?:the\s+)?left)\b/i.test(lower)) {
    lightAz = -65;
  } else if (/\b(front\s+light|even\s+light|flat\s+light)\b/i.test(lower)) {
    lightAz = 0;
  } else if (/\b(raking|low\s+camera|dramatic\s+shadow|chiaroscuro|tenebrist)\b/i.test(lower)) {
    lightAz = -75;
  }
  if (lightAz !== inp.currentLightAz) touched.push('lightAz');

  // 5. Camera / Subject Yaw (-180..180, snapped to 5 deg)
  let yawDeg = inp.currentYawDeg;
  const explicitYaw = lower.match(/yaw\s*(-?\d{1,3})/);
  if (explicitYaw) {
    yawDeg = clamp(Math.round(Number(explicitYaw[1]) / 5) * 5, -180, 180);
  } else if (/\b(turn\s+left|rotate\s+left|angle\s+left)\b/i.test(lower)) {
    yawDeg = clamp(inp.currentYawDeg - 45, -180, 180);
  } else if (/\b(turn\s+right|rotate\s+right|angle\s+right)\b/i.test(lower)) {
    yawDeg = clamp(inp.currentYawDeg + 45, -180, 180);
  } else if (/\b(profile|side\s+view)\b/i.test(lower)) {
    yawDeg = 90;
  } else if (/\b(3\/4|three[-\s]quarter)\b/i.test(lower)) {
    yawDeg = 35;
  } else if (/\b(center\s+camera|front\s+view|reset\s+camera)\b/i.test(lower)) {
    yawDeg = 0;
  }
  if (yawDeg !== inp.currentYawDeg) touched.push('yawDeg');

  // 6. Contrast & Warmth grading (-40..40)
  let contrast = inp.currentContrast;
  if (/\b(dramatic|high\s+contrast|stark|bold|noir|chiaroscuro|punchy)\b/i.test(lower)) {
    contrast = clamp(Math.max(16, inp.currentContrast + 16), -40, 40);
  } else if (/\b(calm|calmer|soft|softer|gentle|mist|hazy|subtle|quiet)\b/i.test(lower)) {
    contrast = clamp(Math.min(-12, inp.currentContrast - 14), -40, 40);
  } else if (/\b(reset\s+grade|neutral\s+grade)\b/i.test(lower)) {
    contrast = 0;
  }
  if (contrast !== inp.currentContrast) touched.push('contrast');

  let warmth = inp.currentWarmth;
  if (/\b(warm|warmer|crimson|lantern|amber|gold|golden|torch|ember|sunset|vermilion|candle)\b/i.test(lower)) {
    warmth = clamp(Math.max(16, inp.currentWarmth + 16), -40, 40);
  } else if (/\b(cold|colder|cool|cooler|lunar|moon|moonlit|cobalt|ice|icy|cyan|frost|arctic)\b/i.test(lower)) {
    warmth = clamp(Math.min(-16, inp.currentWarmth - 16), -40, 40);
  } else if (/\b(reset\s+grade|neutral\s+grade)\b/i.test(lower)) {
    warmth = 0;
  }
  if (warmth !== inp.currentWarmth) touched.push('warmth');

  // 7. Detail Stop (0..100)
  let detail = inp.currentDetail ?? DETAIL_DEFAULT;
  const explicitDetail = lower.match(/\bdetail\s*[:=]?\s*(\d{1,3})\b/);
  if (explicitDetail) {
    detail = clampDetail(Number(explicitDetail[1]));
  } else if (/\b(master\s*2x|archival\s+master|maximum\s+detail)\b/i.test(lower)) {
    detail = 92;
  } else if (/\b(fine\s+burin|intricate|dense\s+hatch|more\s+detail|crisp\s+2x|high\s+detail)\b/i.test(lower)) {
    detail = 80;
  } else if (/\b(block[-\s]?in|bare\s+paper|sparse|less\s+detail|breathable)\b/i.test(lower)) {
    detail = 25;
  } else if (/\b(gesture|minimal\s+ink|rough\s+sketch)\b/i.test(lower)) {
    detail = 10;
  }
  const detailChanged = detail !== inp.currentDetail;

  // 8. Wildcard Counter-Pitch
  const wildcardEnabled =
    inp.wildcardCounterPitch || /\b(wildcard|counter[-\s]?pitch|a\/b|split\s+compare)\b/i.test(lower);
  const wc = resolveWildcardPair(prompt, chosenSpec.id);

  if (touched.length === 0) touched.push('cartridge');
  const profile = compileDetailProfile(detail);
  const whyWeTrimmedThis = plan.restraint.whyWeTrimmedThis;
  const summaryParts = [
    `${chosenSpec.shortCode} · ${chosenSpec.title}`,
    environmentMode !== 'dry_rag' ? environmentMode.replace('_', ' ') : null,
    `detail ${detail} (${profile.label})`,
    wildcardEnabled ? `Wildcard A/B vs ${wc.takeBCode}` : null,
  ].filter(Boolean);

  return {
    prompt,
    sceneId,
    sceneChanged,
    cartridgeId: chosenSpec.id,
    cartridgeShortCode: chosenSpec.shortCode,
    cartridgeTitle: chosenSpec.title,
    wildcardEnabled,
    wildcardCartridgeId: wc.takeBId,
    wildcardShortCode: wc.takeBCode,
    wildcardTitle: wc.takeBTitle,
    wildcardRationale: wc.rationale,
    lightAz,
    yawDeg,
    contrast,
    warmth,
    detail,
    detailChanged,
    environmentMode,
    environmentChanged,
    touchedControls: touched,
    summary: summaryParts.join(' · '),
    whyWeTrimmedThis,
    recipeCall: {
      tool: 'sakugra_direct',
      args: {
        prompt,
        cartridgeId: chosenSpec.id,
        detail,
        environmentMode,
        ...(wildcardEnabled ? { wildcardCounterPitch: true } : {}),
      },
    },
  };
}

/** Composite Take A (left) and Take B (right) with a crisp vermilion & ink A/B split rule + center drag handle. */
export function compositeWildcardSplitRgba(
  takeA: Uint8ClampedArray,
  takeB: Uint8ClampedArray,
  w: number,
  h: number,
  splitFrac: number,
): Uint8ClampedArray {
  if (w <= 0 || h <= 0 || takeA.length !== w * h * 4 || takeB.length !== w * h * 4) return takeA;
  const out = new Uint8ClampedArray(takeA.length);
  const splitX = clamp(Math.round(w * clamp(splitFrac, 0.08, 0.92)), 1, Math.max(1, w - 2));
  const midY = h >> 1;
  for (let y = 0; y < h; y++) {
    const dyMid = Math.abs(y - midY);
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const dx = x - splitX;
      // Center diamond grip (`|dx| + |dy| <= 7`) on the split bar
      const inGrip = dyMid <= 8 && Math.abs(dx) + Math.floor(dyMid * 0.75) <= 7;
      if (inGrip) {
        const gripBorder = Math.abs(dx) + Math.floor(dyMid * 0.75) >= 5;
        out[o] = gripBorder ? 0x14 : 0xf7;
        out[o + 1] = gripBorder ? 0x13 : 0xf3;
        out[o + 2] = gripBorder ? 0x11 : 0xea;
        out[o + 3] = 255;
      } else if (dx === 0 || dx === -1) {
        // 2px Vermilion split bar (#D6361F)
        out[o] = 0xd6;
        out[o + 1] = 0x36;
        out[o + 2] = 0x1f;
        out[o + 3] = 255;
      } else if (dx === -2 || dx === 1) {
        // 1px Archival Ink border (#141311) for high-contrast separation on any rag stock
        out[o] = 0x14;
        out[o + 1] = 0x13;
        out[o + 2] = 0x11;
        out[o + 3] = 255;
      } else {
        const src = x < splitX ? takeA : takeB;
        out[o] = src[o];
        out[o + 1] = src[o + 1];
        out[o + 2] = src[o + 2];
        out[o + 3] = src[o + 3];
      }
    }
  }
  return out;
}

export interface MonitorGpuContext {
  readonly engine: GpuViewportEngine | null;
  readonly webgl2: boolean;
  readonly softwareRasterizer: boolean;
  readonly adapterName: string;
  resolveMode: (requested: ComputeMode) => EffectiveComputeMode;
}

/** Create an off-screen WebGL2 Pass-2 shading engine for Mode 1 (`null` on headless/no-GL DOMs). */
export function createMonitorGpuContext(): MonitorGpuContext {
  let gl: WebGL2RenderingContext | null = null;
  let softwareRasterizer = false;
  let adapterName = 'cpu';
  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const cv = document.createElement('canvas');
      if (typeof cv.getContext === 'function') {
        gl = cv.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
      }
      if (gl) {
        const dbg = typeof gl.getExtension === 'function' ? gl.getExtension('WEBGL_debug_renderer_info') : null;
        adapterName = String(
          dbg && typeof gl.getParameter === 'function'
            ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
            : typeof gl.getParameter === 'function'
              ? gl.getParameter(gl.RENDERER)
              : 'webgl2',
        );
        softwareRasterizer = /swiftshader|llvmpipe|software|softpipe|lavapipe|microsoft basic render/i.test(adapterName);
      }
    }
  } catch {
    gl = null;
  }
  const engine = gl ? new GpuViewportEngine(gl) : null;
  const webgl2 = engine?.backend === 'webgl2';
  return {
    engine: webgl2 ? engine : null,
    webgl2,
    softwareRasterizer,
    adapterName,
    resolveMode: (requested: ComputeMode): EffectiveComputeMode =>
      resolveEffectiveComputeMode(requested, { webgl2, webgpu: false, softwareRasterizer }).mode,
  };
}
