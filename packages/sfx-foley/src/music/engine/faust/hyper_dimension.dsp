declare name "sakugra_hyper_dimension";
declare version "1.0.0";
declare author "Sakugra Studio";
declare license "LicenseRef-Sakugra-Studio-Original";
declare description "Quadrature Hyper Chorus + 4-tap Dimension stereo widener with mono-safe Side HPF (parity kernel for fx/hyperDimension.ts)";

import("stdfaust.lib");

hyperMix = hslider("hyperMix", 0.35, 0, 1, 0.01) : si.smoo;
rateHz = hslider("rateHz[unit:Hz]", 0.55, 0.05, 8.0, 0.01);
depthMs = hslider("depthMs[unit:ms]", 2.8, 0.1, 12.0, 0.05);
dimMix = hslider("dimMix", 0.25, 0, 1, 0.01) : si.smoo;
sizeMs = hslider("sizeMs[unit:ms]", 7.5, 1.5, 28.0, 0.1);
sideHpfHz = hslider("sideHpfHz[unit:Hz]", 160, 80, 600, 1);

maxDel = 4096;

hyperDim(l, r) = (l + sideHp, r - sideHp)
with {
  mid = 0.5 * (l + r);
  dSamp = depthMs * 0.001 * ma.SR;
  sSamp = sizeMs * 0.001 * ma.SR;

  c0 = de.fdelay(maxDel, 0.0060 * ma.SR + dSamp * (0.5 + 0.5 * os.osc(rateHz)), mid);
  c1 = de.fdelay(maxDel, 0.0095 * ma.SR + dSamp * (0.5 + 0.5 * os.oscp(rateHz * 1.13, ma.PI * 0.5)), mid);
  c2 = de.fdelay(maxDel, 0.0130 * ma.SR + dSamp * (0.5 + 0.5 * os.oscp(rateHz * 0.89, ma.PI)), mid);
  c3 = de.fdelay(maxDel, 0.0165 * ma.SR + dSamp * (0.5 + 0.5 * os.oscp(rateHz * 1.27, ma.PI * 1.5)), mid);

  d0 = de.fdelay(maxDel, sSamp * 0.67, mid);
  d1 = de.fdelay(maxDel, sSamp * 1.00, mid);
  d2 = de.fdelay(maxDel, sSamp * 1.41, mid);
  d3 = de.fdelay(maxDel, sSamp * 1.89, mid);

  sideRaw = hyperMix * 0.35 * ((c0 - c1) + (c2 - c3)) + dimMix * 0.28 * (d0 - d1 + d2 - d3);
  sideHp = sideRaw : fi.highpass(2, sideHpfHz);
};

process = hyperDim;
