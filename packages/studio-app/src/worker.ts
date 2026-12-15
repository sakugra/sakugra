/**
 * Render Kernel Worker (module worker). A thin shell around `Kernel`: it only moves messages.
 *
 *  - A message without a `type` is the Stage 1 bake request (`window.cfRunRecipe`, gate 2):
 *    run the recipe to completion and reply with its hashes. Shape and behaviour are frozen.
 *  - A message with a `type` is a Phase 1 kernel request: live jobs that stream true-pixel
 *    cells, cancel, the Texel Inspector, plates, preset previews.
 *
 * Every pixel and hash comes from the same modules the Node CLI runs.
 */
import { Kernel } from './kernel/kernel.ts';
import { type BakeReply, type BakeRequest, type KernelEvent, type KernelRequest } from './kernel/protocol.ts';

export type { BakeReply, BakeRequest } from './kernel/protocol.ts';

const scope = globalThis as unknown as {
  onmessage: ((e: { data: BakeRequest | KernelRequest }) => void) | null;
  postMessage: (m: BakeReply | KernelEvent, transfer?: ArrayBufferLike[]) => void;
  constructor: { name: string };
};

// A MessageChannel round trip is a macrotask: a `cancel` already queued for this worker is
// delivered before the job continues, without the 4 ms clamp of nested timers.
const channel = new MessageChannel();
const waiting: (() => void)[] = [];
channel.port1.onmessage = () => waiting.shift()?.();
const yieldNow = (): Promise<void> =>
  new Promise((done) => {
    waiting.push(done);
    channel.port2.postMessage(0);
  });

const kernel = new Kernel({
  post: (event, transfer) => scope.postMessage(event, transfer ?? []),
  yieldNow,
  now: () => Date.now(),
  scope: scope.constructor.name,
});

scope.onmessage = (e) => {
  const data = e.data;
  if (typeof (data as { type?: unknown }).type !== 'string') {
    scope.postMessage(kernel.bake(data as BakeRequest));
    return;
  }
  void kernel.handle(data as KernelRequest);
};
