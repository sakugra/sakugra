import { clamp01, type FilmStageLane, type SignalDriverSpec } from '@sakugra/contracts';

export interface SignalLayerChannels {
  /** Screen-space coverage and premultiplied luma in bytes. */
  readonly alpha: Uint8Array;
  readonly luma: Uint8Array;
  /** View-space distance, with nonfinite values for uncovered pixels. */
  readonly depth: ArrayLike<number>;
}

export interface SignalAudioEnvelope {
  readonly frameRms?: ArrayLike<number>;
  readonly frameTransient?: ArrayLike<number>;
}

export type SignalAudioEnvelopes = Readonly<Record<string, SignalAudioEnvelope>>;
export type SignalValue = number | Float64Array;

export interface SignalDriverInputs {
  readonly frame: number;
  readonly layerChannels?: Readonly<Record<string, SignalLayerChannels>>;
  readonly audioEnvelopes?: SignalAudioEnvelopes;
  /** Normalize depth from near (0) to far (1). Defaults to the unit interval. */
  readonly depthRange?: readonly [near: number, far: number];
}

export interface EvaluatedSignalDriver {
  readonly driver: SignalDriverSpec;
  /** Scalar for audio and row-major samples for projected layers. */
  readonly value: SignalValue;
}

/** Missing or nonfinite samples are silent. Audio envelopes use the absolute 60 fps film clock. */
export function sampleSignalAudio(
  envelopes: SignalAudioEnvelopes | undefined, source: string, channel: 'audio_rms' | 'audio_transient', frame: number,
): number {
  const envelope = envelopes && Object.hasOwn(envelopes, source) ? envelopes[source] : undefined;
  const samples = channel === 'audio_rms' ? envelope?.frameRms : envelope?.frameTransient;
  const value = samples?.[frame];
  return value !== undefined && Number.isFinite(value) ? clamp01(value) : 0;
}

/**
 * Read a snapshot of the uncoupled, projected stage. Drivers run in lane order and never read each other's output.
 * Threshold and polarity shape the normalized input before gain and bias. Displacement centers the shaped input
 * at 0.5 and uses gain and bias in pixels. A knockout defaults to inverted polarity.
 * Unknown target params remain available for consumers of the evaluated signals.
 */
export function evaluateSignalDrivers(
  drivers: FilmStageLane['signalDrivers'], inputs: SignalDriverInputs,
): readonly EvaluatedSignalDriver[] {
  if (!Number.isSafeInteger(inputs.frame) || inputs.frame < 0) throw new RangeError('Signal frame must be a nonnegative integer');
  const [near, far] = inputs.depthRange ?? [0, 1];
  if (!Number.isFinite(near) || !Number.isFinite(far) || far <= near) throw new RangeError('Signal depth range must be finite and increasing');

  const result: EvaluatedSignalDriver[] = [];
  for (const driver of drivers ?? []) {
    const { channel, gain, bias = 0, threshold, sourceLayerId, targetParam } = driver;
    const invert = driver.invert ?? targetParam === 'knockout_mask';
    const displacement = targetParam === 'displace' || targetParam === 'maxOffsetPx';
    const shape = (sample: number) => {
      const keyed = threshold === undefined ? sample : Number(sample >= threshold);
      const value = invert ? 1 - keyed : keyed;
      return gain * (displacement ? 2 * value - 1 : value) + bias;
    };
    if (channel === 'audio_rms' || channel === 'audio_transient') {
      result.push({ driver, value: shape(sampleSignalAudio(inputs.audioEnvelopes, sourceLayerId, channel, inputs.frame)) });
      continue;
    }

    const layers = inputs.layerChannels;
    const source = layers && Object.hasOwn(layers, sourceLayerId) ? layers[sourceLayerId] : undefined;
    if (!source) {
      // An inactive layer has zero coverage. Its inverse matte can still pass the entire target.
      result.push({ driver, value: displacement ? 0 : shape(0) });
      continue;
    }
    const plane = source[channel];
    if (plane.length !== source.alpha.length) throw new RangeError(`Signal source ${sourceLayerId} has mismatched channel sizes`);
    const value = Float64Array.from(plane, (sample, pixel) => {
      const normalized = channel === 'depth'
        ? Number.isFinite(sample) ? clamp01((sample - near) / (far - near)) : 0
        : sample / 255;
      const coverage = displacement ? source.alpha[pixel] / 255 : 1;
      return shape(normalized) * coverage;
    });
    result.push({ driver, value });
  }
  return result;
}
