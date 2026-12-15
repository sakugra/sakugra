/**
 * 5-cut style/camera anti-repeat memory for the Co-Director (pure TypeScript, no `node:*` imports).
 *
 * `planCreativeIdea(idea, { history })` records every `{ cartridgeId, cameraMode }` it picks here and,
 * for prompts that do not pin a style or camera, rotates to the next deterministic candidate instead of
 * repeating any of the last 5 cuts.
 */
export interface StyleCameraCut {
  readonly cartridgeId: string;
  readonly cameraMode: string;
}

export const ANTI_REPEAT_CAPACITY = 5;

export class AntiRepeatHistory {
  private readonly ring: StyleCameraCut[] = [];
  readonly capacity: number;

  constructor(capacity: number = ANTI_REPEAT_CAPACITY) {
    this.capacity = capacity;
  }

  push(cut: StyleCameraCut): void {
    this.ring.push({ cartridgeId: cut.cartridgeId, cameraMode: cut.cameraMode });
    if (this.ring.length > this.capacity) this.ring.shift();
  }

  has(cut: StyleCameraCut): boolean {
    return this.ring.some((c) => c.cartridgeId === cut.cartridgeId && c.cameraMode === cut.cameraMode);
  }

  /** Oldest first. */
  recent(): readonly StyleCameraCut[] {
    return this.ring.slice();
  }

  clear(): void {
    this.ring.length = 0;
  }
}

/** Shared process-wide history used by `planCreativeIdea(idea, { history: true })`. */
export const DEFAULT_ANTI_REPEAT_HISTORY = new AntiRepeatHistory();
