declare name "sakugra_ott3band";
declare version "1.1.0";
declare author "Sakugra Studio";
declare license "LicenseRef-Sakugra-Studio-Original";
declare description "3-band LR4 upward/downward OTT with all-pass-aligned dry path and -55 dB upward gate (parity kernel for fx/ott.ts); build with -double";

import("stdfaust.lib");

depth = hslider("depth", 1.0, 0, 1, 0.01) : si.smoo;
lowMidHz = hslider("lowMidHz[unit:Hz]", 88, 40, 800, 1);
midHighHz = hslider("midHighHz[unit:Hz]", 2500, 1000, 12000, 1);
maxUpBoost = hslider("maxUpBoostDb[unit:dB]", 12, 0, 24, 0.1);
floorDb = hslider("floorDb[unit:dB]", -55, -96, -24, 0.5);
timeScale = hslider("timeScale", 1.0, 0.25, 4, 0.01);
outGain = hslider("outGainDb[unit:dB]", 0, -24, 24, 0.1) : ba.db2linear;

loDT = hslider("h:low/downThreshDb[unit:dB]", -18, -60, 0, 0.1);
loDR = hslider("h:low/downRatio", 4, 1, 20, 0.1);
loUT = hslider("h:low/upThreshDb[unit:dB]", -34, -72, 0, 0.1);
loUR = hslider("h:low/upRatio", 3, 1, 16, 0.1);
loMk = hslider("h:low/gainDb[unit:dB]", 0, -24, 24, 0.1);
miDT = hslider("h:mid/downThreshDb[unit:dB]", -18, -60, 0, 0.1);
miDR = hslider("h:mid/downRatio", 4, 1, 20, 0.1);
miUT = hslider("h:mid/upThreshDb[unit:dB]", -34, -72, 0, 0.1);
miUR = hslider("h:mid/upRatio", 3, 1, 16, 0.1);
miMk = hslider("h:mid/gainDb[unit:dB]", 0, -24, 24, 0.1);
hiDT = hslider("h:high/downThreshDb[unit:dB]", -18, -60, 0, 0.1);
hiDR = hslider("h:high/downRatio", 4, 1, 20, 0.1);
hiUT = hslider("h:high/upThreshDb[unit:dB]", -34, -72, 0, 0.1);
hiUR = hslider("h:high/upRatio", 3, 1, 16, 0.1);
hiMk = hslider("h:high/gainDb[unit:dB]", 0, -24, 24, 0.1);

// Band gain for one stereo-linked detector; makeup + upward lift fade out over 12 dB above floorDb.
bandGain(atkSec, relSec, dThr, dRat, uThr, uRat, mkDb, det) = ba.db2linear(gDb)
with {
  env = an.amp_follower_ar(atkSec * timeScale, relSec * timeScale, det);
  lvl = ba.linear2db(max(env, 1e-9));
  gate = min(max((lvl - floorDb) / 12.0, 0.0), 1.0);
  down = -(lvl - dThr) * (1.0 - 1.0 / max(1.0, dRat)) + mkDb * gate;
  up = (min(maxUpBoost, (uThr - lvl) * (1.0 - 1.0 / max(1.0, uRat))) + mkDb) * gate;
  gDb = select2(lvl > dThr, select2(lvl < uThr, mkDb * gate, up), down);
};

split3 = fi.crossover3LR4(lowMidHz, midHighHz);

ottStereo(l, r) = (outL, outR)
with {
  loL = l : split3 : (_, !, !);
  miL = l : split3 : (!, _, !);
  hiL = l : split3 : (!, !, _);
  loR = r : split3 : (_, !, !);
  miR = r : split3 : (!, _, !);
  hiR = r : split3 : (!, !, _);

  gLo = bandGain(0.014, 0.120, loDT, loDR, loUT, loUR, loMk, max(abs(loL), abs(loR)));
  gMi = bandGain(0.008, 0.080, miDT, miDR, miUT, miUR, miMk, max(abs(miL), abs(miR)));
  gHi = bandGain(0.004, 0.055, hiDT, hiDR, hiUT, hiUR, hiMk, max(abs(hiL), abs(hiR)));

  // Blend against the all-pass band sum (not the raw input) so partial depth is comb-free.
  kLo = (1.0 - depth) + depth * gLo * outGain;
  kMi = (1.0 - depth) + depth * gMi * outGain;
  kHi = (1.0 - depth) + depth * gHi * outGain;
  outL = loL * kLo + miL * kMi + hiL * kHi;
  outR = loR * kLo + miR * kMi + hiR * kHi;
};

process = ottStereo;
