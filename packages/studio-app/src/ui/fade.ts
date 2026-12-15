/**
 * A fading overlay drawn with `destination-out`: the layer is covered once (a flash, a black
 * cover, a captured still) and then erased a little every frame, so whatever is under the
 * overlay canvas shows through without being redrawn. The step size and the final outright
 * clear come from `fadeStep` (see adapters/portrait.ts for why the clear is needed).
 */
import { fadeStep } from '../adapters/portrait.ts';

export class FadeLayer {
  readonly canvas: HTMLCanvasElement;
  /** Theoretical opacity of the layer, 1 = just covered, 0 = gone. */
  level = 0;
  /** Fades finished since the page loaded. */
  finished = 0;
  private duration = 600;
  private last = 0;
  private raf = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  /** Cover the layer with a colour or an image at full opacity, then fade it out over `durationMs`. */
  show(cover: string | CanvasImageSource, durationMs: number): void {
    const ctx = this.canvas.getContext('2d')!;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (typeof cover === 'string') {
      ctx.fillStyle = cover;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    } else ctx.drawImage(cover, 0, 0, this.canvas.width, this.canvas.height);
    this.level = 1;
    this.duration = durationMs;
    this.last = performance.now();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number): void => {
    const step = fadeStep(this.level, Math.max(0, now - this.last), this.duration);
    this.last = now;
    const ctx = this.canvas.getContext('2d')!;
    if (step.clear) ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    else {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = `rgba(0,0,0,${step.erase})`;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.globalCompositeOperation = 'source-over';
    }
    this.level = step.level;
    if (this.level > 0) this.raf = requestAnimationFrame(this.frame);
    else this.finished++;
  };

  /** Largest alpha left on the layer, read back from the canvas (0 after a finished fade). */
  maxAlpha(): number {
    const d = this.canvas.getContext('2d')!.getImageData(0, 0, this.canvas.width, this.canvas.height).data;
    let m = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > m) m = d[i];
    return m;
  }
}
