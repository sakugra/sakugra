declare name "sakugra_wavefolder_adaa";
declare version "1.0.0";
declare author "Sakugra Studio";
declare license "LicenseRef-Sakugra-Studio-Original";
declare description "First-order ADAA West-Coast sine wavefolder (parity kernel for dsp/wavefolder.ts)";

import("stdfaust.lib");

folds = hslider("folds", 1.5, 0, 8, 0.01) : si.smoo;
bias = hslider("bias", 0.0, -1, 1, 0.001) : si.smoo;
mix = hslider("mix", 1.0, 0, 1, 0.01) : si.smoo;

wavefoldAdaa(f, b, x) = y
with {
  k = 1.0 + min(max(f, 0.0), 8.0) * (ma.PI * 0.5);
  sb = sin(k * b);
  F(v) = -cos(k * (v + b)) / k - v * sb;
  fn(v) = sin(k * (v + b)) - sb;
  xp = x';
  dx = x - xp;
  fCur = F(x);
  fPrev = fCur';
  mid = 0.5 * (x + xp);
  raw = select2(abs(dx) <= 1e-5, (fCur - fPrev) / select2(abs(dx) <= 1e-5, dx, 1.0), fn(mid));
  y = select2(f <= 1e-6, raw, x);
};

process = par(i, 2, _ <: (*(1.0 - mix), wavefoldAdaa(folds, bias) * mix) :> _);
