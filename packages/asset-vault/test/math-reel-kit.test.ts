import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PI, sha256Hex } from '@sakugra/contracts';
import {
  RIEMANN_ZEROS_T,
  clearHdrCanvas,
  complexAbs,
  createHdrCanvas,
  eulerMaclaurinZeta,
  evalMathExpr,
  mBin,
  mCall,
  mConst,
  mVar,
  parseMathExpr,
  renderMathCurveToHdr,
  splatHdrGlow,
  splatHdrHairline,
  tonemapReinhardToRgba,
  verifyMathStep,
  type MathCurveKind,
} from '../src/p6/mathReelKit.ts';

describe('mathReelKit — Euler-Maclaurin Zeta, HDR Hairline & Algebraic Step Verifier', () => {
  it('evaluates eulerMaclaurinZeta to < 1e-8 across all 15 Riemann zeros through t = 65.112544', () => {
    const z0 = eulerMaclaurinZeta(0, 0);
    expect(Math.abs(z0.re - -0.5)).toBeLessThan(1e-12);
    expect(Math.abs(z0.im)).toBeLessThan(1e-12);

    const z2 = eulerMaclaurinZeta(2, 0);
    expect(Math.abs(z2.re - (PI * PI) / 6)).toBeLessThan(1e-12);

    const keyZeros = [14.134725141734693, 21.022039638771555, 25.010857580145688, 65.112544048081607];
    for (const t of [...keyZeros, ...RIEMANN_ZEROS_T]) {
      const z = eulerMaclaurinZeta(0.5, t);
      expect(complexAbs(z)).toBeLessThan(1e-8);
    }
  });

  it('accumulates HDR hairlines without origin clipping and tonemaps deterministically to #080A10 void', () => {
    const a = createHdrCanvas(160, 160);
    const b = createHdrCanvas(160, 160);

    // Overlap multiple bright crossings straight through canvas center/origin (80, 80)
    for (let k = 0; k < 12; k++) {
      splatHdrHairline(a, 20, 80, 140, 80, [0.34, 0.78, 1.0], 1.5, 1.0);
      splatHdrHairline(b, 20, 80, 140, 80, [0.34, 0.78, 1.0], 1.5, 1.0);
    }
    splatHdrHairline(a, -500, -500, 80, 80, [1.0, 0.32, 0.16], 1.2, 1.0);
    splatHdrHairline(b, -500, -500, 80, 80, [1.0, 0.32, 0.16], 1.2, 1.0);
    splatHdrGlow(a, 80, 80, 6, [0.98, 0.96, 0.92], 2.0);
    splatHdrGlow(b, 80, 80, 6, [0.98, 0.96, 0.92], 2.0);

    // Linear HDR float buffer exceeds 1.0 cleanly before Reinhard compression
    const centerIdx = (80 * 160 + 80) * 3;
    expect(a.data[centerIdx]).toBeGreaterThan(1.0);

    const rgbaA = tonemapReinhardToRgba(a);
    const rgbaB = tonemapReinhardToRgba(b);
    expect(sha256Hex(rgbaA)).toBe(sha256Hex(rgbaB));
    // Untouched corner (159, 0) retains exact #080A10
    const cornerOffset = 159 * 4;
    expect([...rgbaA.slice(cornerOffset, cornerOffset + 4)]).toEqual([8, 10, 16, 255]);

    clearHdrCanvas(a);
    expect(a.data.every((v) => v === 0)).toBe(true);
  });

  it('renders all 5 curve families deterministically', () => {
    const curves: readonly MathCurveKind[] = [
      'riemann_orbit',
      'ulam_spiral',
      'golden_phyllotaxis',
      'fourier_epicycle',
      'modular_vortex',
    ];
    for (const curve of curves) {
      const c1 = createHdrCanvas(128, 128);
      const c2 = createHdrCanvas(128, 128);
      renderMathCurveToHdr(c1, curve, 0.8, 1337, 0.6);
      renderMathCurveToHdr(c2, curve, 0.8, 1337, 0.6);
      const r1 = tonemapReinhardToRgba(c1);
      const r2 = tonemapReinhardToRgba(c2);
      expect(sha256Hex(r1)).toBe(sha256Hex(r2));
      expect(r1.some((v, i) => i % 4 === 0 && v > 16)).toBe(true);
    }
  });

  it('verifies true algebraic identities and rejects false derivations', () => {
    // AST identity: (x + 1)^2 === x^2 + 2*x + 1
    const lhsAst = mBin('^', mBin('+', mVar('x'), mConst(1)), mConst(2));
    const rhsAst = mBin(
      '+',
      mBin('+', mBin('^', mVar('x'), mConst(2)), mBin('*', mConst(2), mVar('x'))),
      mConst(1),
    );
    expect(evalMathExpr(lhsAst, { x: -1.5 })).toBeCloseTo(0.25, 12);
    const okAst = verifyMathStep(lhsAst, rhsAst, 42);
    expect(okAst.ok).toBe(true);
    expect(okAst.maxAbsError).toBeLessThan(1e-12);

    // String identity: trig + log + zeta
    expect(verifyMathStep('(x + 1)^2', 'x^2 + 2x + 1', 101).ok).toBe(true);
    expect(verifyMathStep('sin(x)^2 + cos(x)^2', '1', 202).ok).toBe(true);
    expect(verifyMathStep('log(a * b)', 'log(a) + log(b)', 303).ok).toBe(true);
    expect(verifyMathStep(
      mCall('zeta_abs', mConst(0.5), mVar('t')),
      parseMathExpr('sqrt(zeta_re(0.5, t)^2 + zeta_im(0.5, t)^2)'),
      404,
    ).ok).toBe(true);

    // False derivations must throw loudly
    expect(() => verifyMathStep('(x + 1)^2', 'x^2 + 1', 42)).toThrow(/verifyMathStep failed/);
    expect(() => verifyMathStep('sin(x)^2 + cos(x)^2', '2', 42)).toThrow(/verifyMathStep failed/);
    expect(() => verifyMathStep('sqrt(x^2)', 'x', 42)).toThrow(/verifyMathStep failed/);
    expect(() => verifyMathStep('log(x)', 'log(-x)', 42)).toThrow(/insufficient valid domain points/);
  });

  it('keeps mathReelKit.ts pure (detMath only, zero node:*, LF endings, <= 35 KB)', () => {
    const filePath = join(import.meta.dirname, '../src/p6/mathReelKit.ts');
    const src = readFileSync(filePath, 'utf8');
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(statSync(filePath).size).toBeLessThanOrEqual(35_840);
    expect(src.includes('\r')).toBe(false);
    expect(codeOnly).not.toMatch(/Math\.(sin|cos|tan|atan2?|asin|acos|exp|log|pow|hypot|random)\(/);
    expect(codeOnly).not.toMatch(/\*\*/);
    expect(codeOnly).not.toMatch(/from\s+['"]node:/);
  });
});
