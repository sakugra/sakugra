declare name "sakugra_ladder_zdf";
declare version "1.1.0";
declare author "Sakugra Studio";
declare license "LicenseRef-Sakugra-Studio-Original";
declare description "Zero-Delay Feedback 4-pole nonlinear transistor ladder filter (parity kernel for dsp/ladderZdf.ts); build with -double";

import("stdfaust.lib");

cutoff = hslider("cutoff[unit:Hz]", 1200, 18, 21600, 0.1) : si.smoo;
res = hslider("resonance", 0.35, 0, 1, 0.001) : si.smoo;
drive = hslider("drive", 0.0, 0, 4, 0.01) : si.smoo;
mode = nentry("mode", 0, 0, 3, 1); // 0=lp24, 1=lp12, 2=bp12, 3=hp24

// One input (x), one output; the four TPT integrator states recirculate through `~`.
ladderZdf(fc, r, drv, m) = (step ~ si.bus(4)) : (!, !, !, !, _)
with {
  g = tan(ma.PI * min(max(fc, 18.0), ma.SR * 0.45) / ma.SR);
  G = g / (1.0 + g);
  G2 = G * G;
  G3 = G2 * G;
  G4 = G2 * G2;
  k = min(max(r, 0.0), 1.0) * 3.92;
  comp = 1.0 + 0.5 * k;

  step(s1, s2, s3, s4, x) = (s1n, s2n, s3n, s4n, out)
  with {
    S = G3 * s1 + G2 * s2 + G * s3 + s4;
    u = (x * comp - k * S) / (1.0 + k * G4);
    uSat = select2(drv > 1e-6, u, ma.tanh(u * (1.0 + drv * 2.0)) / (1.0 + drv * 0.65));

    v1 = (uSat - s1) * G; y1 = v1 + s1; s1n = min(max(y1 + v1, -8.0), 8.0);
    v2 = (y1 - s2) * G;   y2 = v2 + s2; s2n = min(max(y2 + v2, -8.0), 8.0);
    v3 = (y2 - s3) * G;   y3 = v3 + s3; s3n = min(max(y3 + v3, -8.0), 8.0);
    v4 = (y3 - s4) * G;   y4 = v4 + s4; s4n = min(max(y4 + v4, -8.0), 8.0);

    hp24 = uSat - 4.0 * y1 + 6.0 * y2 - 4.0 * y3 + y4;
    out = select2(m == 0,
            select2(m == 1,
              select2(m == 2, hp24, 2.0 * (y1 - y2)),
            y2),
          y4);
  };
};

process = ladderZdf(cutoff, res, drive, mode);
