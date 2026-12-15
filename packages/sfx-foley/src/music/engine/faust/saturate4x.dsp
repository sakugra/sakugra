declare name "sakugra_saturate4x";
declare version "1.0.0";
declare author "Sakugra Studio";
declare license "LicenseRef-Sakugra-Studio-Original";
declare description "Six-mode distortion core with 2nd-order ADAA sigmoid and matched parallel dry (parity kernel for fx/saturate.ts); build with -double";

// Runs at the OVERSAMPLED rate: the host wraps it in the 4x/8x Kaiser polyphase interpolator /
// decimator from dsp/oversample.ts (48 taps per phase, beta 7.857, 21.5 kHz cutoff), exactly as
// fx/saturate.ts does, so dry and wet share one linear-phase filter pair.

import("stdfaust.lib");

mode = nentry("mode", 0, 0, 5, 1); // 0=soft_adaa2 1=hard_clip 2=asym_diode 3=wavefold 4=sine_fold 5=rectify
drive = hslider("driveDb[unit:dB]", 12, -24, 48, 0.1) : ba.db2linear;
mix = hslider("mix", 1, 0, 1, 0.01);
outGain = hslider("outGainDb[unit:dB]", 0, -48, 24, 0.1) : ba.db2linear;
dampHz = hslider("dampHz[unit:Hz]", 0, 0, 40000, 1);

eps = 1e-4;
safe(v) = select2(abs(v) > eps, 1.0, v);

sig(z) = z / sqrt(1.0 + z * z);
F1(z) = sqrt(1.0 + z * z);
F2(z) = 0.5 * (z * sqrt(1.0 + z * z) + select2(z < 0, ash, 0.0 - ash))
with { ash = log(abs(z) + sqrt(1.0 + z * z)); };

D1(a, b) = select2(abs(a - b) > eps, F1(0.5 * (a + b)), (F2(a) - F2(b)) / safe(a - b));

// 2nd-order antiderivative anti-aliasing (one sample of delay).
adaa2(z) = select2(abs(dz) > eps, fallback, 2.0 * (d0 - d0') / safe(dz))
with {
  z1 = z';
  z2 = z'';
  d0 = D1(z, z1);
  dz = z - z2;
  xbar = 0.5 * (z + z2);
  delta = xbar - z1;
  fallback = select2(abs(delta) > eps, sig(0.5 * (xbar + z1)),
             (2.0 / safe(delta)) * (F1(xbar) + (F2(z1) - F2(xbar)) / safe(delta)));
};

hard(z) = min(1.0, max(-1.0, z));
diode(z) = select2(z >= 0, -0.5 * (1.0 - exp(2.0 * z)), 1.0 - exp(0.0 - z));
fold(z) = 4.0 * abs(t - floor(t + 0.5)) - 1.0 with { t = (z + 1.0) * 0.25; };
sfold(z) = sin(ma.PI * 0.5 * z);
rect(z) = abs(sig(z));

shape(z) = ba.selectn(6, mode, adaa2(z), hard(z), diode(z), fold(z), sfold(z), rect(z));
damp(w) = select2(dampHz > 0, w, w : fi.lowpass(2, max(dampHz, 20.0)));
dcb(y) = select2((mode == 2) | (mode == 5), y, y : fi.dcblockerat(5.0));

sat(x) = dcb(((dry * (1.0 - mix)) + (damp(shape(x * drive)) * mix)) * outGain)
with { dry = select2(mode == 0, x, x'); };

process = par(i, 2, sat);
