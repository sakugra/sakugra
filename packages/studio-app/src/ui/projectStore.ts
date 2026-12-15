/**
 * The user's Project Scenes: a mutable list seeded from the monitor's starter scenes. Every edit is
 * undoable (40 snapshots), kept in `localStorage` and, while the studio server is connected, mirrored
 * to `/api/project` so the desktop app and the browser see the same project.
 */
import { MONITOR_SCENES } from '../monitorSceneList.ts';
import { type StudioApi } from './api.ts';

export interface ProjectSceneItem {
  id: string;
  /** The `MonitorSceneInfo.id` whose kernel renders this scene. */
  starterId: string;
  label: string;
  blurb: string;
  code: string;
  cartridge: string;
  lightAz: number;
  yawDeg: number;
  contrast: number;
  warmth: number;
  fps: number;
  frames: number;
}

export const PROJECT_STORAGE_KEY = 'sakugra.project.scenes.v1';
const MAX_UNDO = 40;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

const fromStarter = (s: (typeof MONITOR_SCENES)[number]): ProjectSceneItem => ({
  id: s.id,
  starterId: s.id,
  label: s.label,
  blurb: s.blurb,
  code: s.code,
  cartridge: s.cartridge,
  lightAz: -40,
  yawDeg: 0,
  contrast: 0,
  warmth: 0,
  fps: s.fps,
  frames: s.frames,
});

export const starterScenes = (): ProjectSceneItem[] => MONITOR_SCENES.map(fromStarter);

const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const text = (v: unknown, d: string, max: number): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d);

/** Scenes read from storage or the server: unknown kernels are dropped, every field is bounded. Null when not a list. */
export function sanitizeScenes(raw: unknown): ProjectSceneItem[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ProjectSceneItem[] = [];
  const ids = new Set<string>();
  for (const r of raw as Record<string, unknown>[]) {
    const s = MONITOR_SCENES.find((x) => x.id === r?.starterId);
    const id = text(r?.id, '', 64);
    if (!s || !/^[\w-]+$/.test(id) || ids.has(id)) continue;
    ids.add(id);
    const d = fromStarter(s);
    out.push({
      id,
      starterId: s.id,
      label: text(r.label, d.label, 80),
      blurb: text(r.blurb, d.blurb, 200),
      code: text(r.code, d.code, 8),
      cartridge: text(r.cartridge, d.cartridge, 64),
      lightAz: num(r.lightAz, -40, -180, 180),
      yawDeg: num(r.yawDeg, 0, -180, 180),
      contrast: num(r.contrast, 0, -40, 40),
      warmth: num(r.warmth, 0, -40, 40),
      fps: num(r.fps, d.fps, 1, 60),
      frames: d.frames,
    });
  }
  return out;
}

export class ProjectStore {
  scenes: ProjectSceneItem[];
  /** Called after every change (edit, undo, redo, server load). */
  onChange: () => void = () => {};
  private past: string[] = [];
  private future: string[] = [];
  private api: StudioApi | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly storage: Store | null;

  constructor(storage: Store | null = typeof localStorage !== 'undefined' ? localStorage : null) {
    this.storage = storage;
    let saved: ProjectSceneItem[] | null = null;
    try {
      saved = sanitizeScenes(JSON.parse(storage?.getItem(PROJECT_STORAGE_KEY) ?? 'null'));
    } catch {
      saved = null;
    }
    this.scenes = saved ?? starterScenes();
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  find(id: string): ProjectSceneItem | undefined {
    return this.scenes.find((s) => s.id === id);
  }

  /** Server connected: adopt its project when it has one, else hand it ours. */
  async connect(api: StudioApi): Promise<void> {
    this.api = api;
    const remote = await api.loadProject<{ scenes?: unknown }>();
    const scenes = sanitizeScenes(remote?.scenes);
    if (!scenes) return void this.persist();
    this.scenes = scenes;
    this.writeLocal();
    this.onChange();
  }

  /** A new scene from `base` (the look on screen), placed after `afterId` or at the end. */
  addScene(base: Partial<ProjectSceneItem> & { starterId: string }, afterId?: string): ProjectSceneItem | null {
    const s = MONITOR_SCENES.find((x) => x.id === base.starterId);
    if (!s) return null;
    const item: ProjectSceneItem = { ...fromStarter(s), label: `Scene ${this.scenes.length + 1}`, ...base, id: this.newId() };
    this.commit(() => {
      const i = afterId ? this.scenes.findIndex((x) => x.id === afterId) : -1;
      this.scenes.splice(i < 0 ? this.scenes.length : i + 1, 0, item);
    });
    return item;
  }

  duplicateScene(id: string): ProjectSceneItem | null {
    const s = this.find(id);
    return s ? this.addScene({ ...s, label: `${s.label} copy`.slice(0, 80) }, id) : null;
  }

  renameScene(id: string, label: string): boolean {
    const s = this.find(id);
    const name = label.trim().slice(0, 80);
    if (!s || !name || name === s.label) return false;
    this.commit(() => (s.label = name));
    return true;
  }

  deleteScene(id: string): ProjectSceneItem | null {
    const i = this.scenes.findIndex((s) => s.id === id);
    if (i < 0) return null;
    const [gone] = this.scenes.slice(i, i + 1);
    this.commit(() => this.scenes.splice(i, 1));
    return gone;
  }

  reorderScene(id: string, delta: -1 | 1): boolean {
    const i = this.scenes.findIndex((s) => s.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= this.scenes.length) return false;
    this.commit(() => ([this.scenes[i], this.scenes[j]] = [this.scenes[j], this.scenes[i]]));
    return true;
  }

  restoreStarterScenes(): void {
    this.commit(() => (this.scenes = starterScenes()));
  }

  /** An AI Live Feed item kept as a scene: the kernel on screen with the item's cartridge. */
  saveFeedItemAsScene(label: string, starterId: string, cartridge?: string): ProjectSceneItem | null {
    return this.addScene({ starterId, label: label.slice(0, 80), ...(cartridge ? { cartridge } : {}) });
  }

  /** Look edits (cartridge, light, grade) are saved but are not undo steps. */
  patchScene(id: string, patch: Partial<Omit<ProjectSceneItem, 'id' | 'starterId'>>): void {
    const s = this.find(id);
    if (!s || Object.entries(patch).every(([k, v]) => s[k as keyof ProjectSceneItem] === v)) return;
    Object.assign(s, patch);
    this.persist();
  }

  undo(): boolean {
    return this.step(this.past, this.future);
  }

  redo(): boolean {
    return this.step(this.future, this.past);
  }

  private step(from: string[], to: string[]): boolean {
    const snap = from.pop();
    if (snap === undefined) return false;
    to.push(JSON.stringify(this.scenes));
    this.scenes = JSON.parse(snap) as ProjectSceneItem[];
    this.persist();
    this.onChange();
    return true;
  }

  private commit(fn: () => void): void {
    this.past.push(JSON.stringify(this.scenes));
    if (this.past.length > MAX_UNDO) this.past.shift();
    this.future = [];
    fn();
    this.persist();
    this.onChange();
  }

  private newId(): string {
    let n = this.scenes.length + 1;
    while (this.find(`scene_${n}`)) n++;
    return `scene_${n}`;
  }

  private writeLocal(): void {
    try {
      this.storage?.setItem(PROJECT_STORAGE_KEY, JSON.stringify(this.scenes));
    } catch {
      // private mode or full storage: the project lives for this session
    }
  }

  private persist(): void {
    this.writeLocal();
    if (!this.api?.connected) return;
    clearTimeout(this.saveTimer);
    // slider drags patch many times a second: the server gets the settled project
    this.saveTimer = setTimeout(() => void this.api?.saveProject({ version: 1, scenes: this.scenes }), 500);
  }
}
