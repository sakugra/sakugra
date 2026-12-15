/**
 * PATENT POINT. The cloth solver is classical: Verlet integration, Hookean damped springs and
 * hard clamps. This scan proves the source holds none of the constructs of position-based
 * dynamics with compliance: no compliance term, no multiplier (by any of its usual names), no
 * accumulated multiplier, and no division by the squared time step (the signature of a
 * compliance scaled into a step).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripComments } from './helpers.ts';

const FORBIDDEN: { name: string; re: RegExp }[] = [
  { name: 'XPBD / PBD by name', re: /xpbd|\bpbd\b|position[_ ]?based/i },
  { name: 'compliance', re: /complian/i },
  { name: 'Lagrange multiplier', re: /lagrang|lambda|multiplier/i },
  { name: 'constraint projection', re: /constraint|projection/i },
  { name: 'division by the squared step', re: /\/\s*\(?\s*(dt|h|hh|step)\s*\*\s*(dt|h|step)\b|\/\s*(hh|dt2|h2)\b/ },
];

/** Every forbidden construct found in a source text (comments do not count: they may say what is absent). */
export function forbiddenConstructs(src: string): string[] {
  const code = stripComments(src);
  return FORBIDDEN.filter((f) => f.re.test(code)).map((f) => f.name);
}

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const files = readdirSync(srcDir).filter((f) => f.endsWith('.ts')).sort();

describe('patent point: classical Verlet, Hookean springs, hard clamps only', () => {
  it('scans every source file of the package', () => {
    expect(files).toEqual(['builders.ts', 'collide.ts', 'flutter.ts', 'geometry.ts', 'handover.ts', 'index.ts', 'kinematics.ts', 'orbit.ts', 'solver.ts', 'statelessCloth.ts', 'types.ts', 'wind.ts']);
  });

  for (const f of files) {
    it(`${f} holds no forbidden construct`, () => {
      expect(forbiddenConstructs(readFileSync(srcDir + f, 'utf8'))).toEqual([]);
    });
  }

  it('the solver and the package entry state the rule in their header comment', () => {
    for (const f of ['solver.ts', 'index.ts']) {
      const head = readFileSync(srcDir + f, 'utf8').slice(0, 1500);
      expect(head).toContain('PATENT POINT');
      expect(head).toMatch(/Verlet/);
      expect(head).toMatch(/Hookean/);
    }
  });

  it('negative: the scan catches each forbidden construct when it is written in code', () => {
    expect(forbiddenConstructs('const alpha = compliance / (h * h);')).toEqual(['compliance', 'division by the squared step']);
    expect(forbiddenConstructs('lambda[i] += dLambda;')).toEqual(['Lagrange multiplier']);
    expect(forbiddenConstructs('function solveXPBD() {}')).toEqual(['XPBD / PBD by name']);
    expect(forbiddenConstructs('projectConstraint(i, j, rest);')).toEqual(['constraint projection']);
    expect(forbiddenConstructs('const w = k / dt2;')).toEqual(['division by the squared step']);
    expect(forbiddenConstructs('const multiplier = 0;')).toEqual(['Lagrange multiplier']);
  });

  it('negative: a comment that names what is absent does not trip the scan, code after it does', () => {
    expect(forbiddenConstructs('/* no XPBD compliance, no lambda */\nconst a = f * hh;\n// no constraint projection')).toEqual([]);
    expect(forbiddenConstructs('/* fine */ const lambda = 1; // fine')).toEqual(['Lagrange multiplier']);
  });
});
