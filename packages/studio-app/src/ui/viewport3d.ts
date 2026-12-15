/**
 * The Three.js viewport of the Rig & Cast Forge: the lofted key mesh and skeleton of the
 * focused key pose, a direction gizmo that snaps the view to one of the 8 sprite cameras,
 * limb IK handles (a translate gizmo on the selected hand or foot) and a light handle that
 * orbits the figure.
 *
 * It is a PREVIEW. Nothing drawn here reaches an exported pixel: the handles only change
 * recipe parameters (`ov`, `light_az`, `light_el`), and the pixels come from the CPU kernel
 * in the Render Kernel Worker. Three.js is bundled with the page; the viewport loads nothing
 * at run time. Without WebGL it shows a message and the rest of the studio works as before.
 */
import { DIRS_8, cameraBasis, standardCamera } from '@sakugra/contracts';
import { silhouetteDistanceDome } from '@sakugra/mocap-bridge';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { formatPoseOverrides, parsePoseOverrides, type PoseOverride } from '../tracerOverrides.ts';
import { h } from './dom.ts';
import { IK_CHAINS, jointAt, solveChain, tipAt, type PoseData, type V3 } from './ik.ts';
import { type Studio } from './studio.ts';

const LIGHT_RADIUS = 0.75;
const CENTRE = new THREE.Vector3(0, 0.95, 0);
const HANDLE_COLOURS: Record<string, number> = { leg_l: 0x8fbf6f, leg_r: 0xd8b25a, arm_l: 0x7fb0d8, arm_r: 0xe0705c };
const SPRITE_CAMERA = standardCamera(96);

export class Viewport3D {
  readonly el: HTMLElement;
  /** False when WebGL could not be started; `reason` then says why. */
  webgl = false;
  reason = '';
  /** Frames rendered since the page loaded. */
  frames = 0;
  private readonly studio: Studio;
  private readonly host = h('div', { class: 'viewport3d', 'data-viewport3d': '' });
  private readonly hud = h('div', { class: 'hud' });
  private readonly note = h('div', { class: 'note', 'data-viewport-note': '' });
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(34, 1, 0.05, 60);
  private orbit: OrbitControls | null = null;
  private transform: TransformControls | null = null;
  private body: THREE.Mesh | null = null;
  private bones: THREE.LineSegments | null = null;
  private readonly handles = new Map<string, THREE.Mesh>();
  private readonly lightHandle = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), new THREE.MeshBasicMaterial({ color: 0xfff2b0 }));
  private readonly lightLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xfff2b0 }));
  private readonly sun = new THREE.DirectionalLight(0xffffff, 2.2);
  private readonly raycaster = new THREE.Raycaster();
  private selected: string | null = null;
  private draggingLight = false;
  private pose: PoseData | null = null;
  private dirty = true;
  private triangles = 0;
  private ghostMode: 'off' | 'card_25d' | 'depth_scan' = 'off';
  private ghostMesh: THREE.Mesh | null = null;
  private ghostFrame: { w: number; h: number; rgba: Uint8Array; dome: Uint8Array } | null = null;
  private readonly ghostSelect = h(
    'select',
    { 'data-control': 'viewport-ghost' },
    h('option', { value: 'off', text: 'ghost: off' }),
    h('option', { value: 'card_25d', text: 'ghost: 2.5D Card' }),
    h('option', { value: 'depth_scan', text: 'ghost: 3D Depth-Scan' }),
  );
  private readonly ghostFile = h('input', { type: 'file', accept: 'image/*,video/*', 'data-control': 'viewport-ghost-file', style: 'max-width:145px' });

  constructor(studio: Studio) {
    this.studio = studio;
    const dirs = h('div', { class: 'row', style: 'margin-top:4px;gap:2px;flex-wrap:wrap', 'data-dir-gizmo': '' }, h('span', { class: 'muted', text: 'view' }));
    DIRS_8.forEach((d, row) => dirs.append(h('button', { 'data-dir': d, text: d, title: `look through the ${d} sprite camera and focus that row`, onclick: () => this.snap(row, true) })));
    dirs.append(this.ghostSelect, this.ghostFile);
    this.ghostSelect.addEventListener('change', () => this.setGhostMode(this.ghostSelect.value as 'off' | 'card_25d' | 'depth_scan'));
    this.ghostFile.addEventListener('change', () => void this.loadGhostInput());
    this.host.append(this.hud);
    this.el = h('div', {}, this.host, dirs, this.note);
    this.note.textContent = 'Preview only. Drag the pale ball to orbit the light; click a limb ball, then drag its arrows to pose that limb (IK) for the focused key.';
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch (e) {
      this.fail(`WebGL is not available (${(e as Error).message.split('\n')[0].slice(0, 120)})`);
      return;
    }
    const renderer = this.renderer;
    this.webgl = true;
    renderer.setPixelRatio(1);
    renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.fail('the WebGL context was lost');
    });
    this.host.prepend(renderer.domElement);

    this.scene.background = new THREE.Color(0x181917);
    this.scene.add(new THREE.GridHelper(4, 16, 0x4a4b45, 0x2b2c28), new THREE.AxesHelper(0.25), new THREE.AmbientLight(0xffffff, 1.1), this.sun, this.sun.target, this.lightHandle, this.lightLine);
    this.sun.target.position.copy(CENTRE);
    this.orbit = new OrbitControls(this.camera, renderer.domElement);
    this.orbit.target.copy(CENTRE);
    this.orbit.addEventListener('change', () => this.invalidate());
    this.transform = new TransformControls(this.camera, renderer.domElement);
    this.transform.setMode('translate');
    this.transform.setSpace('world');
    this.transform.showX = false;
    this.transform.setSize(0.75);
    this.transform.addEventListener('change', () => this.invalidate());
    this.transform.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      if (this.orbit) this.orbit.enabled = !dragging;
      if (!dragging) this.commitIk();
    });
    this.scene.add(this.transform.getHelper());
    this.snap(studio.focus.row, false);

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', (e) => this.pointerDown(e));
    dom.addEventListener('pointermove', (e) => this.pointerMove(e));
    dom.addEventListener('pointerup', (e) => this.pointerUp(e));
    dom.addEventListener('pointercancel', (e) => this.pointerUp(e));
    new ResizeObserver(() => this.resize()).observe(this.host);
    studio.on(['planned', 'focus'], () => this.rebuild());
    studio.on('params', () => this.placeLight());
    this.resize();
    this.rebuild();
    const loop = (): void => {
      requestAnimationFrame(loop);
      if (!this.dirty || !this.renderer || this.host.offsetParent === null) return;
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
      this.frames++;
    };
    requestAnimationFrame(loop);
  }

  private fail(reason: string): void {
    this.webgl = false;
    this.reason = reason;
    this.renderer?.domElement.remove();
    this.renderer = null;
    this.hud.textContent = '';
    this.host.append(h('div', { class: 'na', style: 'padding:8px', 'data-viewport-off': '', text: `3D viewport off: ${reason}. The pixel output does not use it.` }));
  }

  private invalidate(): void {
    this.dirty = true;
  }

  private resize(): void {
    if (!this.renderer) return;
    const w = Math.max(50, this.host.clientWidth);
    const hgt = Math.max(50, this.host.clientHeight);
    this.renderer.setSize(w, hgt, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${hgt}px`;
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** Look through the sprite camera of a direction row (from the side the sprite is drawn from). */
  snap(row: number, focus: boolean): void {
    const b = cameraBasis(SPRITE_CAMERA, row);
    this.camera.position.set(CENTRE.x + b.toward[0] * 3.8, CENTRE.y + 0.2, CENTRE.z + b.toward[2] * 3.8);
    this.camera.lookAt(CENTRE);
    this.orbit?.target.copy(CENTRE);
    this.orbit?.update();
    if (focus) this.studio.setFocus(row, this.studio.focus.col);
    this.invalidate();
  }

  // ------------------------------------------------------------------ scene data

  private key(): number {
    const p = this.studio.planned;
    return p ? Math.min(this.studio.focus.col, p.columns - 1) : 0;
  }

  private rebuild(): void {
    const p = this.studio.planned;
    if (!this.renderer || !p) return;
    const col = this.key();
    const tick = p.preview.key_ticks[col] ?? 0;
    this.pose = { bones: p.preview.bones, pos: p.preview.pos, rot: p.preview.rot, lengths: p.preview.lengths };

    // the lofted key mesh, one flat colour per triangle (the material's middle ramp step)
    const m = p.preview.meshes[col];
    if (this.body) {
      this.scene.remove(this.body);
      this.body.geometry.dispose();
    }
    this.triangles = m ? m.indices.length / 3 : 0;
    if (m && this.triangles > 0) {
      const position = new Float32Array(this.triangles * 9);
      const colour = new Float32Array(this.triangles * 9);
      const c = new THREE.Color();
      for (let t = 0; t < this.triangles; t++) {
        c.setRGB(m.colors[t * 3] / 255, m.colors[t * 3 + 1] / 255, m.colors[t * 3 + 2] / 255, THREE.SRGBColorSpace);
        for (let k = 0; k < 3; k++) {
          const v = m.indices[t * 3 + k] * 3;
          const o = (t * 3 + k) * 3;
          position[o] = m.positions[v];
          position[o + 1] = m.positions[v + 1];
          position[o + 2] = m.positions[v + 2];
          colour[o] = c.r;
          colour[o + 1] = c.g;
          colour[o + 2] = c.b;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(position, 3));
      g.setAttribute('color', new THREE.BufferAttribute(colour, 3));
      g.computeVertexNormals();
      this.body = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, metalness: 0, side: THREE.DoubleSide }));
      this.scene.add(this.body);
    } else this.body = null;

    // skeleton: joint to parent, and each limb bone to its far end
    const seg: number[] = [];
    const pose = this.pose;
    p.preview.parents.forEach((parent, i) => {
      if (parent < 0) return;
      seg.push(...jointAt(pose, tick, pose.bones[parent]), ...jointAt(pose, tick, pose.bones[i]));
    });
    for (const chain of IK_CHAINS) if (pose.bones.includes(chain.lower)) seg.push(...jointAt(pose, tick, chain.lower), ...tipAt(pose, tick, chain.lower));
    if (this.bones) {
      this.scene.remove(this.bones);
      this.bones.geometry.dispose();
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(seg), 3));
    this.bones = new THREE.LineSegments(bg, new THREE.LineBasicMaterial({ color: 0xd8b25a, depthTest: false }));
    this.bones.renderOrder = 2;
    this.scene.add(this.bones);

    // IK handles at the hands and feet, when the recipe takes key-pose overrides
    const ik = !!this.studio.spec('ov') && !!p.preview.dense;
    for (const chain of IK_CHAINS) {
      let handle = this.handles.get(chain.id);
      if (!ik || !pose.bones.includes(chain.lower)) {
        if (handle) {
          if (this.selected === chain.id) this.select(null);
          this.scene.remove(handle);
          this.handles.delete(chain.id);
        }
        continue;
      }
      if (!handle) {
        handle = new THREE.Mesh(new THREE.SphereGeometry(0.04, 14, 10), new THREE.MeshBasicMaterial({ color: HANDLE_COLOURS[chain.id] ?? 0xffffff, depthTest: false }));
        handle.renderOrder = 3;
        handle.userData.chain = chain.id;
        this.handles.set(chain.id, handle);
        this.scene.add(handle);
      }
      handle.position.set(...tipAt(pose, tick, chain.lower));
    }
    this.placeLight();
    this.rebuildGhost();
    this.paintHud();
    this.invalidate();
  }

  /** Set the mocap reference ghost mode (`off`, `card_25d`, `depth_scan`). */
  setGhostMode(mode: 'off' | 'card_25d' | 'depth_scan'): void {
    this.ghostMode = mode;
    this.ghostSelect.value = mode;
    if (mode !== 'off' && !this.ghostFrame) {
      // Build a synthetic humanoid reference silhouette when no external Pixel clip is loaded yet.
      const w = 46, hgt = 60;
      const rgba = new Uint8Array(w * hgt * 4);
      const mask = new Uint8Array(w * hgt);
      const luma = new Uint8Array(w * hgt);
      for (let y = 0; y < hgt; y++) {
        for (let x = 0; x < w; x++) {
          const nx = (x - w / 2) / (w * 0.24);
          const ny = (y - hgt * 0.48) / (hgt * 0.42);
          const inside = nx * nx + ny * ny < 1;
          const i = y * w + x;
          if (inside) {
            mask[i] = 255;
            luma[i] = Math.round(160 - 60 * Math.abs(nx));
            rgba[i * 4] = 110;
            rgba[i * 4 + 1] = 175;
            rgba[i * 4 + 2] = 220;
            rgba[i * 4 + 3] = 255;
          }
        }
      }
      this.ghostFrame = { w, h: hgt, rgba, dome: silhouetteDistanceDome(mask, w, hgt, { luma }) };
    }
    this.rebuildGhost();
    this.invalidate();
  }

  private async loadGhostInput(): Promise<void> {
    const file = this.ghostFile.files?.[0];
    if (!file) return;
    const w = 64, hgt = 84;
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = hgt;
    const ctx = cv.getContext('2d')!;
    if (file.type.startsWith('video/')) {
      const vid = document.createElement('video');
      vid.muted = true;
      vid.playsInline = true;
      const url = URL.createObjectURL(file);
      try {
        vid.src = url;
        await new Promise<void>((res, rej) => {
          vid.onloadeddata = () => res();
          vid.onerror = () => rej(new Error('video decode failed'));
        });
        vid.currentTime = 0;
        ctx.drawImage(vid, 0, 0, w, hgt);
      } finally {
        URL.revokeObjectURL(url);
      }
    } else {
      const bmp = await createImageBitmap(file);
      ctx.drawImage(bmp, 0, 0, w, hgt);
    }
    const data = ctx.getImageData(0, 0, w, hgt).data;
    const mask = new Uint8Array(w * hgt);
    const luma = new Uint8Array(w * hgt);
    const bgR = data[0], bgG = data[1], bgB = data[2];
    for (let i = 0, o = 0; i < w * hgt; i++, o += 4) {
      luma[i] = (77 * data[o] + 150 * data[o + 1] + 29 * data[o + 2]) >> 8;
      mask[i] = data[o + 3] < 250 ? data[o + 3] : Math.abs(data[o] - bgR) + Math.abs(data[o + 1] - bgG) + Math.abs(data[o + 2] - bgB) > 36 ? 255 : 0;
    }
    this.ghostFrame = { w, h: hgt, rgba: new Uint8Array(data.buffer.slice(0)), dome: silhouetteDistanceDome(mask, w, hgt, { luma }) };
    if (this.ghostMode === 'off') this.ghostMode = 'depth_scan';
    this.ghostSelect.value = this.ghostMode;
    this.rebuildGhost();
    this.invalidate();
  }

  private rebuildGhost(): void {
    if (this.ghostMesh) {
      this.scene.remove(this.ghostMesh);
      this.ghostMesh.geometry.dispose();
      this.ghostMesh = null;
    }
    if (this.ghostMode === 'off' || !this.ghostFrame) return;
    const { w, h: hgt, rgba, dome } = this.ghostFrame;
    const pos: number[] = [];
    const col: number[] = [];
    const zScale = this.ghostMode === 'depth_scan' ? 0.28 : 0.08;
    for (let y = 0; y < hgt - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const i = y * w + x;
        if (dome[i] === 0) continue;
        const x0 = ((x / w) - 0.5) * 1.15;
        const x1 = (((x + 1) / w) - 0.5) * 1.15;
        const y0 = (1 - y / hgt) * 1.85;
        const y1 = (1 - (y + 1) / hgt) * 1.85;
        const z = -0.22 + (dome[i] / 255) * zScale;
        const cr = rgba[i * 4] / 255, cg = rgba[i * 4 + 1] / 255, cb = rgba[i * 4 + 2] / 255;
        pos.push(x0, y0, z, x0, y1, z, x1, y1, z, x0, y0, z, x1, y1, z, x1, y0, z);
        for (let k = 0; k < 6; k++) col.push(cr, cg, cb);
      }
    }
    if (pos.length === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    g.computeVertexNormals();
    this.ghostMesh = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42, side: THREE.DoubleSide }),
    );
    this.scene.add(this.ghostMesh);
  }

  private paintHud(): void {
    const p = this.studio.planned;
    if (!p) return;
    const sel = IK_CHAINS.find((c) => c.id === this.selected);
    this.hud.textContent = `key ${this.key()} of ${p.columns}, light for row ${DIRS_8[this.studio.focus.row]}${sel ? `, IK: ${sel.label}` : ''}${this.handles.size === 0 ? ', no IK for this recipe' : ''}`;
  }

  // ------------------------------------------------------------------ light orbit

  /** Light direction in the sprite camera's space (x right, y up, z toward the viewer), from the recipe parameters. */
  light(): { az: number; el: number } {
    return { az: Number(this.studio.params.light_az ?? -45), el: Number(this.studio.params.light_el ?? 55) };
  }

  private lightWorld(az: number, el: number): THREE.Vector3 {
    const a = (az * Math.PI) / 180;
    const e = (el * Math.PI) / 180;
    const l: V3 = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
    const b = cameraBasis(SPRITE_CAMERA, this.studio.focus.row);
    return new THREE.Vector3(b.right[0] * l[0] + b.up[0] * l[1] + b.toward[0] * l[2], b.right[1] * l[0] + b.up[1] * l[1] + b.toward[1] * l[2], b.right[2] * l[0] + b.up[2] * l[1] + b.toward[2] * l[2]);
  }

  private placeLight(): void {
    if (!this.renderer) return;
    const has = !!this.studio.spec('light_az') && !!this.studio.spec('light_el');
    this.lightHandle.visible = has;
    this.lightLine.visible = has;
    const { az, el } = this.light();
    const d = this.lightWorld(az, el);
    this.lightHandle.position.copy(CENTRE).addScaledVector(d, LIGHT_RADIUS);
    this.sun.position.copy(CENTRE).addScaledVector(d, 4);
    this.lightLine.geometry.setFromPoints([CENTRE, this.lightHandle.position]);
    this.invalidate();
  }

  private ray(e: PointerEvent): THREE.Ray {
    const r = this.renderer!.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1)), this.camera);
    return this.raycaster.ray;
  }

  private pointerDown(e: PointerEvent): void {
    if (!this.renderer || e.button !== 0) return;
    this.ray(e);
    const targets: THREE.Object3D[] = [...this.handles.values()];
    if (this.lightHandle.visible) targets.push(this.lightHandle);
    const hit = this.raycaster.intersectObjects(targets, false)[0]?.object;
    if (!hit) return;
    if (hit === this.lightHandle) {
      this.draggingLight = true;
      if (this.orbit) this.orbit.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } else this.select(String(hit.userData.chain));
  }

  private pointerMove(e: PointerEvent): void {
    if (!this.draggingLight) return;
    // the pointer ray meets the light's sphere twice: stay on the side the ball is on
    const ray = this.ray(e);
    const oc = ray.origin.clone().sub(CENTRE);
    const half = oc.dot(ray.direction);
    const disc = half * half - (oc.lengthSq() - LIGHT_RADIUS * LIGHT_RADIUS);
    if (disc < 0) return;
    const root = Math.sqrt(disc);
    const near = ray.at(-half - root, new THREE.Vector3());
    const far = ray.at(-half + root, new THREE.Vector3());
    const p = near.distanceToSquared(this.lightHandle.position) <= far.distanceToSquared(this.lightHandle.position) ? near : far;
    const d = p.sub(CENTRE).normalize();
    const b = cameraBasis(SPRITE_CAMERA, this.studio.focus.row);
    const lx = d.x * b.right[0] + d.y * b.right[1] + d.z * b.right[2];
    const ly = d.x * b.up[0] + d.y * b.up[1] + d.z * b.up[2];
    const lz = d.x * b.toward[0] + d.y * b.toward[1] + d.z * b.toward[2];
    this.setLight((Math.atan2(lx, lz) * 180) / Math.PI, (Math.asin(Math.max(-1, Math.min(1, ly))) * 180) / Math.PI);
  }

  private pointerUp(e: PointerEvent): void {
    if (!this.draggingLight) return;
    this.draggingLight = false;
    if (this.orbit) this.orbit.enabled = true;
    this.renderer?.domElement.releasePointerCapture(e.pointerId);
  }

  /** Set the light from angles in degrees: snapped to the parameter step and kept inside its range. */
  setLight(azDeg: number, elDeg: number): void {
    const az = this.studio.spec('light_az');
    const el = this.studio.spec('light_el');
    if (!az || !el) return;
    const snap = (v: number, s: { min?: number; max?: number; step?: number }): number => {
      const step = s.step ?? 1;
      return Math.min(s.max ?? 180, Math.max(s.min ?? -180, Math.round(v / step) * step));
    };
    this.studio.setParams({ light_az: snap(azDeg, az), light_el: snap(elDeg, el) });
  }

  // ------------------------------------------------------------------ limb IK

  select(id: string | null): void {
    this.selected = id;
    const handle = id ? this.handles.get(id) : undefined;
    if (handle) this.transform?.attach(handle);
    else this.transform?.detach();
    this.paintHud();
    this.invalidate();
  }

  /** Solve the selected limb for where its handle now is, and write the two angles as key-pose overrides. */
  private commitIk(): void {
    const p = this.studio.planned;
    const chain = IK_CHAINS.find((c) => c.id === this.selected);
    const handle = chain ? this.handles.get(chain.id) : undefined;
    const dense = p?.preview.dense;
    if (!p || !chain || !handle || !dense || !this.pose) return;
    const key = this.key();
    const tick = p.preview.key_ticks[key];
    const current: [number, number] = [dense.channels[chain.channels[0]][tick], dense.channels[chain.channels[1]][tick]];
    const solved = solveChain(this.pose, chain, tick, [handle.position.x, handle.position.y, handle.position.z], current);
    handle.position.set(...solved.tip);
    let list: PoseOverride[] = [];
    try {
      list = parsePoseOverrides(String(this.studio.params.ov ?? ''));
    } catch {
      list = [];
    }
    list = list.filter((o) => !(o.key === key && chain.channels.includes(o.channel)));
    list.push({ channel: chain.channels[0], key, value: solved.angles[0] }, { channel: chain.channels[1], key, value: solved.angles[1] });
    this.note.textContent = `${chain.label}, key ${key}: ${chain.channels[0]} ${solved.angles[0]} rad, ${chain.channels[1]} ${solved.angles[1]} rad${solved.reached ? '' : ' (target out of reach: limb stretched toward it)'}.`;
    this.studio.setParam('ov', formatPoseOverrides(list));
    this.invalidate();
  }

  /** Move a limb handle by a world-space offset and commit, exactly as a gizmo drag does. */
  ikMove(id: string, dx: number, dy: number, dz: number): boolean {
    const handle = this.handles.get(id);
    if (!handle) return false;
    this.select(id);
    handle.position.x += dx;
    handle.position.y += dy;
    handle.position.z += dz;
    this.commitIk();
    return true;
  }

  // ------------------------------------------------------------------ read-outs for the tests

  /** Position of a handle (`light` or a limb id) in CSS pixels relative to the viewport canvas. */
  screenOf(id: string): [number, number] | null {
    const obj = id === 'light' ? this.lightHandle : this.handles.get(id);
    if (!obj || !this.renderer) return null;
    this.camera.updateMatrixWorld();
    const v = obj.position.clone().project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return [((v.x + 1) / 2) * r.width, ((1 - v.y) / 2) * r.height];
  }

  state(): { webgl: boolean; reason: string; frames: number; triangles: number; key: number; handles: string[]; selected: string | null; light: { az: number; el: number }; camera: [number, number, number] } {
    return { webgl: this.webgl, reason: this.reason, frames: this.frames, triangles: this.triangles, key: this.key(), handles: [...this.handles.keys()], selected: this.selected, light: this.light(), camera: [this.camera.position.x, this.camera.position.y, this.camera.position.z] };
  }

  /** Fraction of viewport pixels that are not the background colour (0 when nothing was drawn). */
  coverage(): number {
    if (!this.renderer) return 0;
    this.renderer.render(this.scene, this.camera);
    const gl = this.renderer.getContext();
    const w = gl.drawingBufferWidth;
    const hgt = gl.drawingBufferHeight;
    const px = new Uint8Array(w * hgt * 4);
    gl.readPixels(0, 0, w, hgt, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let n = 0;
    // background is #181917
    for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - 0x18) + Math.abs(px[i + 1] - 0x19) + Math.abs(px[i + 2] - 0x17) > 24) n++;
    return n / (w * hgt);
  }
}
