/* Sakugra Flagship Live-Drawn Scroll Engine (Zero-AI, Zero External Requests, Pure Deterministic Math) */
(() => {
  'use strict';

  const bootAct2Rig = globalThis.SAKUGRA_ACT2_RIG, bootAct2Draw = globalThis.sakugraDrawAct2Rig;
  let act2Env = 'dry_rag', act2Detail = 50, act2TX = -0.35, act2TY = -0.32;

  const CARTRIDGES = [
    { index: 1, id: 'cybersigil_chrome', title: 'Cybersigil Chrome', code: 'A01', tier: 'pro_studio', kernel: 'chrome_reflection', ramp: ['06070b', '1a2030', '4f5d78', '9fb2d4', 'eef6ff'], accent: 'ff3b2f', bg: '06070b', cell: 1 },
    { index: 2, id: 'solarized_y2k_ui', title: 'Solarized Y2K Media UI', code: 'A02', tier: 'pro_studio', kernel: 'y2k_lcd_scan', ramp: ['07182b', '0f3c6e', '1d82b8', '7be858', 'f8ff9c'], accent: '7be858', bg: '07182b', cell: 2 },
    { index: 3, id: 'haunted_phosphor', title: 'Haunted Phosphor Photobash', code: 'A03', tier: 'pro_studio', kernel: 'phosphor_grain', ramp: ['050b07', '0e2618', '1f5936', '5cd685', 'dcffe6'], accent: '5cd685', bg: '050b07', cell: 2 },
    { index: 4, id: 'vermilion_punk_zine', title: 'Vermilion Punk Zine', code: 'A04', tier: 'pro_studio', kernel: 'punk_halftone', ramp: ['0a0a0e', '2b1414', 'b8251e', 'ff3b2f', 'f4efe6'], accent: 'ff3b2f', bg: 'f4efe6', cell: 5 },
    { index: 5, id: 'angelcore_silver_foil', title: 'Angelcore Silver Foil', code: 'A05', tier: 'pro_studio', kernel: 'silver_starburst', ramp: ['0d101a', '293147', '6e7b9c', 'c9d4ec', 'ffffff'], accent: 'e6f1ff', bg: '0d101a', cell: 1 },
    { index: 6, id: 'dore_engraving', title: 'Gustave Dore Contour Engraving', code: 'B06', tier: 'free_core', kernel: 'dore_flow_hatch', ramp: ['0e0c0a', '2b241f', '6e6052', 'bfb09c', 'f4efe6'], accent: 'ff3b2f', bg: '12100e', cell: 4 },
    { index: 7, id: 'maritime_1bit_stipple', title: '1-Bit Maritime Stipple', code: 'B07', tier: 'free_core', kernel: 'maritime_cluster_1bit', ramp: ['12100e', 'ebe2d0'], accent: 'ebe2d0', bg: '12100e', cell: 4 },
    { index: 8, id: 'carved_linocut', title: 'Carved Linocut Woodblock', code: 'B08', tier: 'pro_studio', kernel: 'linocut_chisel', ramp: ['111014', '362722', '9c3a2b', 'e8d8c3'], accent: 'ff3b2f', bg: '111014', cell: 5 },
    { index: 9, id: 'chiaroscuro_statue', title: 'Chiaroscuro Raking-Light Statue', code: 'B09', tier: 'pro_studio', kernel: 'chiaroscuro_bayer', ramp: ['09090c', '1d1c21', '423f47', '7d7782', 'beb6bf', 'f2ece4'], accent: 'f2bd3f', bg: '09090c', cell: 4 },
    { index: 10, id: 'risograph_2ink', title: 'Risograph 2-Ink Overprint', code: 'B10', tier: 'pro_studio', kernel: 'risograph_2drum', ramp: ['13294b', '1b365d', 'ff4838', 'f6f1e7'], accent: 'ff4838', bg: 'f6f1e7', cell: 4 },
    { index: 11, id: 'sobel_ascii', title: 'Edge-Directed Sobel ASCII', code: 'C11', tier: 'free_core', kernel: 'sobel_ascii_glyph', ramp: ['07080c', '102636', '1f6f8b', '38f2ff', 'eaffff'], accent: '38f2ff', bg: '07080c', cell: 6 },
    { index: 12, id: 'quadtree_reticles', title: 'Quadtree Target Reticles', code: 'C12', tier: 'pro_studio', kernel: 'quadtree_reticle', ramp: ['07080c', '182030', '38f2ff', 'ff3b2f', 'f4efe6'], accent: 'ff3b2f', bg: '07080c', cell: 12 },
    { index: 13, id: 'causal_datamosh', title: 'Causal Datamosh & Slice-Tear', code: 'C13', tier: 'pro_studio', kernel: 'causal_datamosh', ramp: ['08090f', '241438', 'ff3b2f', '38f2ff', 'f4efe6'], accent: 'ff3b2f', bg: '08090f', cell: 10 },
    { index: 14, id: 'crt_shadow_mask', title: 'CRT Phosphor Shadow-Mask', code: 'C14', tier: 'pro_studio', kernel: 'crt_aperture_grille', ramp: ['06070a', '1b2436', '3884ff', 'ff5238', 'f5f7ff'], accent: 'ff5238', bg: '06070a', cell: 3 },
    { index: 15, id: 'technical_xray_4pass', title: '4-Pass Technical X-Ray', code: 'C15', tier: 'pro_studio', kernel: 'xray_4pass', ramp: ['060912', '12284c', '38f2ff', '8a64ff', 'ff5c8a'], accent: '38f2ff', bg: '060912', cell: 4 },
    { index: 16, id: 'raymarched_pbr_noir', title: 'Raymarched PBR Noir & Volumetrics', code: 'D16', tier: 'pro_studio', kernel: 'cauchy_pbr_noir', ramp: ['07080c', '151b28', '3a4968', '9fb6dc', 'f4f8ff'], accent: '38f2ff', bg: '07080c', cell: 1 },
    { index: 17, id: 'affine_vertex_wobble', title: '32-Bit Affine Vertex Wobble', code: 'D17', tier: 'pro_studio', kernel: 'affine_rgb555_dither', ramp: ['0b0c14', '262b44', '5a6988', 'c28d4c', 'ebe4d8'], accent: 'f2bd3f', bg: '0b0c14', cell: 3 },
    { index: 18, id: 'comic_halftone_12fps', title: 'Comic Halftone Stepped-12fps', code: 'D18', tier: 'pro_studio', kernel: 'comic_benday_dot', ramp: ['0a0b10', '1d2b53', 'ff3b2f', 'ffec27', 'f4efe6'], accent: 'ff3b2f', bg: '0a0b10', cell: 6 },
    { index: 19, id: 'raw_sakuga_impact', title: 'Raw Sakuga Impact Strobe', code: 'D19', tier: 'pro_studio', kernel: 'sakuga_impact_strobe', ramp: ['050507', 'ff3b2f', 'ffffff'], accent: 'ff3b2f', bg: '050507', cell: 1 },
    { index: 20, id: 'cad_cutaway', title: 'Architectural CAD Cutaway', code: 'D20', tier: 'pro_studio', kernel: 'cad_blueprint_iso', ramp: ['070c18', '0f2342', '1e4d8c', '38f2ff', 'f4efe6'], accent: '38f2ff', bg: '070c18', cell: 8 },
    { index: 21, id: 'webcore_mixed_collage', title: 'Webcore Mixed-Res Collage', code: 'E21', tier: 'pro_studio', kernel: 'webcore_cutout_collage', ramp: ['0b1026', '2458d3', '4cb848', 'f2e85c', 'ffffff'], accent: 'ff2a3c', bg: '2458d3', cell: 2 },
    { index: 22, id: 'liminal_digicam_monolith', title: 'Liminal Digicam & JPEG Monolith', code: 'E22', tier: 'pro_studio', kernel: 'liminal_jpeg_monolith', ramp: ['000000', '1c2820', '4c7838', '8ab8d0', 'eaf2f8'], accent: 'ffffff', bg: '8ab8d0', cell: 8 },
    { index: 23, id: 'sfumato_violet_portal', title: 'Dark-Romantic Sfumato & Violet Portal', code: 'E23', tier: 'pro_studio', kernel: 'sfumato_mist_portal', ramp: ['090712', '1b1433', '3d2c7a', '7a68e8', 'e6e0ff'], accent: '9d7bff', bg: '0d091c', cell: 1 },
    { index: 24, id: 'chalk_stipple_biolum', title: 'Dry-Chalk Bioluminescent Stipple', code: 'E24', tier: 'pro_studio', kernel: 'chalk_tooth_biolum', ramp: ['16182e', '3c44b8', '5268f2', '9ff5e8', 'ffffff'], accent: '9ff5e8', bg: '16182e', cell: 1 },
    { index: 25, id: 'pointcloud_depth_relight', title: 'Point-Cloud & 2.5D Torch Relight', code: 'E25', tier: 'pro_studio', kernel: 'hologram_pointcloud', ramp: ['05070e', '14223d', '2e6bd9', '6ef2ff', 'fff6dc'], accent: 'ffb84d', bg: '05070e', cell: 4 },
    // Pack F (Optical & Poster): no bespoke web kernel yet, so they shade through the default ramp branch
    { index: 26, id: 'acidwave_liquid_chrome', title: 'Acidwave Liquid Mercury & Rave Grid', code: 'F26', tier: 'pro_studio', kernel: 'acidwave_mercury_grid', ramp: ['05050a', '262b3a', '7f88a0', 'd4dbea', 'ffffff'], accent: 'b8ff2c', bg: '05050a', cell: 1 },
    { index: 27, id: 'kdesign_kinetic_bento', title: 'Seoul Kinetic Modular Poster', code: 'F27', tier: 'pro_studio', kernel: 'kdesign_bento_block', ramp: ['111114', '3b2fb8', 'ff6a13', 'c8f03c', 'f6efe2'], accent: '7a2cff', bg: 'f6efe2', cell: 4 },
    { index: 28, id: 'dreamscape_sunlit_portal', title: 'Sunlit Dreamscape Portal & Cast Shadow', code: 'F28', tier: 'pro_studio', kernel: 'dreamscape_arch_umbra', ramp: ['2a1a22', '7a3b2e', 'c7704a', 'e8b27a', 'fbeed6'], accent: '3f8fd2', bg: 'e8b27a', cell: 1 },
    { index: 29, id: 'hyperbloom_fluted_halation', title: 'Hyperbloom Long-Exposure & Fluted Glass', code: 'F29', tier: 'pro_studio', kernel: 'hyperbloom_prism_rib', ramp: ['0b1410', '1f4a3a', '4fa37a', 'c9f2a8', 'fff8e6'], accent: 'ffb070', bg: '0b1410', cell: 1 },
    { index: 30, id: 'neoswiss_architectural_grid', title: 'Neo-Swiss Architectural Grid & Swell-Line', code: 'F30', tier: 'pro_studio', kernel: 'neoswiss_swell_rule', ramp: ['141210', '3a342c', '8a8072', 'cfc6b6', 'f4efe6'], accent: 'ff3b2f', bg: 'f4efe6', cell: 8 },
    { index: 31, id: 'vector_surrealism_totem', title: 'Crisp-Stroke Vector-Surrealism & Escher Maze', code: 'F31', tier: 'pro_studio', kernel: 'surreal_outline_flat', ramp: ['08080c', '0e2fa0', '11a86a', 'f2bd3f', 'fffdf6'], accent: 'ff3b2f', bg: 'fffdf6', cell: 2 },
    { index: 32, id: 'spark_contour_mythic', title: 'Spark-Traced Mythic Contour & Radial Shimmer', code: 'F32', tier: 'pro_studio', kernel: 'spark_ridge_shimmer', ramp: ['1a1c24', '4a4e5c', '9a9caa', 'dcdde4', 'fbfbf8'], accent: 'f2bd3f', bg: '1a1c24', cell: 1 },
    { index: 33, id: 'art_deco_gilded_sunburst', title: 'Art Deco Sunburst & Gilded Brass Relief', code: 'F33', tier: 'pro_studio', kernel: 'art_deco_sunburst_gilt', ramp: ['06060a', '1c1016', '7a2320', 'deb352', 'fff3cf'], accent: 'f0be49', bg: '06060a', cell: 1 },
  ];
  // Pre-rename ids still accepted by selectCartridge() (mirrors LEGACY_STYLE_CARTRIDGE_ID_ALIASES in @sakugra/contracts)
  const LEGACY_CARTRIDGE_IDS = { obra_dinn_stipple: 'maritime_1bit_stipple', ps1_affine_wobble: 'affine_vertex_wobble' };
  const MEDIUM_LABELS = { cinema: '60fps Cinema', print: 'Print & Editorial', optic: 'Composable Optic' };
  const CODE_MEDIUM = {
    A01: 'cinema', B06: 'cinema', B09: 'cinema', D16: 'cinema', E23: 'cinema', E25: 'cinema', F28: 'cinema', F31: 'cinema',
    A02: 'print', A04: 'print', B07: 'print', B08: 'print', B10: 'print', C11: 'print', D18: 'print', D20: 'print', E24: 'print', F26: 'print', F27: 'print', F30: 'print', F33: 'print',
    A03: 'optic', A05: 'optic', C12: 'optic', C13: 'optic', C14: 'optic', C15: 'optic', D17: 'optic', D19: 'optic', E21: 'optic', E22: 'optic', F29: 'optic', F32: 'optic',
  };

  // Per-style performer body-movement tips (Styles Bible appendix cheat-sheet + E21-E25 entries)
  const TIP_METAL = 'Slow, heavy 1.5–2.5s axial rolls of wrist, shoulder or head (20–35°), then a dead-still 1.5s apex hold so the bands swim over the form.';
  const TIP_PRINT = 'Snappy on-twos: a 15cm anticipation crouch, then a hard 0.5s freeze. Keep air gaps between elbows and torso; act in 3/4 or profile.';
  const TIP_HUD = 'Robotic point-to-point isolations with crisp 0.5s stops. Splay all five fingers and pass your near hand across your face.';
  const TIP_IMPACT = 'Dead stillness, then a whip strike under 200ms across 60%+ of the frame, then a 1.0s statue lock under a bright 45° key light.';
  const TIP_UNCANNY = 'Uncanny stillness with sudden micro-jerks: lock your chin and dart only your eyes left, right, then straight into the lens.';
  const MOCAP_TIPS = {
    A01: TIP_METAL, A02: TIP_HUD, A03: TIP_UNCANNY, A04: TIP_PRINT, A05: TIP_METAL,
    B06: TIP_METAL, B07: TIP_PRINT, B08: TIP_PRINT, B09: TIP_METAL, B10: TIP_PRINT,
    C11: TIP_HUD, C12: TIP_HUD, C13: TIP_IMPACT, C14: TIP_UNCANNY, C15: TIP_METAL,
    D16: TIP_METAL, D17: TIP_UNCANNY, D18: TIP_PRINT, D19: TIP_IMPACT, D20: TIP_HUD,
    E21: 'Two passes: chin locked at 40cm while your eyes dart on piano stabs, then a 45cm hand pass moving the cursor in straight lines with frantic index double-taps.',
    E22: 'Turn your back to the camera at 2.5–3m and take three dreamlike 1.2s steps away, arms hanging loose, zero flourishes.',
    E23: 'Stand 3/4 back to camera, feet planted, shoulders heavy; take a full 2.5s to lift your chin 20° toward an impossible spire.',
    E24: 'Rest both hands stacked at navel height on an invisible sword pommel, breathe for 2s, then sweep one hand up in a slow S-curve (0.4 m/s).',
    E25: 'Sit 45–75cm from the lens and sway head and shoulders 15cm left and right (translate, never twist) while one index finger glides like a candle across the painting.',
    F26: TIP_METAL, F27: TIP_PRINT, F28: TIP_METAL, F29: TIP_METAL, F30: TIP_HUD, F31: TIP_PRINT, F32: TIP_METAL, F33: TIP_METAL,
  };

  const ACT_META = [
    { chip: 'Act I', title: 'Construction & burin' },
    { chip: 'Act II', title: 'Rig, cloth & hand mocap' },
    { chip: 'Act III', title: 'Four passes to one print' },
    { chip: 'Act IV', title: '33 cartridges & torch relight' },
    { chip: 'Act V', title: 'Web, sprites & 60fps film' },
  ];

  // The three contract drums (the canvas is artwork, so it prints in the plate inks, not the UI chrome inks) on flat plate paper
  const INK = '#12100E', VERM = '#FF3F2E', COB = '#1D3B72', PLATE = '#FBF8F1';

  // Swallow-crane in flight: neck, body, trailing legs, wing arm, then 6 calligraphy feathers (one riso-vermilion) + red crown.
  // Vermilion strokes are G-buffer part 2 (accent); burin strokes are part 1.
  const CRANE_STROKES = [
    { p: [0.70, -0.36, 0.54, -0.28, 0.42, -0.06, 0.12, 0.08], w0: 0.015, w1: 0.11, color: INK },
    { p: [0.12, 0.08, -0.12, 0.20, -0.36, 0.26, -0.62, 0.34], w0: 0.11, w1: 0.015, color: INK },
    { p: [-0.30, 0.24, -0.50, 0.40, -0.70, 0.46, -0.88, 0.50], w0: 0.03, w1: 0.01, color: INK },
    { p: [0.06, 0.04, 0.10, -0.30, 0.00, -0.50, -0.14, -0.62], w0: 0.10, w1: 0.04, color: INK },
    { p: [-0.14, -0.62, -0.30, -0.76, -0.50, -0.82, -0.72, -0.80], w0: 0.055, w1: 0.008, color: INK },
    { p: [-0.08, -0.50, -0.28, -0.62, -0.52, -0.66, -0.76, -0.60], w0: 0.055, w1: 0.008, color: INK },
    { p: [-0.02, -0.38, -0.24, -0.48, -0.50, -0.50, -0.76, -0.40], w0: 0.055, w1: 0.008, color: INK },
    { p: [0.02, -0.26, -0.20, -0.32, -0.44, -0.32, -0.68, -0.20], w0: 0.055, w1: 0.008, color: VERM },
    { p: [0.04, -0.14, -0.14, -0.16, -0.34, -0.12, -0.56, -0.02], w0: 0.05, w1: 0.008, color: INK },
    { p: [0.05, -0.03, -0.10, -0.03, -0.26, 0.03, -0.42, 0.12], w0: 0.045, w1: 0.008, color: INK },
    { p: [0.50, -0.30, 0.53, -0.37, 0.49, -0.41, 0.45, -0.38], w0: 0.03, w1: 0.02, color: VERM },
  ];

  const hexRgb = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  // Pure deterministic SHA-256 (works identically on http://, https://, and headless offline runs)
  const K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function sha256Bytes(bytes) {
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const len = bytes.length;
    const bitHi = Math.floor((len * 8) / 0x100000000);
    const bitLo = (len * 8) >>> 0;
    const paddedLen = ((len + 9 + 63) & ~63);
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(paddedLen - 8, bitHi, false);
    dv.setUint32(paddedLen - 4, bitLo, false);
    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K256[i] + W[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
  }

  const sha256Text = (str) => sha256Bytes(new TextEncoder().encode(str));

  const BAYER4 = [
    0 / 16, 8 / 16, 2 / 16, 10 / 16,
    12 / 16, 4 / 16, 14 / 16, 6 / 16,
    3 / 16, 11 / 16, 1 / 16, 9 / 16,
    15 / 16, 7 / 16, 13 / 16, 5 / 16,
  ];

  // Deterministic 160x120 3D + swallow-crane G-buffer: the rig every cartridge kernel shades.
  const GW = 160, GH = 120, GN = GW * GH, ASPECT = GW / GH;
  const gU = (x) => (((x + 0.5) / GW) * 2 - 1) * ASPECT;
  const gV = (y) => ((y + 0.5) / GH) * 2 - 1;
  const hash2 = (x, y) => {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  function buildGbuffer() {
    const G = {
      sdf: new Float32Array(GN), nx: new Float32Array(GN), ny: new Float32Array(GN), nz: new Float32Array(GN),
      luma: new Float32Array(GN), spec: new Float32Array(GN), rim: new Float32Array(GN), part: new Uint8Array(GN),
    };
    for (let y = 0; y < GH; y++) {
      const v = gV(y);
      for (let x = 0; x < GW; x++) {
        const u = gU(x);
        const idx = y * GW + x;
        // Composite sculptural crane wing + calligraphy feathers + riso sun ring
        let minD = 9;
        let part = 0;
        let bestX = 0, bestY = 0, bestR = 0.2;
        for (let s = 0; s < CRANE_STROKES.length; s++) {
          const st = CRANE_STROKES[s];
          const p = st.p;
          for (let k = 0; k <= 14; k++) {
            const t = k / 14;
            const mt = 1 - t;
            const bx = mt * mt * mt * p[0] + 3 * mt * mt * t * p[2] + 3 * mt * t * t * p[4] + t * t * t * p[6];
            const by = mt * mt * mt * p[1] + 3 * mt * mt * t * p[3] + 3 * mt * t * t * p[5] + t * t * t * p[7];
            const rad = (st.w0 * mt + st.w1 * t) * 1.15;
            const d = Math.hypot(u - bx, v - by) - rad;
            if (d < minD) {
              minD = d;
              bestX = u - bx;
              bestY = v - by;
              bestR = Math.max(0.03, rad);
              part = st.color === VERM ? 2 : 1;
            }
          }
        }
        // Riso sun ring behind the crane
        const ringD = Math.abs(Math.hypot(u - 0.04, v - 0.02) - 0.68) - 0.045;
        if (ringD < minD) {
          minD = ringD;
          bestX = (u - 0.04) * 0.25;
          bestY = (v - 0.02) * 0.25;
          bestR = 0.14;
          part = 3;
        }
        G.sdf[idx] = minD;
        G.part[idx] = part;
        if (minD <= 0.02) {
          const nx = Math.max(-1, Math.min(1, bestX / bestR));
          const ny = Math.max(-1, Math.min(1, -bestY / bestR));
          const nz = Math.sqrt(Math.max(0.04, 1 - nx * nx - ny * ny));
          G.nx[idx] = nx;
          G.ny[idx] = ny;
          G.nz[idx] = nz;
          G.rim[idx] = Math.pow(1 - nz, 1.8);
        } else {
          G.nz[idx] = 1;
        }
      }
    }
    return G;
  }

  // Live 2.5D torch: point light at (lightX, lightY, 0.72) relights the stored normals
  // (Lambert + Blinn-Phong, warm 1/(1+k*d^2) falloff). Torch (0,0) is the deterministic baseline.
  function relightGbuffer(G, tx, ty) {
    const lx = tx * ASPECT, ly = ty;
    for (let y = 0; y < GH; y++) {
      const v = gV(y);
      for (let x = 0; x < GW; x++) {
        const u = gU(x);
        const idx = y * GW + x;
        if (G.sdf[idx] > 0.02) {
          G.luma[idx] = clamp01(0.92 - Math.hypot(u, v) * 0.12);
          G.spec[idx] = 0;
          continue;
        }
        const nx = G.nx[idx], ny = G.ny[idx], nz = G.nz[idx];
        const Lx = lx - u, Ly = v - ly, Lz = 0.72; // normals are y-up, G-buffer rows are y-down
        const d2 = Lx * Lx + Ly * Ly + Lz * Lz;
        const inv = 1 / Math.sqrt(d2);
        const att = 1 / (1 + 0.3 * d2);
        const ndotl = Math.max(0, (nx * Lx + ny * Ly + nz * Lz) * inv);
        const hx = Lx * inv, hy = Ly * inv, hz = Lz * inv + 1;
        const spec = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / Math.hypot(hx, hy, hz)), 24) * att;
        G.spec[idx] = spec;
        G.luma[idx] = clamp01(0.14 + ndotl * att * 0.95 + (G.part[idx] === 2 ? 0.22 : 0) + G.rim[idx] * 0.18 + spec * 0.25);
      }
    }
  }

  const G_FULL = buildGbuffer();
  let torchX = 0, torchY = 0, torchTX = 0, torchTY = 0;
  const relightAll = () => relightGbuffer(G_FULL, torchX, torchY);
  relightAll();

  function sampleRamp(rampRgb, t) {
    const c = clamp01(t) * (rampRgb.length - 1);
    const i = Math.min(rampRgb.length - 2, Math.floor(c));
    const f = c - i;
    const a = rampRgb[i], b = rampRgb[i + 1];
    return [
      Math.round(a[0] + (b[0] - a[0]) * f),
      Math.round(a[1] + (b[1] - a[1]) * f),
      Math.round(a[2] + (b[2] - a[2]) * f),
    ];
  }

  // Evaluate all 33 Style Cartridge kernels deterministically into an RGBA buffer from G-buffer `G`
  function renderCartridgeBuffer(cart, G = G_FULL) {
    const out = new Uint8Array(GN * 4);
    const rampRgb = cart.ramp.map(hexRgb);
    const acc = hexRgb(cart.accent);
    const bg = hexRgb(cart.bg);
    const bayerAt = (x, y) => BAYER4[(y & 3) * 4 + (x & 3)];

    for (let y = 0; y < GH; y++) {
      for (let x = 0; x < GW; x++) {
        const idx = y * GW + x;
        const o = idx * 4;
        const sdf = G.sdf[idx];
        const inside = sdf <= 0;
        const edge = Math.abs(sdf) < 0.032;
        const luma = G.luma[idx];
        const nx = G.nx[idx], ny = G.ny[idx], nz = G.nz[idx];
        const rim = G.rim[idx];
        const spec = G.spec[idx];
        const part = G.part[idx];
        const by = bayerAt(x, y);
        let rgb = bg;

        if (!inside && !edge) {
          // Cartridge-characteristic ground pattern
          const k = cart.kernel;
          if (k === 'cad_blueprint_iso' && (x % 12 === 0 || y % 12 === 0)) {
            rgb = sampleRamp(rampRgb, 0.35);
          } else if (k === 'quadtree_reticle' && (x % 16 === 0 && y % 16 === 0)) {
            rgb = sampleRamp(rampRgb, 0.4);
          } else if (k === 'webcore_cutout_collage') {
            // 14px un-dithered mosaic tiles, 5-level posterized
            rgb = sampleRamp(rampRgb, (Math.floor(hash2((x / 14) | 0, (y / 14) | 0) * 5) / 4) * 0.75);
          } else if (k === 'liminal_jpeg_monolith') {
            // 8x8 block-quantized sky over a rolling hill + 8% CCD chroma noise
            const bx = (x & ~7) + 4, byy = (y & ~7) + 4;
            const hill = byy > GH * 0.74 + Math.sin(bx * 0.045) * 6;
            const t = hill ? 0.42 : 0.6 + Math.round((1 - byy / GH) * 6) / 6 * 0.4;
            rgb = sampleRamp(rampRgb, clamp01(t + (hash2(x, y) - 0.5) * 0.16));
          } else if (k === 'sfumato_mist_portal') {
            // Violet backlight exp(-r^2/0.08), radially warped grid, vertically smeared stars
            const u = gU(x) - 0.04, v = gV(y) - 0.02;
            const r = Math.hypot(u, v);
            const glow = Math.exp(-(r * r) / 0.08);
            const grid = Math.abs(((r * 6) % 1) - 0.5) > 0.45 || Math.abs((((Math.atan2(v, u) / (Math.PI * 2)) * 24 + 24) % 1) - 0.5) > 0.46;
            const base = grid ? rampRgb[1] : bg;
            rgb = hash2(x, y >> 3) > 0.994 ? rampRgb[4] : [
              Math.round(base[0] + (acc[0] - base[0]) * glow * 0.8),
              Math.round(base[1] + (acc[1] - base[1]) * glow * 0.8),
              Math.round(base[2] + (acc[2] - base[2]) * glow * 0.8),
            ];
          } else if (k === 'chalk_tooth_biolum') {
            rgb = hash2(x, y) > 0.985 ? rampRgb[3] : hash2(x >> 1, y >> 1) > 0.975 ? rampRgb[1] : bg;
          } else if (k === 'hologram_pointcloud') {
            rgb = x % 6 === 3 && y % 6 === 3 && hash2(x, y) > 0.5 ? rampRgb[1] : bg;
          }
        } else {
          switch (cart.kernel) {
            case 'chrome_reflection': {
              const refl = 0.5 + 0.5 * Math.sin(nx * 9.5 + ny * 6.2 + luma * 5.0);
              rgb = edge ? acc : sampleRamp(rampRgb, refl);
              break;
            }
            case 'y2k_lcd_scan': {
              const scan = (y & 1) ? 0.82 : 1.04;
              rgb = part === 2 ? acc : sampleRamp(rampRgb, luma * scan);
              break;
            }
            case 'phosphor_grain': {
              const gr = ((x * 73 + y * 37) & 15) / 48;
              rgb = sampleRamp(rampRgb, luma * 0.9 + gr - 0.1);
              break;
            }
            case 'punk_halftone': {
              const cx = (x % 5) - 2, cy = (y % 5) - 2;
              const dot = Math.hypot(cx, cy) / 2.8;
              rgb = edge ? rampRgb[0] : part === 2 ? acc : (1 - luma > dot ? rampRgb[1] : rampRgb[rampRgb.length - 1]);
              break;
            }
            case 'silver_starburst': {
              const spec = Math.pow(clamp01(luma + rim * 0.35), 1.5);
              rgb = spec > 0.86 && ((x + y) % 3 === 0) ? [255, 255, 255] : sampleRamp(rampRgb, spec);
              break;
            }
            case 'dore_flow_hatch': {
              const flow = Math.sin((x * ny - y * nx) * 1.45 + luma * 3.2) * 0.5 + 0.5;
              rgb = edge ? rampRgb[0] : (luma + flow * 0.42 > 0.62 ? rampRgb[rampRgb.length - 1] : rampRgb[1]);
              break;
            }
            case 'maritime_cluster_1bit': {
              rgb = (luma > by * 0.88 + 0.08 && !edge) ? rampRgb[1] : rampRgb[0];
              break;
            }
            case 'linocut_chisel': {
              const gouge = Math.sin((x * 0.7 + y * 0.45) + nx * 3.0) * 0.5 + 0.5;
              rgb = part === 2 ? acc : sampleRamp(rampRgb, luma > gouge * 0.55 ? 0.92 : 0.2);
              break;
            }
            case 'chiaroscuro_bayer': {
              const raking = clamp01(nx * -0.75 + ny * 0.45 + 0.42 + (by - 0.5) * 0.22);
              rgb = rim > 0.55 ? acc : sampleRamp(rampRgb, raking);
              break;
            }
            case 'risograph_2drum': {
              const drumA = luma < by * 0.85;
              const drumB = (part === 2 || rim > 0.4) && ((x + y) & 1) === 0;
              rgb = drumB ? acc : drumA ? rampRgb[0] : rampRgb[3];
              break;
            }
            case 'sobel_ascii_glyph': {
              const gx = x % 4, gy = y % 6;
              const bar = edge ? (gx === gy % 4 || gx === 1) : (luma > 0.55 ? (gy === 2 || gx === 2) : (gx === 1 && gy === 3));
              rgb = bar ? (edge ? acc : rampRgb[3]) : rampRgb[0];
              break;
            }
            case 'quadtree_reticle': {
              const cell = edge ? 4 : luma > 0.6 ? 8 : 12;
              const onBox = x % cell === 0 || y % cell === 0;
              const cross = x % cell === (cell >> 1) && y % cell === (cell >> 1);
              rgb = cross ? acc : onBox ? rampRgb[2] : sampleRamp(rampRgb, luma * 0.55);
              break;
            }
            case 'causal_datamosh': {
              const tear = ((y >> 3) % 3 === 0) ? 6 : -3;
              const sx = Math.max(0, Math.min(GW - 1, x + tear));
              const sl = G.luma[y * GW + sx];
              rgb = tear > 0 && edge ? acc : sampleRamp(rampRgb, sl);
              break;
            }
            case 'crt_aperture_grille': {
              const base = sampleRamp(rampRgb, luma);
              const sub = x % 3;
              const scan = (y % 3 === 0) ? 0.68 : 1.08;
              rgb = [
                Math.min(255, Math.round(base[0] * scan * (sub === 0 ? 1.22 : 0.88))),
                Math.min(255, Math.round(base[1] * scan * (sub === 1 ? 1.22 : 0.88))),
                Math.min(255, Math.round(base[2] * scan * (sub === 2 ? 1.22 : 0.88))),
              ];
              break;
            }
            case 'xray_4pass': {
              const qx = x < GW / 2 ? 0 : 1;
              const qy = y < GH / 2 ? 0 : 1;
              const q = qy * 2 + qx;
              if (q === 0) rgb = sampleRamp(rampRgb, luma);
              else if (q === 1) rgb = [Math.round((nx * 0.5 + 0.5) * 255), Math.round((ny * 0.5 + 0.5) * 255), Math.round(nz * 255)];
              else if (q === 2) rgb = rim > 0.32 || part === 2 ? acc : rampRgb[0];
              else rgb = part === 1 ? rampRgb[2] : part === 2 ? rampRgb[4] : rampRgb[3];
              break;
            }
            case 'cauchy_pbr_noir': {
              const fres = Math.pow(1 - nz, 2.2);
              const base = sampleRamp(rampRgb, clamp01(luma * 0.85 + fres * 0.55));
              rgb = fres > 0.45 ? [Math.min(255, base[0] + 45), base[1], Math.min(255, base[2] + 55)] : base;
              break;
            }
            case 'affine_rgb555_dither': {
              const qL = clamp01(luma + (by - 0.5) * 0.18);
              const c = sampleRamp(rampRgb, qL);
              rgb = [(c[0] >> 3) << 3, (c[1] >> 3) << 3, (c[2] >> 3) << 3];
              break;
            }
            case 'comic_benday_dot': {
              const dx = (x % 6) - 2.5, dy = (y % 6) - 2.5;
              const d = Math.hypot(dx, dy) / 3.4;
              rgb = edge ? rampRgb[0] : part === 2 ? acc : (luma > d ? rampRgb[3] : rampRgb[1]);
              break;
            }
            case 'sakuga_impact_strobe': {
              const ray = Math.sin(Math.atan2(y - GH * 0.48, x - GW * 0.5) * 22);
              rgb = edge ? acc : (luma + ray * 0.25 > 0.52 ? [255, 255, 255] : [8, 8, 12]);
              break;
            }
            case 'webcore_cutout_collage': {
              // Mismatched-resolution cutout layers: white scissor border, crisp 1px accent, 4px/8px mosaics
              if (edge && sdf > 0) { rgb = [255, 255, 255]; break; }
              if (part === 2) { rgb = acc; break; }
              const cell = part === 3 ? 8 : 4;
              const mx = Math.min(GW - 1, x - (x % cell) + (cell >> 1)), my = Math.min(GH - 1, y - (y % cell) + (cell >> 1));
              rgb = sampleRamp(rampRgb, Math.floor(clamp01(G.luma[my * GW + mx]) * 5) / 4);
              break;
            }
            case 'liminal_jpeg_monolith': {
              // Unlit #000 doorway void with a 1-2px unsharp-mask overshoot halo
              rgb = sdf > 0 ? acc : [0, 0, 0];
              break;
            }
            case 'sfumato_mist_portal': {
              // Lost-edge silhouette (no dark outline), Beer-Lambert mist veil, violet backlight
              const u = gU(x) - 0.04, v = gV(y) - 0.02;
              const glow = Math.exp(-(u * u + v * v) / 0.08);
              const mist = 0.5 + 0.25 * Math.sin(x * 0.21 + y * 0.13) + 0.25 * Math.sin(x * 0.07 - y * 0.17);
              const fog = 1 - Math.exp(-1.6 * mist * (0.4 + 0.6 * (1 - luma)));
              rgb = sampleRamp(rampRgb, clamp01(luma * 0.75 * (1 - fog * 0.5) + glow * 0.35));
              break;
            }
            case 'chalk_tooth_biolum': {
              // Multi-octave paper-tooth threshold: smoothstep(tooth - 0.08, tooth + 0.08, luma + spark)
              const tooth = hash2(x, y) * 0.5 + hash2(x >> 1, y >> 1) * 0.3 + hash2(x >> 2, y >> 2) * 0.2;
              const w = clamp01((luma + rim * 0.4 - tooth + 0.08) / 0.16);
              rgb = sampleRamp(rampRgb, clamp01(w * w * (3 - 2 * w) * 0.85 + (part === 2 ? 0.15 : 0)));
              break;
            }
            case 'hologram_pointcloud': {
              // Edge-weighted point sampling (0.35 + 0.65*rim) keeps silhouettes sharp; torch specular glints amber
              const keep = edge || ((x & 1) === 0 && (y & 1) === 0 && hash2(x, y) < 0.35 + 0.65 * rim + 0.3);
              rgb = !keep ? bg : spec > 0.35 ? acc : sampleRamp(rampRgb, luma);
              break;
            }
            case 'cad_blueprint_iso':
            default: {
              const iso = ((x + y) % 8 === 0) || edge;
              rgb = iso ? (edge ? [244, 239, 230] : acc) : sampleRamp(rampRgb, luma * 0.55);
              break;
            }
          }
        }
        out[o] = rgb[0];
        out[o + 1] = rgb[1];
        out[o + 2] = rgb[2];
        out[o + 3] = 255;
      }
    }
    return out;
  }

  // Deterministic Co-Director Idea Planner (mirrors coDirector.ts on client)
  function planIdeaClient(rawIdea) {
    const idea = String(rawIdea || '').trim() || 'A paper crane unfurls into burin feathers across a riso sun';
    const lo = idea.toLowerCase();
    let cart = CARTRIDGES[18]; // raw_sakuga_impact
    if (/webcore|collage|cutout|cursor/.test(lo)) cart = CARTRIDGES[20];
    else if (/liminal|jpeg|digicam|doorway|monolith/.test(lo)) cart = CARTRIDGES[21];
    else if (/sfumato|portal|violet|gothic|mist/.test(lo)) cart = CARTRIDGES[22];
    else if (/chalk|biolum|spore|glow/.test(lo)) cart = CARTRIDGES[23];
    else if (/hologram|point.?cloud|torch|relight|parallax/.test(lo)) cart = CARTRIDGES[24];
    else if (/wood|lino|carv|katana|slash|ink/.test(lo)) cart = CARTRIDGES[7];
    else if (/dore|etch|engrav|statue/.test(lo)) cart = CARTRIDGES[5];
    else if (/maritime|stipple|1-bit|1bit/.test(lo)) cart = CARTRIDGES[6];
    else if (/riso|zine|punk|poster|print|crane|sunrise|paint/.test(lo)) cart = CARTRIDGES[9];
    else if (/ascii|sobel|terminal|matrix|code/.test(lo)) cart = CARTRIDGES[10];
    else if (/crt|retro|affine|halftone|comic/.test(lo)) cart = CARTRIDGES[17];
    else if (/cad|arch|blueprint|site|web/.test(lo)) cart = CARTRIDGES[19];
    else if (/chrome|sigil|y2k|silver/.test(lo)) cart = CARTRIDGES[0];

    const mocapMode = /face|talk|blink|lip/.test(lo) ? 'Face + Viseme Camera' : /walk|jump|leap|dance|body/.test(lo) ? 'Full-Body Pose + Verlet Cape' : '16-Joint HeroHand Pinch & Arc';
    const cameraMove = /slash|impact|leap|fast/.test(lo) ? 'WHIP_PAN -> SNAP_ZOOM (60fps)' : 'DOLLY_ARC_15DEG -> RACK_HOLD';
    const med = CODE_MEDIUM[cart.code] || 'cinema';
    const wildcard = med === 'print' ? CARTRIDGES[22] : cart.code === 'B10' ? CARTRIDGES[32] : CARTRIDGES[9];
    const wildcardNote = med === 'print'
      ? '60fps dolly counter-pitch through atmospheric sfumato depth'
      : 'High-arch two-drum Risograph architectural counter-pitch';
    return {
      idea,
      cartridge: cart,
      wildcard,
      wildcardNote,
      mocapMode,
      cameraMove,
      bodyTip: MOCAP_TIPS[cart.code],
      steps: [
        `Touchpoint 1: Pick primary ${cart.code} (${MEDIUM_LABELS[med]}) or Wildcard ${wildcard.code} (${wildcard.title}).`,
        `Frame your ${mocapMode.split(' ')[0].toLowerCase()} 55cm from phone/webcam; hold open palm 0.5s for 1-Euro baseline.`,
        'Perform the gesture arc on 3-2-1 in GPU Fast look-dev; hold final pose 4 frames for Restraint settle.',
        `Touchpoint 2: Lock CPU Bit-Exact and export PNG/MP4 + SHA-256 Provenance Receipt.`,
      ],
    };
  }

  // ---- DOM bindings
  const canvas = document.getElementById('atelier');
  if (!canvas) return;
  const stageCtx = canvas.getContext('2d', { willReadFrequently: true });
  let ctx = stageCtx; // the plate being drawn: the stage, or one of the inline act plates
  const $ = (sel) => document.querySelector(sel);
  const mobileCanvas = document.getElementById('atelier-mobile');
  const mobileCtx = mobileCanvas ? mobileCanvas.getContext('2d') : null;
  const mobileCode = $('[data-mobile-code]'), mobileTitle = $('[data-mobile-title]');
  const showcaseImgs = Array.from(document.querySelectorAll('[data-stage-showcase]'));
  const stageArt = showcaseImgs.find((im) => im.parentElement === canvas.parentElement);
  const scrubInput = $('[data-scrub]'), scrubPct = $('[data-progress]');
  const actChip = $('[data-act-chip]'), actTitle = $('[data-act-title]'), stageHint = $('[data-stage-hint]'), fpsEl = $('[data-fps]');
  const cartBtns = Array.from(document.querySelectorAll('[data-deck] .cart'));
  const chapters = Array.from(document.querySelectorAll('[data-chapter]'));
  const receiptEls = {
    cart: $('[data-receipt-cart]'), kernel: $('[data-receipt-kernel]'),
    recipe: $('[data-receipt-recipe]'), frame: $('[data-receipt-frame]'),
  };

  let selectedCartridge = CARTRIDGES[24]; // E25 is pressed on load
  let cachedReceipt = null;
  let targetProgress = 0, smoothProgress = 0, manualScrubOverride = false;
  let animPhase = 0;
  let uScrollVel = 0; // damped scroll velocity, viewport-heights per frame
  let lastScrollY = window.scrollY;
  let inkLive = false, shownAct = -1;
  let cssW = 480, cssH = 360, dpr = 1;
  const actOf = (p) => Math.min(4, Math.floor(clamp01(p) * 5));

  // ---- Act IV kernel proof: the selected cartridge's live 160x120 kernel frame. Its bytes are the receipt's frame hash.
  function renderKernel() {
    const full = renderCartridgeBuffer(selectedCartridge);
    renderMobilePreview();
    return full;
  }

  function rebuildSelectedCartridge() {
    const c = selectedCartridge;
    const frameSha = sha256Bytes(renderKernel());
    const recipeSha = sha256Text(JSON.stringify({
      engine: 'sakugra-web-v3.0.0', cartridge_id: c.id, kernel: c.kernel, dimensions: [GW, GH], torch: [torchX, torchY], ai_generated_pixels: 0,
    }));
    cachedReceipt = {
      schema: 'sakugra.provenance.v1', cartridge_id: c.id, cartridge_title: c.title, short_code: c.code, kernel: c.kernel,
      ai_generated_pixels: 0, cloud_gpu_cost_usd: 0, recipe_sha256: recipeSha, frame_rgba_sha256: frameSha,
    };
    const medLabel = MEDIUM_LABELS[CODE_MEDIUM[c.code]] || 'Curated';
    if (receiptEls.cart) receiptEls.cart.textContent = `${c.code} · ${c.title}`;
    if (receiptEls.kernel) receiptEls.kernel.textContent = `${c.kernel} · ${medLabel}`;
    if (receiptEls.recipe) receiptEls.recipe.textContent = recipeSha;
    if (receiptEls.frame) receiptEls.frame.textContent = frameSha;
    if (mobileCode) mobileCode.textContent = c.code;
    if (mobileTitle) mobileTitle.textContent = c.title;
    const art = `./assets/showcases/${c.code.toLowerCase()}-${c.id}.png?v=14`;
    for (const im of showcaseImgs) { const a = im.hasAttribute('data-src') ? 'data-src' : 'src'; if (im.getAttribute(a) !== art) im.setAttribute(a, art); }
    for (const btn of cartBtns) btn.setAttribute('aria-pressed', String(btn.dataset.cartridgeId === c.id));
  }

  // Showcase prints ship as a 1x1 placeholder + data-src, so none of them is in the first-view transfer (Chromium's
  // lazy-load margin would otherwise pull the E-tier row at page load). They hydrate once, all together, on the first
  // sign the reader is heading for Acts III/IV.
  let artPending = true;
  function hydrateArt() {
    if (!artPending) return;
    artPending = false;
    for (const im of document.querySelectorAll('img[data-src]')) { im.src = im.dataset.src; im.removeAttribute('data-src'); }
  }
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { io.disconnect(); hydrateArt(); } }, { rootMargin: '300px 0px' });
    for (const id of ['act-2', 'act-3', 'act-4']) { const el = document.getElementById(id); if (el) io.observe(el); }
  } else hydrateArt();
  for (const a of document.querySelectorAll('a[href="#act-4"]')) a.addEventListener('click', hydrateArt);

  for (const btn of cartBtns) {
    btn.addEventListener('click', () => {
      hydrateArt();
      selectedCartridge = CARTRIDGES.find((c) => c.id === btn.dataset.cartridgeId) || selectedCartridge;
      rebuildSelectedCartridge();
      if (actOf(smoothProgress) !== 3) { targetProgress = smoothProgress = 0.7; manualScrubOverride = true; } // snap the stage to Act IV
      renderStage();
      const lt = mobileCanvas && mobileCanvas.offsetParent ? mobileCanvas.getBoundingClientRect() : null; // phones: bring the inline light-table back into view
      if (lt && (lt.top < 60 || lt.bottom > window.innerHeight)) mobileCanvas.scrollIntoView({ block: 'center' });
    });
    for (const ev of ['pointerenter', 'focus', 'touchstart']) btn.addEventListener(ev, hydrateArt, { passive: true });
  }

  const mediumBtns = Array.from(document.querySelectorAll('[data-medium-filter]'));
  const mediumGroups = Array.from(document.querySelectorAll('[data-medium-group]'));
  const featuredCarts = Array.from(document.querySelectorAll('.featured .cart[data-medium]'));
  for (const btn of mediumBtns) {
    btn.addEventListener('click', () => {
      hydrateArt();
      const f = btn.dataset.mediumFilter || 'all';
      for (const b of mediumBtns) b.setAttribute('aria-pressed', String(b === btn));
      for (const g of mediumGroups) g.classList.toggle('is-filtered-out', f !== 'all' && g.dataset.mediumGroup !== f);
      for (const c of featuredCarts) c.classList.toggle('is-filtered-out', f !== 'all' && c.dataset.medium !== f);
    });
  }

  const downloadBtn = $('[data-action="download-receipt"]');
  if (downloadBtn) {
    downloadBtn.addEventListener('click', () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(cachedReceipt, null, 2) + '\n'], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `sakugra-receipt-${selectedCartridge.id}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  // Act V co-director pitch: the plan is built from registry strings only, never from the typed text
  const pitchForm = $('[data-pitch]'), pitchText = document.getElementById('pitch-text'), planOut = $('[data-plan]');
  const mk = (tag, cls, txt) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (txt !== undefined) el.textContent = String(txt);
    return el;
  };
  function renderPitchPlan() {
    const p = planIdeaClient(pitchText ? pitchText.value : '');
    if (planOut) {
      const dl = mk('dl');
      const cDd = mk('dd');
      cDd.append(mk('span', 'code', p.cartridge.code), ' ' + p.cartridge.title);
      const wDd = mk('dd');
      wDd.setAttribute('data-wildcard-pitch', '');
      wDd.append(mk('span', 'code', p.wildcard.code), ` ${p.wildcard.title} — ${p.wildcardNote}`);
      dl.append(
        mk('dt', '', 'Cartridge'), cDd,
        mk('dt', '', 'Wildcard A/B'), wDd,
        mk('dt', '', 'Compute'), mk('dd', 'code', 'GPU Fast -> CPU Bit-Exact'),
        mk('dt', '', 'Mocap'), mk('dd', '', p.mocapMode),
        mk('dt', '', 'Camera'), mk('dd', 'code', p.cameraMove),
      );
      const ol = mk('ol');
      for (const s of p.steps) ol.append(mk('li', '', s));
      const tip = mk('p', 'note');
      tip.setAttribute('data-body-tip', '');
      tip.append(mk('b', '', `Body movement · ${p.cartridge.code}:`), ' ' + p.bodyTip);
      planOut.replaceChildren(dl, ol, tip);
    }
    return p;
  }
  if (pitchForm) {
    pitchForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      selectedCartridge = renderPitchPlan().cartridge;
      rebuildSelectedCartridge();
      renderStage();
    });
    renderPitchPlan();
  }

  // Every tablist (hero plates, MCP setup): click, plus Arrow / Home / End per the WAI-ARIA tabs pattern
  const proofCap = document.getElementById('proof-cap');
  for (const list of document.querySelectorAll('[role="tablist"]')) {
    const items = Array.from(list.querySelectorAll('[role="tab"]'));
    const select = (tab) => {
      for (const t of items) {
        const on = t === tab, panel = document.getElementById(t.getAttribute('aria-controls'));
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        if (panel) panel.hidden = !on;
        if (on && panel && panel.dataset.caption && proofCap) proofCap.textContent = panel.dataset.caption;
      }
    };
    for (const t of items) t.addEventListener('click', () => select(t));
    list.addEventListener('keydown', (e) => {
      const i = items.indexOf(document.activeElement), n = items.length;
      const next = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
      if (i < 0 || next < 0) return;
      e.preventDefault();
      select(items[next]);
      items[next].focus();
    });
  }

  // Hero ink drums and the rig <-> burin crossfade
  const heroPlates = $('[data-hero-plates]'), heroScrub = $('[data-hero-scrub]');
  for (const drum of document.querySelectorAll('[data-drum]')) {
    drum.addEventListener('click', () => {
      const on = drum.getAttribute('aria-pressed') !== 'true';
      drum.setAttribute('aria-pressed', String(on));
      if (heroPlates) heroPlates.classList.toggle(`no-${drum.dataset.drum}`, !on);
    });
  }
  if (heroScrub && heroPlates) {
    heroScrub.addEventListener('input', () => {
      const t = clamp01(Number(heroScrub.value) / 100);
      heroPlates.style.setProperty('--rig', String(Math.min(1, 2 * (1 - t))));
      heroPlates.style.setProperty('--burin', String(Math.min(1, 2 * t)));
    });
  }

  for (const copyBtn of document.querySelectorAll('[data-copy]')) {
    copyBtn.addEventListener('click', () => {
      const code = copyBtn.parentElement.querySelector('code');
      if (code && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code.textContent || '').catch(() => {});
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
    });
  }

  // ---- Engraving primitives. Three inks on flat plate paper; tone comes from line, never from grey fills.
  const TAU = Math.PI * 2;
  const MONO = (px) => `${px}px ui-monospace, 'Liberation Mono', Menlo, Consolas, monospace`;
  let regY = 0; // vermilion-drum misregistration in px while flick-scrolling; exactly 0 at rest
  let PW = 480; // CSS width of the plate being drawn; callouts clamp to it
  const snap = (v) => Math.round(v * dpr) / dpr;
  const smooth = (v) => v * v * (3 - 2 * v);
  const pen = (color, lw) => { ctx.strokeStyle = color; ctx.lineWidth = lw; };
  const line = (x0, y0, x1, y1) => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); };
  const disc = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); };
  const label = (text, x, y, color, px = 10) => { ctx.font = MONO(px); ctx.fillStyle = color; ctx.fillText(text, x, y); };
  const cobalt = (a) => `rgba(29,59,114,${a})`;
  // The vermilion drum overprints by multiply, and is the only ink that slips off register
  function overprint(draw) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.translate(0, regY);
    draw();
    ctx.restore();
  }
  // Margin callout: mono caps on a paper pill, clamped inside the plate, so a label can never clip or run off the edge.
  // Returns its right edge.
  function pill(text, x, y, align, color = INK, alpha = 1) {
    const px = PW < 440 ? 9 : 10;
    ctx.save();
    ctx.font = MONO(px);
    const pw = ctx.measureText(text).width + 12, ph = px + 8;
    const x0 = Math.max(4, Math.min(PW - pw - 4, align === 'r' ? x - pw : x));
    if (alpha > 0) {
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x0, y - ph / 2, pw, ph, ph / 2); else ctx.rect(x0, y - ph / 2, pw, ph);
      ctx.fillStyle = PLATE; ctx.fill();
      pen(color, 0.75); ctx.stroke();
      ctx.fillStyle = color; ctx.textBaseline = 'middle';
      ctx.fillText(text, x0 + 6, y + 0.5);
    }
    ctx.restore();
    return x0 + pw;
  }

  // The hero's three F06 ink drums are already in memory. Each is pre-scaled once per plate size (and optionally
  // re-inked), so a frame is a few 1:1 blits instead of resampling 1440x1080 layers.
  const DRUMS = {}, drumCache = new Map();
  for (const k of ['cobalt', 'vermilion', 'key']) DRUMS[k] = $(`#plate-crane .ink-${k}`);
  function drum(k, w, h, tint) {
    const im = DRUMS[k], pw = Math.round(w * dpr), ph = Math.round(h * dpr), key = `${k}/${pw}/${ph}/${tint}`;
    if (!im || !im.complete || !im.naturalWidth || !pw || !ph) return null;
    let c = drumCache.get(key);
    if (!c) {
      if (drumCache.size > 40) drumCache.clear(); // sizes left behind by resizes
      c = document.createElement('canvas');
      c.width = pw; c.height = ph;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
      g.drawImage(im, 0, 0, pw, ph);
      if (tint) { // re-ink: keep the drum's coverage, swap its colour
        g.globalCompositeOperation = 'source-in';
        g.fillStyle = tint;
        if (tint === 'facing') { // toward the light prints vermilion, away from it cobalt
          g.fillStyle = g.createLinearGradient(pw * 0.3, ph * 0.1, pw * 0.75, ph * 0.8);
          g.fillStyle.addColorStop(0, VERM); g.fillStyle.addColorStop(1, COB);
        }
        g.fillRect(0, 0, pw, ph);
      }
      drumCache.set(key, c);
    }
    return c;
  }
  function ink(k, x, y, w, h, alpha = 1, tint) {
    const c = drum(k, w, h, tint);
    if (!c || alpha <= 0) return;
    ctx.globalAlpha = alpha; ctx.drawImage(c, x, y, w, h); ctx.globalAlpha = 1;
  }
  const printF06 = (x, y, w, h) => { ink('cobalt', x, y, w, h, 0.35); overprint(() => ink('vermilion', x, y, w, h)); ink('key', x, y, w, h); };

  // ---- Act I: the hero's F06 Swallow-Crane pulled drum by drum. Cobalt rig and Bezier construction first, then the
  // burin key wipes across, then the vermilion sun slides into register.
  // Bird units -> plate px (zoom and centre from src/site_plates/f06Crane.ts); FEATHERS are its six feather quadratics.
  const birdXY = (x0, y0, w, h) => (u, v) => [x0 + w / 2 + (u + 0.0425) * 0.86 * h, y0 + h / 2 + (v + 0.01) * 0.86 * h];
  const FEATHERS = [
    [0.15, -0.085, 0.215, -0.27, 0.075, -0.425], [0.125, -0.065, 0.15, -0.27, -0.03, -0.405], [0.1, -0.05, 0.085, -0.24, -0.12, -0.355],
    [0.075, -0.035, 0.03, -0.2, -0.19, -0.285], [0.05, -0.02, -0.01, -0.14, -0.23, -0.2], [0.025, -0.005, -0.03, -0.08, -0.23, -0.12],
  ];
  function callout(text, p, dx, dy, alpha, wx) { // fades out whole just ahead of the burin at wx, so the wipe never cuts it
    const left = dx < 0 ? pill(text, p[0] + dx, 0, 'r', COB, 0) - pill(text, 0, 0, 'l', COB, 0) + 4 : p[0];
    alpha *= clamp01((left - wx - 2) / 12);
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    pen(COB, 0.75); line(p[0], p[1], p[0] + dx, p[1] + dy);
    ctx.fillStyle = COB; disc(p[0], p[1], 1.8); ctx.fill();
    ctx.restore();
    pill(text, p[0] + dx, p[1] + dy, dx < 0 ? 'r' : 'l', COB, alpha);
  }
  function drawAct1(w, h, t) {
    const B = birdXY(0, 0, w, h);
    const a = clamp01(t / 0.28), b = smooth(clamp01((t - 0.26) / 0.46)), c = smooth(clamp01((t - 0.74) / 0.24)), wx = snap(w * b);
    ink('cobalt', 0, 0, w, h, 1 - 0.65 * b);
    if (c > 0) overprint(() => ink('vermilion', (1 - c) * w * 0.03, (c - 1) * h * 0.04, w, h, c));
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, wx, h); ctx.clip();
    ink('key', 0, 0, w, h);
    ctx.restore();
    ctx.save(); // the construction survives only ahead of the burin
    ctx.beginPath(); ctx.rect(wx, 0, w - wx, h); ctx.clip();
    FEATHERS.forEach((f, i) => {
      const s = clamp01(a * 6 - i);
      if (!s) return;
      const p0 = B(f[0], f[1]), pc = B(f[2], f[3]), p1 = B(f[4], f[5]);
      ctx.globalAlpha = s;
      pen(COB, 1.1); ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.quadraticCurveTo(pc[0], pc[1], p1[0], p1[1]); ctx.stroke();
      pen(cobalt(0.6), 0.6); line(p0[0], p0[1], pc[0], pc[1]); line(p1[0], p1[1], pc[0], pc[1]); // tangent handles
      ctx.fillStyle = PLATE; pen(COB, 0.9); ctx.fillRect(pc[0] - 2.5, pc[1] - 2.5, 5, 5); ctx.strokeRect(pc[0] - 2.5, pc[1] - 2.5, 5, 5);
      ctx.fillStyle = COB;
      for (const p of [p0, p1]) { disc(p[0], p[1], 2); ctx.fill(); }
    });
    ctx.restore();
    if (b > 0 && b < 1) { // the burin's leading edge
      const y = h * 0.04;
      pen(INK, 1); line(wx, y, wx, h - y);
      ctx.fillStyle = INK; ctx.beginPath(); ctx.moveTo(wx, y - 5); ctx.lineTo(wx + 4, y); ctx.lineTo(wx, y + 5); ctx.lineTo(wx - 4, y); ctx.fill();
    }
    const edge = b > 0 ? wx : -99;
    callout('ARC R 0.405', B(-0.261, -0.2475), -w * 0.04, -h * 0.05, 1, edge);
    callout('RIG · 23 VERTS', B(-0.425, 0.045), -w * 0.03, -h * 0.07, 1, edge);
    callout('TANGENT × 6', B(0.215, -0.27), w * 0.04, -h * 0.06, clamp01(a * 6), edge);
    let x = w * 0.09; // the three pulls, in the blank foot of the plate; each lights as its drum goes down
    const tail = B(-0.205, 0.405)[0]; // the rig's tail tip dips into this row: the pills step around it
    for (const [text, color, on] of [['1 · COBALT RIG', COB, 1], ['2 · BURIN KEY', INK, b], ['3 · RISO SUN', VERM, c]]) {
      if (x < tail + 10 && pill(text, x, 0, 'l', color, 0) > tail - 10) x = tail + 12;
      pill(text, x, h * 0.865, 'l', PLATE); // blank paper first, so the burin's edge passes behind a dimmed pill, not through it
      x = pill(text, x, h * 0.865, 'l', color, 0.3 + 0.7 * on) + 8;
    }
  }

  // ---- Act II: a superellipsoid meridian rig on a turntable, a Verlet cape and the 16-joint HeroHand
  const PITCH_C = Math.cos(0.36), PITCH_S = Math.sin(0.36), LIGHT = [-0.47, 0.72, 0.51];
  const camera = (cx, cy, s, yaw) => {
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    return (x, y, z) => { // -> [screen x, screen y, depth toward viewer, view x, view y]
      const x1 = x * c + z * sn, z1 = z * c - x * sn;
      const y2 = y * PITCH_C - z1 * PITCH_S, z2 = y * PITCH_S + z1 * PITCH_C, f = 4 / (4 - z2);
      return [cx + x1 * f * s, cy - y2 * f * s, z2, x1, y2];
    };
  };
  const seg = (p, q) => { ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); };
  const quadNormal = (a, b, c, d) => { // unit view-space normal from the diagonals
    const ux = c[3] - a[3], uy = c[4] - a[4], uz = c[2] - a[2], vx = d[3] - b[3], vy = d[4] - b[4], vz = d[2] - b[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    return [nx / l, ny / l, nz / l];
  };
  const lit = (n) => n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
  // One projected quad cut the engraver's way: a single fine weft line in the light, then lines that multiply and swell into
  // the shade, cross-hatched in the deepest shadow
  function burinQuad(a, b, c, d, shade, ground = PLATE) {
    ctx.beginPath(); seg(a, b); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath();
    ctx.fillStyle = ground; ctx.fill(); pen(ground, 0.8); ctx.stroke();
    const n = shade > 0.58 ? 1 : shade > 0.4 ? 2 : shade > 0.24 ? 3 : 4; // even full light keeps one weft line, so the cloth never reads as a blank flap
    const mix = (p, q, f) => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
    pen(INK, 0.45 + (1 - shade) * 0.55);
    ctx.beginPath();
    for (let k = 0; k < n; k++) seg(mix(a, d, (k + 0.5) / n), mix(b, c, (k + 0.5) / n));
    if (n > 3) for (const f of [0.33, 0.67]) seg(mix(a, b, f), mix(d, c, f));
    ctx.stroke();
  }

  const NU = 36, NV = 24, RIG_Y = -0.06, FLOOR = -0.62;
  const sgnPow = (c, e) => Math.sign(c) * Math.pow(Math.abs(c), e);
  function drawRig(cam, pitch) { // pitch: mean gap between parallels in px
    const P = [], F = [], C = cam(0, RIG_Y, 0);
    for (let j = 0; j <= NV; j++) {
      const lat = (j / NV - 0.5) * Math.PI, r = 0.46 * sgnPow(Math.cos(lat), 0.8), y = RIG_Y + 0.56 * sgnPow(Math.sin(lat), 0.8);
      for (let i = 0; i < NU; i++) { const lon = (i / NU) * TAU; P.push(cam(r * sgnPow(Math.cos(lon), 0.85), y, r * sgnPow(Math.sin(lon), 0.85))); }
    }
    for (let n = 0; n < NU * NV; n++) { // keep the quads that face the viewer, lit by their outward normal
      const i = n % NU, a = P[n], b = P[n - i + (i + 1) % NU], c = P[n - i + NU + (i + 1) % NU], d = P[n + NU], N = quadNormal(a, b, c, d);
      const out = N[0] * ((a[3] + c[3]) / 2 - C[3]) + N[1] * ((a[4] + c[4]) / 2 - C[4]) + N[2] * ((a[2] + c[2]) / 2 - C[2]) < 0 ? -1 : 1;
      F.push(N[2] * out > 0 ? { a, b, c, d, shade: Math.max(0, lit(N) * out) } : null);
    }
    const net = (color, lw, pick) => { pen(color, lw); ctx.beginPath(); F.forEach((f, n) => { if (f) pick(f, n); }); ctx.stroke(); };
    ctx.fillStyle = PLATE; // the body knocks out whatever stands behind it
    ctx.beginPath(); F.forEach((f) => { if (f) { seg(f.a, f.b); ctx.lineTo(f.c[0], f.c[1]); ctx.lineTo(f.d[0], f.d[1]); ctx.closePath(); } }); ctx.fill();
    for (let lv = 0; lv < 8; lv++) { // swell-lines: every parallel is one burin cut that fattens as the form turns from the light
      net(INK, pitch * (0.08 + 0.7 * Math.pow(lv / 7, 1.6)), (f, n) => { if (n >= NU && Math.min(7, Math.floor((1 - f.shade) * 8)) === lv) seg(f.a, f.b); });
    }
    net(cobalt(0.85), 0.7, (f, n) => { if (n % 3 === 0) seg(f.a, f.d); }); // cobalt meridians, 30 degrees apart
    overprint(() => net(VERM, 1.8, (f, n) => { if (((n / NU) | 0) === NV / 2) seg(f.a, f.b); })); // vermilion equator
    net(INK, 1.4, (f, n) => { // contour: every edge between a facing quad and a hidden one
      const i = n % NU, row = n - i;
      if (!F[row + (i + 1) % NU]) seg(f.b, f.c);
      if (!F[row + (i + NU - 1) % NU]) seg(f.a, f.d);
      if (n + NU < NU * NV && !F[n + NU]) seg(f.d, f.c);
      if (n >= NU && !F[n - NU]) seg(f.a, f.b);
    });
  }
  function drawTurntable(cam, yaw) {
    const at = (r, a) => cam(Math.cos(a) * r, FLOOR, Math.sin(a) * r);
    pen(cobalt(0.5), 0.75);
    ctx.beginPath();
    for (const r of [1.2, 1.27]) for (let k = 0; k <= 64; k++) { const q = at(r, (k / 64) * TAU); if (k) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }
    for (let k = 0; k < 24; k++) seg(at(1.27, (k / 24) * TAU), at(k % 6 ? 1.33 : 1.4, (k / 24) * TAU)); // 15-degree ticks
    ctx.stroke();
    pen(INK, 0.6); // cast shadow: burin chords across the foot of the form, always square to the viewer
    ctx.beginPath();
    for (let k = -4; k <= 4; k++) { const s = Math.asin(k / 5); seg(at(0.62, s + yaw), at(0.62, Math.PI - s + yaw)); }
    ctx.stroke();
  }

  // Verlet cape: a 12 x 9 cloth in rig space, pinned across the rig's shoulder and re-solved from rest over a fixed
  // 40-step window, so each frame is a pure function of phase
  const CR = 12, CC = 9, CN = CR * CC, CAPE_C = Math.cos(0.26), CAPE_S = Math.sin(0.26); // solved flat, drooping 15 degrees
  const capeRest = new Float64Array(CN * 3), cape = new Float64Array(CN * 3), capePrev = new Float64Array(CN * 3);
  const capeLinks = []; // [a, b, rest length]; row 0 is pinned, so it carries no weft links
  for (let n = 0; n < CN; n++) {
    const i = (n / CC) | 0, j = n % CC;
    capeRest[n * 3] = -0.28 - i * 0.095; capeRest[n * 3 + 1] = 0.02; capeRest[n * 3 + 2] = (j / (CC - 1) - 0.5) * (0.36 + i * 0.06);
  }
  for (let n = 0; n < CN; n++) {
    for (const b of [n + CC < CN ? n + CC : -1, n >= CC && n % CC < CC - 1 ? n + 1 : -1]) {
      if (b >= 0) capeLinks.push([n, b, Math.hypot(capeRest[n * 3] - capeRest[b * 3], capeRest[n * 3 + 2] - capeRest[b * 3 + 2])]);
    }
  }
  function solveCape(phase) {
    cape.set(capeRest); capePrev.set(capeRest);
    for (let step = 0; step < 40; step++) {
      const ph = phase - (40 - step) / 60;
      for (let n = CC; n < CN; n++) {
        const k = n * 3, i = (n / CC) | 0, j = n % CC;
        for (let a = 0; a < 3; a++) { const v = (cape[k + a] - capePrev[k + a]) * 0.96; capePrev[k + a] = cape[k + a]; cape[k + a] += v; }
        cape[k] -= 0.0015 + 0.0006 * Math.sin(ph * 2.3 + i * 0.6); // gusting wind
        cape[k + 1] += 0.0013 * Math.sin(ph * 3.1 - i * 0.9 + j * 0.35); // a travelling ripple
        cape[k + 2] += 0.0009 * Math.sin(ph * 1.7 + i * 0.5); // cross-wind
      }
      for (let it = 0; it < 4; it++) {
        for (const [a, b, rest] of capeLinks) {
          const ka = a * 3, kb = b * 3, dx = cape[kb] - cape[ka], dy = cape[kb + 1] - cape[ka + 1], dz = cape[kb + 2] - cape[ka + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6, f = ((d - rest) / d) * (a < CC ? 1 : 0.5);
          if (a >= CC) { cape[ka] += dx * f; cape[ka + 1] += dy * f; cape[ka + 2] += dz * f; }
          cape[kb] -= dx * f; cape[kb + 1] -= dy * f; cape[kb + 2] -= dz * f;
        }
      }
    }
  }
  function drawCape(cam, phase) {
    solveCape(phase);
    const P = [], quads = [];
    for (let n = 0; n < CN; n++) { // streams downwind off the rig's far shoulder: length drooping away, width upright, ripple toward the viewer
      const len = (cape[n * 3] + 0.28) * 0.8, rip = cape[n * 3 + 1] - 0.02;
      P.push(cam(-0.36 + len * CAPE_C, 0.05 + len * CAPE_S + cape[n * 3 + 2], -0.15 + rip));
    }
    for (let i = 0; i < CR - 1; i++) {
      for (let j = 0; j < CC - 1; j++) {
        const a = P[i * CC + j], b = P[i * CC + j + 1], c = P[(i + 1) * CC + j + 1], d = P[(i + 1) * CC + j], N = quadNormal(a, b, c, d);
        quads.push({ a, b, c, d, i, j, z: a[2] + b[2] + c[2] + d[2], under: N[2] > 0, shade: Math.abs(lit(N)) });
      }
    }
    quads.sort((p, q) => p.z - q.z);
    for (const { a, b, c, d, i, j, under, shade } of quads) {
      burinQuad(a, b, c, d, shade, under ? VERM : PLATE); // vermilion lining wherever the cloth turns its back
      pen(INK, 1.3); // selvedges and hem
      if (!j) line(a[0], a[1], d[0], d[1]);
      if (j === CC - 2) line(b[0], b[1], c[0], c[1]);
      if (i === CR - 2) { pen(INK, 1.3); line(d[0], d[1], c[0], c[1]); }
    }
  }

  // Wrist plus thumb and four fingers with three joints each = 16 joints, in hand units (y down)
  const handJoints = (pinch) => [
    [[-0.36, 0.14], [-0.52, -0.1], [-0.36 + pinch * 0.2, -0.3 + pinch * 0.06]],
    [[-0.19, -0.12], [-0.24, -0.48], [-0.22 + pinch * 0.06, -0.72 + pinch * 0.34]],
    [[0, -0.16], [0.01, -0.6], [0.02, -0.88]],
    [[0.18, -0.12], [0.22, -0.52], [0.25, -0.76]],
    [[0.33, -0.03], [0.4, -0.34], [0.45, -0.54]],
  ];
  const FINGER_W = [0.15, 0.125, 0.13, 0.12, 0.1]; // flesh widths, thumb to little finger
  function drawHand(hx, hy, hs, pinch) {
    const P = (j) => [hx + j[0] * hs, hy + j[1] * hs];
    const fingers = handJoints(pinch).map((f) => f.map(P)), wrist = P([0.04, 0.46]);
    const palm = [P([-0.2, 0.44]), fingers[0][0], fingers[1][0], fingers[2][0], fingers[3][0], fingers[4][0], P([0.3, 0.4])];
    const palmPath = () => { ctx.beginPath(); palm.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); };
    pen(cobalt(0.45), 0.75); // construction arcs swung from the wrist through each row of joints
    for (const r of [0.62, 1.02, 1.32]) { ctx.beginPath(); ctx.arc(wrist[0], wrist[1], r * hs, -2.7, -0.55); ctx.stroke(); }
    for (const [color, grow] of [[INK, 2.6], [PLATE, 0]]) { // flesh: every part stroked fat in ink, then again in paper, leaves one contour around their union
      ctx.lineCap = 'butt'; // the forearm is cut open at the sheet's edge of interest
      pen(color, hs * 0.44 + grow); line(wrist[0], wrist[1] - hs * 0.1, wrist[0] + hs * 0.03, wrist[1] + hs * 0.26);
      ctx.lineCap = 'round';
      palmPath(); ctx.fillStyle = color; ctx.fill(); pen(color, hs * 0.1 + grow); ctx.stroke();
      fingers.forEach((f, i) => { for (let k = 0; k < 2; k++) { pen(color, hs * FINGER_W[i] * (k ? 0.85 : 1) + grow); line(f[k][0], f[k][1], f[k + 1][0], f[k + 1][1]); } });
    }
    pen(INK, 0.6); // palm creases
    for (const [a, c, b] of [[[-0.27, 0.02], [-0.03, 0.1], [-0.04, 0.4]], [[-0.2, 0.03], [0.08, -0.03], [0.31, 0.1]]].map((q) => q.map(P))) {
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(c[0], c[1], b[0], b[1]); ctx.stroke();
    }
    fingers.forEach((f, i) => { // a form line down the shadow side of every phalanx
      for (let k = 0; k < 2; k++) {
        const a = f[k], dx = f[k + 1][0] - a[0], dy = f[k + 1][1] - a[1], o = (hs * FINGER_W[i] * 0.27) / (Math.hypot(dx, dy) || 1);
        line(a[0] + dx * 0.15 - dy * o, a[1] + dy * 0.15 + dx * o, a[0] + dx * 0.85 - dy * o, a[1] + dy * 0.85 + dx * o);
      }
    });
    pen(COB, 0.9); // the skeleton the camera tracks
    ctx.beginPath();
    for (const f of fingers) { seg(wrist, f[0]); ctx.lineTo(f[1][0], f[1][1]); ctx.lineTo(f[2][0], f[2][1]); }
    ctx.stroke();
    for (const j of [wrist, ...fingers.flat()]) { disc(j[0], j[1], Math.max(2.2, hs * 0.032)); ctx.fillStyle = PLATE; ctx.fill(); pen(COB, 1.1); ctx.stroke(); }
    const tip = [(fingers[0][2][0] + fingers[1][2][0]) / 2, (fingers[0][2][1] + fingers[1][2][1]) / 2];
    ctx.save(); ctx.setLineDash([3, 3]); pen(COB, 0.9); // pinch aperture
    disc(tip[0], tip[1], hs * (0.1 + 0.16 * (1 - pinch))); ctx.stroke();
    ctx.restore();
    return tip;
  }

  function drawAct2(w, h, t, phase) {
    if (globalThis.sakugraDrawAct2Rig === undefined && globalThis.SAKUGRA_ACT2_RIG === undefined && bootAct2Rig && typeof bootAct2Draw === 'function') {
      globalThis.SAKUGRA_ACT2_RIG = bootAct2Rig;
      globalThis.sakugraDrawAct2Rig = bootAct2Draw;
    }
    if (typeof globalThis.sakugraDrawAct2Rig === 'function' && globalThis.SAKUGRA_ACT2_RIG !== undefined) {
      const drawn = globalThis.sakugraDrawAct2Rig(ctx, w, h, t, phase, { env: act2Env, detail: act2Detail, tx: act2TX, ty: act2TY });
      if (drawn !== false) return drawn;
    }
    const pinch = 0.5 + 0.5 * Math.sin(t * Math.PI * 3 + phase * 1.4);
    const yaw = -1.05 + t * 0.6 + Math.sin(phase * 0.7) * 0.08; // a three-quarter turn
    const cam = camera(w * 0.38, h * 0.42, h * 0.34, yaw);
    drawTurntable(cam, yaw);
    drawCape(camera(w * 0.38, h * 0.42, h * 0.34, yaw + 0.75), phase + t * 5); // pinned so it streams square to the viewer mid-turn, never edge-on
    drawRig(cam, (1.12 * h * 0.34) / NV);
    const pole = cam(0, RIG_Y + 0.56, 0), top = cam(0, RIG_Y + 0.86, 0), tip = drawHand(w * 0.82, h * 0.47, h * 0.3, pinch);
    ctx.save(); ctx.setLineDash([2, 4]); pen(COB, 0.9); // mocap link: the pinch point drives the rig's axis
    line(pole[0], pole[1], top[0], top[1]); line(tip[0], tip[1], top[0], top[1]);
    ctx.restore();
    disc(top[0], top[1], 2.4); ctx.fillStyle = PLATE; ctx.fill(); pen(COB, 1.1); ctx.stroke();
    const deg = Math.round((((yaw * 180) / Math.PI) % 360 + 360) % 360);
    pill(`RIG · ${NV} PARALLELS · YAW ${String(deg).padStart(3, '0')}°`, 8, 16, 'l', COB); // one callout per corner: nothing to collide with
    pill(`PINCH ${pinch.toFixed(2)}`, w - 8, 16, 'r', COB);
    pill('VERLET CAPE · 12 × 9', 8, h - 16, 'l', COB);
    pill('HEROHAND · 16 JOINTS', w - 8, h - 16, 'r', COB);
  }

  // ---- Act III: four proof pulls of the F06 plate, drawn into one print by a brass registration bar
  const PASSES = ['1 · BASE TONE', '2 · NORMALS', '3 · EMISSION', '4 · PART ID'];
  const PART_IDS = [[-0.06, -0.26], [0.21, -0.11], [0.26, 0.17], [-0.2, 0.02], [-0.2, 0.3]]; // feathers, body, sun, far wing, tail
  // Visitor controls. 'auto' + detail 55 is the rest state and paints exactly the pre-control plate (hash-stable).
  let act3Pass = 'auto', act3Detail = 55;
  const EXPLODED = { 1: '1 · BASE TONE', 2: '2 · 3D NORMALS & SHADOW', 3: '3 · CLOTH & KEYPOSE', 4: '4 · CARTRIDGE PRINT' };
  const act3Lo = () => Math.min(1, act3Detail / 55); // exactly 1 at rest
  // Burin key pull: one clean pull at detail 55; below it the line lifts, above it three offset pulls swell it
  function burin(x, y, w, h, tint) {
    ink('key', x, y, w, h, act3Lo(), tint);
    const hi = Math.max(0, (act3Detail - 55) / 45) * 0.6;
    for (let k = 1; k <= 3; k++) ink('key', x + k * 0.6, y + k * 0.4, w, h, hi, tint);
  }
  const act3Print = (x, y, w, h) => { ink('cobalt', x, y, w, h, 0.35); overprint(() => ink('vermilion', x, y, w, h, 1 - 0.6 * (1 - act3Lo()))); burin(x, y, w, h); };
  function hemisphere(bx, by, br) { // reference hemisphere for the normals pass
    const grad = ctx.createLinearGradient(bx - br, by - br, bx + br, by + br);
    grad.addColorStop(0.15, VERM); grad.addColorStop(0.85, COB);
    disc(bx, by, br + 3); ctx.fillStyle = PLATE; ctx.fill();
    disc(bx, by, br); ctx.fillStyle = grad; ctx.fill();
    pen(PLATE, 0.75);
    for (const e of [0.38, 0.76]) { ctx.beginPath(); ctx.ellipse(bx, by, br * e, br, 0, 0, TAU); ctx.ellipse(bx, by, br, br * e, 0, 0, TAU); ctx.stroke(); }
    disc(bx, by, br); pen(INK, 1); ctx.stroke(); line(bx - br * 0.3, by - br * 0.3, bx - br * 1.25, by - br * 1.25); // its normal
  }
  function partIds(x, y, w, h) { // numbered part-ID pins on the burin keylines
    const B = birdXY(x, y, w, h), r = PW < 440 ? 5.5 : 7;
    ctx.font = `700 ${r + 2.5}px ui-monospace, Menlo, Consolas, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    PART_IDS.forEach((p, i) => { const q = B(p[0], p[1]); disc(q[0], q[1], r); ctx.fillStyle = COB; ctx.fill(); ctx.fillStyle = PLATE; ctx.fillText(String(i + 1), q[0], q[1] + 0.5); });
  }
  // One pass peeled out of the stack and shown full-plate
  function drawExploded(w, h) {
    if (act3Pass === '1') { ink('cobalt', 0, 0, w, h); overprint(() => ink('vermilion', 0, 0, w, h, 1 - 0.6 * (1 - act3Lo()))); }
    else if (act3Pass === '2') { ink('cobalt', w * 0.012, h * 0.018, w, h, 0.3); burin(0, 0, w, h, 'facing'); hemisphere(w * 0.19, h * 0.66, h * 0.15); } // cast shadow under the facing-tinted key
    else if (act3Pass === '3') {
      burin(0, 0, w, h);
      const B = birdXY(0, 0, w, h);
      ctx.save(); ctx.setLineDash([2, 4]); pen(COB, 0.9); ctx.beginPath(); // keypose chain through the part pins
      PART_IDS.forEach((p, i) => { const q = B(p[0], p[1]); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
      ctx.stroke(); ctx.restore();
      partIds(0, 0, w, h);
    } else act3Print(0, 0, w, h);
    pill(EXPLODED[act3Pass], 8, 16, 'l', INK);
    pill(`DETAIL ${act3Detail}`, w - 8, 16, 'r', COB);
  }
  function drawAct3(w, h, t) {
    if (act3Pass !== 'auto') return drawExploded(w, h);
    const hw = snap(w / 2), hh = snap(h / 2);
    const wipe = snap(-30 + (w + 60) * smooth(clamp01((t - 0.3) / 0.62))); // the bar starts and ends off the plate, after the four labelled passes have had their moment
    ctx.save();
    ctx.beginPath(); ctx.rect(wipe, 0, w - wipe, h); ctx.clip();
    ink('cobalt', 0, 0, hw, hh); overprint(() => ink('vermilion', 0, 0, hw, hh)); // 1 base tone: the two flat tone drums
    burin(hw, 0, hw, hh, 'facing'); // 2 normals: the key line re-inked by which way the surface faces
    hemisphere(hw * 1.19, hh * 0.66, hh * 0.15);
    ctx.fillStyle = INK; ctx.fillRect(0, hh, hw, h - hh); ink('vermilion', 0, hh, hw, hh); // 3 emission: the vermilion mask on black
    burin(hw, hh, hw, hh); // 4 part ID: burin keylines, numbered
    partIds(hw, hh, hw, hh);
    pen(INK, 1); line(hw, 0, hw, h); line(0, hh, w, hh);
    ctx.restore();
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, wipe, h); ctx.clip();
    act3Print(0, 0, w, h);
    ctx.restore();
    // pass labels fade out whole before the bar reaches them, so no pill is ever cut by the wipe
    PASSES.forEach((p, q) => { const x = (q & 1) * hw + 8; pill(p, x, (q >> 1) * hh + 16, 'l', INK, clamp01((x - wipe - 6) / 24)); });
    pill('PRINT · 3 DRUMS', w * 0.09, h * 0.865, 'l', INK, clamp01((wipe - w * 0.5) / (w * 0.08)));
    const brass = ctx.createLinearGradient(wipe - 3, 0, wipe + 3, 0);
    brass.addColorStop(0, '#8C6A2E'); brass.addColorStop(0.5, '#E6C77E'); brass.addColorStop(1, '#8C6A2E');
    ctx.fillStyle = brass; ctx.fillRect(wipe - 3, 0, 6, h);
    pen(INK, 0.5); line(wipe - 3, 0, wipe - 3, h); line(wipe + 3, 0, wipe + 3, h);
    for (const y of [h * 0.08, h * 0.92]) { // vermilion registration targets riding the bar
      disc(wipe, y, 6); ctx.fillStyle = PLATE; ctx.fill(); pen(VERM, 1.2); ctx.stroke();
      line(wipe - 10, y, wipe + 10, y); line(wipe, y - 10, wipe, y + 10);
    }
  }

  // ---- Act IV light-table. The baked showcase print is an <img> under the canvas; the canvas mats it, leaves the
  // aperture transparent, carries the torch over it and stamps a proof of the live kernel in the mat, so hashes never wait on an image.
  const AP_X = 0.08, AP_Y = 0.05, AP_S = 0.84; // aperture in plate fractions; .plate-art in styles.css must match
  function drawLightTable(c, w, h, compact) {
    const ax = snap(w * AP_X), ay = snap(h * AP_Y), aw = snap(w * AP_S), ah = snap(h * AP_S);
    const tx = ax + (torchX * 0.5 + 0.5) * aw, ty = ay + (torchY * 0.5 + 0.5) * ah;
    const beam = Math.min(1, Math.hypot(torchX, torchY) * 4); // fades in as the torch leaves centre; exactly 0 at rest
    c.clearRect(ax, ay, aw, ah);
    if (beam) { // shadow falls off away from the torch, under a warm beam
      c.save();
      c.beginPath(); c.rect(ax, ay, aw, ah); c.clip();
      let g = c.createRadialGradient(tx, ty, aw * 0.1, tx, ty, aw * 0.8);
      g.addColorStop(0, 'rgba(14,10,6,0)'); g.addColorStop(1, `rgba(14,10,6,${(0.6 * beam).toFixed(3)})`);
      c.fillStyle = g; c.fillRect(ax, ay, aw, ah);
      g = c.createRadialGradient(tx, ty, 0, tx, ty, aw * 0.28);
      g.addColorStop(0, `rgba(255,208,138,${(0.36 * beam).toFixed(3)})`); g.addColorStop(1, 'rgba(255,208,138,0)');
      c.fillStyle = g; c.fillRect(ax, ay, aw, ah);
      c.restore();
    }

    c.lineWidth = 1; // mat: key hairline on the aperture, a bevel line outside it, crop ticks at the corners
    c.strokeStyle = 'rgba(18,16,14,0.3)'; c.strokeRect(ax - 4.5, ay - 4.5, aw + 9, ah + 9);
    c.strokeStyle = INK; c.strokeRect(ax - 0.5, ay - 0.5, aw + 1, ah + 1);
    c.beginPath();
    for (const [x, sx] of [[ax - 0.5, -1], [ax + aw + 0.5, 1]]) {
      for (const [y, sy] of [[ay - 0.5, -1], [ay + ah + 0.5, 1]]) {
        c.moveTo(x + sx * 7, y); c.lineTo(x + sx * 12, y);
        c.moveTo(x, y + sy * 7); c.lineTo(x, y + sy * 12);
      }
    }
    c.stroke();

    // Printer's burin loupe: a 2.2x circle of the actual loaded .plate-art print under the pointer. Never at rest
    // (beam === 0), so setTorch(0, 0) hashes never wait on an image.
    const art = beam && c.canvas.parentElement ? c.canvas.parentElement.querySelector('.plate-art') : null;
    if (art && art.complete && art.naturalWidth > 1) {
      const r = compact ? 22 : 30, nw = art.naturalWidth, nh = art.naturalHeight;
      const s = Math.max(aw / nw, ah / nh), ox = ax + (aw - nw * s) / 2, oy = ay + (ah - nh * s) / 2, m = s * 2.2;
      c.save();
      c.beginPath(); c.arc(tx, ty, r, 0, TAU); c.clip();
      c.imageSmoothingEnabled = true;
      c.drawImage(art, tx - ((tx - ox) / s) * m, ty - ((ty - oy) / s) * m, nw * m, nh * m);
      const rim = c.createLinearGradient(tx - r, ty - r, tx + r, ty + r); // warm raking light catches the upper-left lip
      rim.addColorStop(0, 'rgba(255,208,138,0.9)'); rim.addColorStop(0.5, 'rgba(255,208,138,0)'); rim.addColorStop(1, 'rgba(14,10,6,0.55)');
      c.lineWidth = 4; c.strokeStyle = rim; c.stroke();
      c.restore();
      c.lineWidth = 1;
      for (const [rr, col] of [[r + 0.5, INK], [r + 1.5, PLATE]]) { c.strokeStyle = col; c.beginPath(); c.arc(tx, ty, rr, 0, TAU); c.stroke(); }
      c.strokeStyle = INK; c.beginPath(); // crosshair ticks on the inner rim
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(tx + dx * (r - 6), ty + dy * (r - 6)); c.lineTo(tx + dx * (r - 2), ty + dy * (r - 2)); }
      c.stroke();
    }

    const cy = ay + ah + (compact ? 20 : 24); // catalogue caption
    c.font = MONO(compact ? 9 : 11); c.fillStyle = INK;
    c.textAlign = 'right';
    c.fillText('0 AI PIXELS', ax + aw, cy);
    c.textAlign = 'start';

    // 5-chip ink-ramp + registration stamp in the bottom mat, left of '0 AI PIXELS': the selected cartridge's ramp over
    // an accent hairline, with vernier ticks at the torch, so the canvas hash tracks both the cartridge and the torch.
    const cart = selectedCartridge;
    const lw = compact ? 30 : 40, lh = compact ? 10 : 12, cw = lw / 5;
    const lx = snap(ax + aw - c.measureText('0 AI PIXELS').width - 10 - lw), ly = snap(cy - (compact ? 3 : 4) - lh / 2);
    cart.ramp.forEach((hex, i) => { c.fillStyle = `#${hex}`; c.fillRect(lx + i * cw, ly, cw, lh); });
    c.fillStyle = `#${cart.accent}`; c.fillRect(lx, ly + lh + 2, lw, 1);
    c.lineWidth = 1; c.strokeStyle = INK; c.strokeRect(lx - 0.5, ly - 0.5, lw + 1, lh + 1);
    const vx = snap(lx + (torchX * 0.5 + 0.5) * lw) + 0.5, vy = snap(ly + (torchY * 0.5 + 0.5) * lh) + 0.5;
    c.beginPath(); c.moveTo(vx, ly - 4); c.lineTo(vx, ly - 1); c.moveTo(lx + lw + 1, vy); c.lineTo(lx + lw + 4, vy); c.stroke();
    c.fillStyle = INK;
    c.fillText(`${cart.code} · ${(compact ? cart.kernel : cart.title).toUpperCase()}`, ax, cy, lx - ax - 10);
  }

  function renderMobilePreview() {
    if (!mobileCtx || mobileCanvas.offsetParent === null) return;
    const rect = mobileCanvas.getBoundingClientRect();
    const mw = Math.max(200, Math.round(rect.width)), mh = Math.max(150, Math.round(rect.height));
    if (mobileCanvas.width !== Math.round(mw * dpr) || mobileCanvas.height !== Math.round(mh * dpr)) {
      mobileCanvas.width = Math.round(mw * dpr);
      mobileCanvas.height = Math.round(mh * dpr);
    }
    mobileCtx.save();
    mobileCtx.scale(dpr, dpr);
    mobileCtx.fillStyle = PLATE;
    mobileCtx.fillRect(0, 0, mw, mh);
    drawLightTable(mobileCtx, mw, mh, true);
    mobileCtx.restore();
  }

  // ---- Act V: the printer's proof sheet of the three outputs: a web page, an 8-heading sprite sheet, a 60fps film
  const craneVerts = (flap) => {
    const wy = 0.12 + 0.55 * flap;
    return [
      [0.28, 0, 0], [-0.28, 0, 0], [0, -0.22, 0], [0, 0.16, 0], // 0 chest, 1 rump, 2 keel, 3 ridge
      [0, -0.03, 0.11], [0, -0.03, -0.11], // 4, 5 flanks
      [0.64, 0.62, 0], [0.9, 0.44, 0], [0.553, 0.471, 0], // 6 neck top, 7 beak, 8 throat
      [-0.74, 0.7, 0], // 9 tail tip
      [0.02, wy, 1.05], [0.02, wy, -1.05], // 10, 11 wing tips
      [0.1, 0.1, 0.05], [0.1, 0.1, -0.05], [-0.1, 0.1, 0.05], [-0.1, 0.1, -0.05], // 12..15 neck and tail roots
    ];
  };
  const CRANE_FACETS = [
    [3, 10, 0], [3, 10, 1], [3, 11, 0], [3, 11, 1], // wings: ridge -> tip
    [0, 2, 4], [1, 2, 4], [0, 2, 5], [1, 2, 5], // belly
    [0, 6, 12], [0, 6, 13], [8, 7, 6], // neck leaves and head
    [1, 9, 14], [1, 9, 15], // tail
  ];
  // Origami crane as a two-ink silhouette: each facet falls to key ink, cobalt or bare paper by how it faces the light
  function drawCrane(cam, flap) {
    const V = craneVerts(flap).map((v) => cam(v[0], v[1], v[2]));
    const facets = CRANE_FACETS.map((f) => {
      const a = V[f[0]], b = V[f[1]], c = V[f[2]];
      return { a, b, c, z: a[2] + b[2] + c[2], shade: Math.abs(lit(quadNormal(a, b, c, a))) };
    }).sort((p, q) => p.z - q.z);
    for (const f of facets) {
      ctx.beginPath(); seg(f.a, f.b); ctx.lineTo(f.c[0], f.c[1]); ctx.closePath();
      ctx.fillStyle = f.shade < 0.36 ? INK : f.shade < 0.68 ? COB : PLATE; ctx.fill();
      pen(INK, 0.6); ctx.stroke();
    }
  }
  function drawAct5(w, h, phase) {
    const m = snap(w * 0.05), top = snap(h * 0.12), W = snap(w * 0.41), H = snap(h * 0.43);
    const bar = (x, y, bw, bh, color = INK, round) => { // a block of the miniature page, in fractions of its frame
      ctx.fillStyle = color;
      ctx.beginPath();
      if (round && ctx.roundRect) ctx.roundRect(m + W * x, top + H * y, W * bw, H * bh, H * bh); else ctx.rect(m + W * x, top + H * y, W * bw, Math.max(1, H * bh));
      ctx.fill();
    };

    pill('WEB · STATIC HTML', m, top - 13, 'l'); // web: this page in miniature, its hero pulled from the same three drums
    pen('rgba(18,16,14,0.3)', 0.75); line(m, top + H * 0.13, m + W, top + H * 0.13); line(m + W * 0.06, top + H * 0.82, m + W * 0.94, top + H * 0.82);
    disc(m + W * 0.08, top + H * 0.065, H * 0.036); pen(INK, 0.75); ctx.stroke();
    overprint(() => { ctx.fillStyle = VERM; disc(m + W * 0.08, top + H * 0.065, H * 0.02); ctx.fill(); });
    bar(0.13, 0.05, 0.15, 0.03); bar(0.75, 0.035, 0.2, 0.06, INK, true); // nav: seal, wordmark, call to action
    overprint(() => bar(0.06, 0.25, 0.05, 0.012, VERM)); bar(0.13, 0.244, 0.2, 0.022, 'rgba(18,16,14,0.5)'); // eyebrow
    bar(0.06, 0.32, 0.36, 0.055); bar(0.06, 0.41, 0.28, 0.055); // headline
    for (const [y, len] of [[0.53, 0.36], [0.58, 0.36], [0.63, 0.22]]) bar(0.06, y, len, 0.008, 'rgba(18,16,14,0.5)');
    overprint(() => bar(0.06, 0.69, 0.19, 0.08, VERM, true));
    bar(0.28, 0.725, 0.12, 0.012);
    const pw = snap(W * 0.47), ph = snap(pw * 0.75);
    printF06(snap(m + W * 0.48), snap(top + H * 0.2), pw, ph);
    ctx.font = `${Math.max(7, H * 0.09).toFixed(1)}px Georgia, serif`; ctx.fillStyle = INK; // colophon figures
    ['0', '$0', '33'].forEach((s, i) => ctx.fillText(s, m + W * (0.06 + 0.32 * i), top + H * 0.95));
    pen(INK, 1); ctx.strokeRect(m, top, W, H);

    const sx = snap(m + W + w * 0.04), sw = w - m - sx, cw = sw / 4, ch = H / 2; // sprites: the rig turned through eight headings
    pill('8-DIR SPRITES · 000–315°', sx, top - 13, 'l');
    for (let k = 0; k < 8; k++) {
      const x = sx + (k % 4) * cw, y = top + (k >> 2) * ch;
      pen(cobalt(0.45), 0.6); ctx.beginPath(); ctx.ellipse(x + cw / 2, y + ch * 0.66, cw * 0.32, cw * 0.1, 0, 0, TAU); ctx.stroke();
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, cw, ch); ctx.clip();
      drawCrane(camera(x + cw / 2, y + ch * 0.5, Math.min(cw * 0.4, ch * 0.36), (k * Math.PI) / 4 + 0.3), 0.85); // wings up: the clearest silhouette
      ctx.restore();
      label(`${String(k * 45).padStart(3, '0')}°`, x + 3, y + ch - 4, '#4A4640', 8);
    }
    pen(INK, 0.6); line(sx, top + ch, sx + sw, top + ch);
    for (let k = 1; k < 4; k++) line(sx + k * cw, top, sx + k * cw, top + H);
    pen(INK, 1); ctx.strokeRect(sx, top, sw, H);

    const fy = snap(top + H + h * 0.115), fh = snap(h * 0.25), fw = w - 2 * m, sp = fh * 0.14; // film: a sprocketed strip read in the dark
    const frame = Math.floor(phase * 60), f0 = Math.floor(phase * 8), hx = m + ((phase * 0.2) % 1) * fw, ry = fy + fh + 5;
    pill('60 FPS CINEMA', m, fy - 13, 'l');
    pill(`TC 00:00:${String(Math.floor(frame / 60) % 60).padStart(2, '0')}:${String(frame % 60).padStart(2, '0')}`, w - m, fy - 13, 'r');
    ctx.fillStyle = INK; ctx.fillRect(m, fy, fw, fh);
    ctx.fillStyle = PLATE;
    for (let k = 0; k < 36; k++) { const x = m + ((k + 0.5) * fw) / 36 - 2.5; ctx.fillRect(x, fy + sp / 2 - 1.75, 5, 3.5); ctx.fillRect(x, fy + fh - sp / 2 - 1.75, 5, 3.5); }
    for (let k = 0; k < 6; k++) {
      const x = m + (k * fw) / 6 + 2.5, y = fy + sp + 1, fcw = fw / 6 - 5, fch = fh - 2 * sp - 2, gate = hx >= x - 2.5 && hx < x + fcw + 2.5;
      ctx.save();
      if (gate) { ctx.shadowColor = 'rgba(255,208,138,0.9)'; ctx.shadowBlur = 12; } // the frame in the gate glows
      ctx.fillStyle = gate ? '#FFFDF8' : PLATE; ctx.fillRect(x, y, fcw, fch);
      ctx.restore();
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, fcw, fch); ctx.clip();
      overprint(() => { ctx.fillStyle = VERM; disc(x + fcw * 0.6, y + fch * 0.46, fch * 0.3); ctx.fill(); });
      drawCrane(camera(x + fcw / 2, y + fch * 0.56, fch * 0.38, 0.55), 0.5 + 0.5 * Math.sin((f0 + k) * 0.8));
      if (!gate) { ctx.fillStyle = 'rgba(18,16,14,0.12)'; ctx.fillRect(x, y, fcw, fch); } // the others sit back in the dark
      ctx.restore();
    }
    pen(INK, 0.6); // frame ruler: sixty ticks to the second
    ctx.beginPath();
    for (let k = 0; k <= 60; k++) { const x = m + (k * fw) / 60; ctx.moveTo(x, ry); ctx.lineTo(x, ry + (k % 10 ? 2.5 : 6)); }
    ctx.stroke();
    pen(VERM, 1.5); line(hx, fy, hx, ry + 6); // playhead
    ctx.fillStyle = VERM; ctx.beginPath(); ctx.moveTo(hx - 4, ry + 12); ctx.lineTo(hx + 4, ry + 12); ctx.lineTo(hx, ry + 6); ctx.fill();
  }

  // ---- Stage
  function syncCanvasSize() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || 480)), h = Math.max(180, Math.round(rect.height || 360));
    dpr = Math.min(2, Math.max(1, Math.round((window.devicePixelRatio || 1) * 100) / 100)); // capped at 2 for the 60fps phone budget
    if (w !== cssW || h !== cssH || canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      cssW = w;
      cssH = h;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
  }

  // flick-scrolling slips the vermilion drum by at most 2px along the scroll; at rest regY is exactly 0
  function slipDrum() {
    regY = 2 * clamp01((Math.abs(uScrollVel) - 0.004) / 0.06) * Math.sign(uScrollVel);
    inkLive = regY !== 0;
  }
  // Act III readout: the plate's bare-paper share, sampled at 48x36 (DOM only, never touches the plate pixels)
  const act3Readout = $('[data-act3-readout]'), probe = document.createElement('canvas');
  probe.width = 48; probe.height = 36;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });
  function readAct3(cv) {
    if (!act3Readout || !probeCtx) return;
    probeCtx.drawImage(cv, 0, 0, 48, 36);
    const px = probeCtx.getImageData(0, 0, 48, 36).data;
    let paper = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] > 228 && px[i + 1] > 224 && px[i + 2] > 216) paper++;
    const neg = Math.round((paper * 100) / (48 * 36));
    const text = `Detail ${act3Detail} · Register ±${Math.abs(regY).toFixed(1)} px · Negative space ${neg}% ${neg >= 22 ? '≥' : '<'} 22%`;
    if (act3Readout.textContent !== text) act3Readout.textContent = text;
    act3Readout.toggleAttribute('data-tight', neg < 22);
  }
  // One act onto the current ctx, already scaled to CSS px and cleared to plate paper
  function paintAct(act, t, w, h) {
    PW = w;
    ctx.lineCap = ctx.lineJoin = 'round';
    if (act === 0) drawAct1(w, h, t);
    else if (act === 1) drawAct2(w, h, t, animPhase);
    else if (act === 2) { drawAct3(w, h, t); readAct3(ctx.canvas); }
    else if (act === 4) drawAct5(w, h, animPhase);
    else {
      drawLightTable(ctx, w, h, false);
      pen(INK, 0.75); line(w - 28, 20, w - 12, 20); line(w - 20, 12, w - 20, 28); // registration target
      overprint(() => { pen(VERM, 1); ctx.beginPath(); ctx.arc(w - 20, 20, 4.5, 0, TAU); ctx.stroke(); });
    }
  }

  // Below 1024px (the CSS breakpoint) the stage is not shown. Each act's inline plate draws itself instead, its
  // progress read from where it sits on screen: 0 as it enters at the foot, 1 once it has risen to the upper third.
  const wide = window.matchMedia('(min-width: 1024px)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const actPlates = Array.from(document.querySelectorAll('canvas[data-act-plate]'), (cv) => ({ cv, g: cv.getContext('2d'), act: Number(cv.dataset.actPlate), t: -1, reg: 0 }));
  const navEl = $('.nav');
  // Mobile URL bars grow/shrink innerHeight by up to ~120px mid-scroll; reading progress off the raw value makes every
  // plate and the act index jump. Only a width change (rotation) or a >= 120px change (keyboard, split view) counts.
  let vhStable = window.innerHeight, vwStable = window.innerWidth;
  function stableVh() {
    const h = window.innerHeight, w = window.innerWidth;
    if (w !== vwStable || Math.abs(h - vhStable) >= 120) { vhStable = h; vwStable = w; }
    return vhStable;
  }
  function renderActPlates() {
    const vh = stableVh(), navH = navEl ? navEl.offsetHeight : 0;
    slipDrum();
    for (const pl of actPlates) {
      const r = pl.cv.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > window.innerHeight) continue; // cull on the real viewport
      const from = vh - r.height - 20, to = navH + 20; // top edge when the plate has just fully entered, and when it reaches the header
      const t = clamp01((from - r.top) / Math.max(vh * 0.3, from - to)), w = Math.round(r.width), h = Math.round(r.height);
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr), sized = pl.cv.width === pw && pl.cv.height === ph;
      const live = !reducedMotion && (pl.act === 1 || pl.act === 4); // Acts II and V carry live motion
      if (sized && !live && t === pl.t && regY === pl.reg) continue;
      if (!sized) { pl.cv.width = pw; pl.cv.height = ph; }
      pl.t = t; pl.reg = regY;
      ctx = pl.g;
      if (ctx.reset) ctx.reset();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = PLATE;
      ctx.fillRect(0, 0, w, h);
      paintAct(pl.act, t, w, h);
    }
    ctx = stageCtx;
  }
  for (const im of Object.values(DRUMS)) { // a drum that lands after first paint re-inks every plate
    if (im && !im.complete) im.addEventListener('load', () => { for (const pl of actPlates) pl.t = -1; renderStage(); });
  }

  function renderStage() {
    syncCanvasSize();
    const p = clamp01(smoothProgress), act = actOf(p), t = clamp01(p * 5 - act), w = cssW, h = cssH;
    slipDrum();

    // reset() drops every earlier frame still queued for raster. Without it, back-to-back renders with no vsync between
    // them (scrub, jump links, cartridge taps) pile up and Chromium rasterises ~20 dead frames in one 90-410 ms flush.
    // Every frame repaints the full plate, so nothing visible is lost. Older engines without reset() keep the old path.
    if (ctx.reset) ctx.reset(); else ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PLATE;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(dpr, dpr);
    paintAct(act, t, w, h);
    ctx.restore();

    if (act !== shownAct) {
      shownAct = act;
      if (actChip) actChip.textContent = ACT_META[act].chip;
      if (actTitle) actTitle.textContent = ACT_META[act].title;
      if (stageHint) stageHint.classList.toggle('on', act === 3);
      if (act >= 2) hydrateArt(); // a scrub or drag can reach Act III/IV without scrolling past the observed chapters
      if (stageArt) stageArt.hidden = act < 2; // lazy art starts loading one act early; the opaque canvas covers it until Act IV
      canvas.style.cursor = act === 3 ? 'crosshair' : '';
    }
    const permille = String(Math.round(p * 1000));
    if (scrubInput && document.activeElement !== scrubInput && scrubInput.value !== permille) scrubInput.value = permille;
    if (scrubPct) { const pct = `${Math.round(p * 100)}%`; if (scrubPct.textContent !== pct) scrubPct.textContent = pct; }
  }

  // Each act owns one fifth of progress however tall its chapter is. A chapter becomes current when its top crosses
  // the reading line, which never sits above where an #act-N jump lands that top (its scroll-margin).
  function computeScrollProgress() {
    if (!chapters.length) return 0;
    const navH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-h')) || 0;
    const land = parseFloat(getComputedStyle(chapters[0]).scrollMarginTop) || 0;
    const trigger = Math.max(navH + (stableVh() - navH) * 0.35, land + 40);
    let idx = 0, localT = 0;
    chapters.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (r.top <= trigger) { idx = i; localT = clamp01((trigger - r.top) / Math.max(1, r.height)); }
    });
    return clamp01((idx + Math.min(localT, 0.999)) / chapters.length);
  }

  window.addEventListener('scroll', () => {
    manualScrubOverride = false;
    targetProgress = computeScrollProgress();
  }, { passive: true });
  window.addEventListener('resize', () => {
    if (!manualScrubOverride) targetProgress = computeScrollProgress();
    renderStage();
    renderMobilePreview();
  });
  if (scrubInput) {
    scrubInput.addEventListener('input', () => {
      manualScrubOverride = true;
      targetProgress = smoothProgress = clamp01(Number(scrubInput.value) / 1000);
      renderStage();
    });
  }

  // Act III exploded pass + detail: repaint the stage (pinned to Act III) or the inline Act III plate on every input
  const act3PassEl = $('[data-act3-pass]'), act3DetailEl = $('[data-act3-detail]');
  function onAct3Input() {
    const v = act3PassEl ? act3PassEl.value : 'auto';
    act3Pass = Object.hasOwn(EXPLODED, v) ? v : 'auto';
    act3Detail = act3DetailEl ? Math.max(0, Math.min(100, Math.round(Number(act3DetailEl.value) || 0))) : 55;
    for (const pl of actPlates) if (pl.act === 2) pl.t = -1;
    if (!wide.matches) { renderActPlates(); return; }
    if (actOf(smoothProgress) !== 2) { targetProgress = smoothProgress = 0.5; manualScrubOverride = true; }
    renderStage();
  }
  for (const el of [act3PassEl, act3DetailEl]) if (el) el.addEventListener('input', onAct3Input);

  // Act II environment pills + detail scrub + raking-torch pointer aim
  const act2EnvBtns = Array.from(document.querySelectorAll('[data-act2-env]')), act2DetailEl = $('[data-act2-detail]');
  function flushAct2() {
    for (const pl of actPlates) if (pl.act === 1) pl.t = -1;
    if (!wide.matches) { renderActPlates(); return; }
    if (actOf(smoothProgress) !== 1) { targetProgress = smoothProgress = 0.3; manualScrubOverride = true; }
    renderStage();
  }
  for (const btn of act2EnvBtns) {
    btn.addEventListener('click', () => {
      act2Env = btn.dataset.act2Env || 'dry_rag';
      for (const b of act2EnvBtns) b.setAttribute('aria-pressed', String(b === btn));
      flushAct2();
    });
  }
  if (act2DetailEl) {
    act2DetailEl.addEventListener('input', () => {
      act2Detail = Math.max(0, Math.min(100, Math.round(Number(act2DetailEl.value) || 0)));
      flushAct2();
    });
  }
  function aimAct2Torch(e) {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width || !r.height) return;
    act2TX = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
    act2TY = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
  }
  for (const pl of actPlates) {
    if (pl.act === 1) pl.cv.addEventListener('pointermove', (e) => { if (act2Env === 'raking_torch') aimAct2Torch(e); });
  }

  // Act IV: a mouse or finger over either live plate aims the torch (no sensor permissions); elsewhere a drag scrubs
  const inTorchAct = () => actOf(smoothProgress) === 3;
  let dragStartX = null, dragStartP = 0;
  function aimTorch(e) {
    const r = e.currentTarget.getBoundingClientRect();
    torchTX = Math.max(-1, Math.min(1, (((e.clientX - r.left) / Math.max(1, r.width) - AP_X) / AP_S) * 2 - 1)); // aperture-relative: the compass sits under the pointer
    torchTY = Math.max(-1, Math.min(1, (((e.clientY - r.top) / Math.max(1, r.height) - AP_Y) / AP_S) * 2 - 1));
  }
  const dropTorch = () => { torchTX = 0; torchTY = 0; };
  canvas.addEventListener('pointermove', (e) => {
    if (dragStartX !== null) return;
    if (inTorchAct()) aimTorch(e);
    else if (actOf(smoothProgress) === 1 && act2Env === 'raking_torch') aimAct2Torch(e);
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (inTorchAct()) { aimTorch(e); return; }
    dragStartX = e.clientX;
    dragStartP = smoothProgress;
    manualScrubOverride = true;
  });
  for (const cv of [canvas, mobileCanvas]) {
    if (!cv) continue;
    cv.addEventListener('pointerleave', dropTorch);
    cv.addEventListener('pointercancel', dropTorch);
  }
  if (mobileCanvas) {
    mobileCanvas.addEventListener('pointerdown', aimTorch);
    mobileCanvas.addEventListener('pointermove', aimTorch);
  }
  window.addEventListener('pointermove', (e) => {
    if (dragStartX !== null) targetProgress = clamp01(dragStartP + (e.clientX - dragStartX) / Math.max(180, cssW));
  });
  window.addEventListener('pointerup', () => { dragStartX = null; });

  // Viewport visibility gate: skip idle 60-144 fps stage redraws once the sticky stage canvas leaves the viewport
  let storyInView = true;
  const visTarget = canvas || $('#story');
  if (visTarget && typeof IntersectionObserver === 'function') {
    new IntersectionObserver((entries) => {
      storyInView = entries.some((entry) => entry.isIntersecting);
    }, { rootMargin: '0px' }).observe(visTarget);
  }

  // rAF loop at the display's refresh rate: redraws only when something moved
  let fpsFrames = 0, fpsSince = 0, lastNow = 0;
  function tick(now) {
    // Real elapsed time, so a 120/144 Hz screen plays Acts II and V at true speed; clamped so a background tab
    // or a long frame resumes the cape and the film strip instead of leaping ahead.
    const dt = lastNow ? Math.min(0.1, Math.max(0, (now - lastNow) / 1000)) : 1 / 60;
    lastNow = now;
    if (fpsEl && ++fpsFrames && now - fpsSince >= 1000) {
      if (fpsSince) fpsEl.textContent = `${Math.round((fpsFrames * 1000) / (now - fpsSince))} fps`;
      fpsFrames = 0;
      fpsSince = now;
    }
    if (!reducedMotion) animPhase += dt;
    const sy = window.scrollY;
    if (!reducedMotion) uScrollVel += ((sy - lastScrollY) / Math.max(1, stableVh()) - uScrollVel) * 0.2;
    lastScrollY = sy;
    if (Math.abs(uScrollVel) < 0.0008) uScrollVel = 0;
    let dirty = uScrollVel !== 0 || inkLive;

    if (torchX !== torchTX || torchY !== torchTY) {
      const ease = reducedMotion ? 1 : 0.25;
      torchX += (torchTX - torchX) * ease;
      torchY += (torchTY - torchY) * ease;
      if (Math.abs(torchTX - torchX) + Math.abs(torchTY - torchY) < 0.002) { torchX = torchTX; torchY = torchTY; }
      relightAll();
      renderKernel();
      dirty = true;
    }

    const delta = targetProgress - smoothProgress, act = actOf(smoothProgress);
    if (Math.abs(delta) > 0.0004) {
      smoothProgress += delta * 0.22;
      dirty = true;
    } else if (!reducedMotion && (act === 1 || act === 4) && (storyInView || manualScrubOverride)) {
      dirty = true; // Acts II and V carry live motion while visible
    }
    if (!wide.matches) renderActPlates();
    else if (dirty && (storyInView || manualScrubOverride || act !== shownAct)) renderStage();
    requestAnimationFrame(tick);
  }

  syncCanvasSize();
  rebuildSelectedCartridge();
  targetProgress = smoothProgress = computeScrollProgress();
  renderStage();
  requestAnimationFrame(tick);

  // Deterministic inspection & E2E API
  window.__sakugraSite = {
    cartridges: CARTRIDGES,
    setProgress(p) {
      manualScrubOverride = true;
      targetProgress = smoothProgress = clamp01(p);
      animPhase = 0;
      uScrollVel = 0;
      lastScrollY = window.scrollY;
      renderStage();
    },
    getProgress() {
      return smoothProgress;
    },
    getScrollVel() {
      return uScrollVel;
    },
    // Aim the 2.5D torch directly (no easing); setTorch(0, 0) restores the deterministic baseline
    setTorch(nx, ny) {
      torchX = torchTX = Math.max(-1, Math.min(1, Number(nx) || 0));
      torchY = torchTY = Math.max(-1, Math.min(1, Number(ny) || 0));
      relightAll();
      renderKernel();
      renderStage();
    },
    selectCartridge(id) {
      const canonical = Object.hasOwn(LEGACY_CARTRIDGE_IDS, id) ? LEGACY_CARTRIDGE_IDS[id] : id;
      const found = CARTRIDGES.find((c) => c.id === canonical);
      if (!found) throw new Error(`Unknown cartridge: ${id}`);
      hydrateArt();
      selectedCartridge = found;
      rebuildSelectedCartridge();
      renderStage();
      return cachedReceipt;
    },
    getCanvasSha256() {
      const data = stageCtx.getImageData(0, 0, canvas.width, canvas.height).data;
      return sha256Bytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    },
    getReceipt() {
      return cachedReceipt;
    },
  };
})();
