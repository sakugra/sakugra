import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeStereoWav16, synthesizeStarterBreakcoreStereo } from '@sakugra/mocap-bridge';
import { callSakugraTool } from '../src/mcp.ts';
import { APP_DIR, REPO_ROOT } from '../src/server/proc.ts';
import { TOKEN_HEADER, startStudioServer } from '../src/server/server.ts';
import { createStarterStageBundle } from '../src/stage/starterScene.ts';

function readFirstSseData(port: number, token: string): Promise<Record<string, unknown>> {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path: `/api/events?token=${encodeURIComponent(token)}`,
        headers: { Host: `127.0.0.1:${port}` },
      },
      (res) => {
        if (res.statusCode !== 200) {
          rejectPromise(new Error(`SSE status ${res.statusCode}`));
          return;
        }
        let buf = '';
        res.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          const lines = buf.split('\n');
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              res.destroy();
              resolvePromise(JSON.parse(line.slice(6)) as Record<string, unknown>);
              return;
            }
          }
        });
      },
    );
    req.on('error', rejectPromise);
    req.end();
  });
}

describe('Phase 0 v2.2.1 regressions: stateful SSE sync, PowerShell CLI, custom duration/audio & diagnostics', () => {
  it('replays cached lastStageDoc over GET /api/events even when a tab connects AFTER stage_apply', async () => {
    const exportRoot = join(REPO_ROOT, '.tools', 'tmp', 'phase0_sse_exports');
    mkdirSync(exportRoot, { recursive: true });
    const server = await startStudioServer({ port: 0, appRoot: APP_DIR, exportRoot });
    try {
      const bundle = createStarterStageBundle({ durationSec: 4.8, bpm: 180 });
      bundle.doc.slug = 'late_tab_replay_48';
      bundle.doc.title = 'Late Tab Replay Proof';

      // Push BEFORE any SSE listener connects
      const postRes = await new Promise<{ status: number; body: Record<string, unknown> }>((done, fail) => {
        const payload = JSON.stringify({ doc: bundle.doc });
        const req = httpRequest(
          {
            method: 'POST',
            host: '127.0.0.1',
            port: server.port,
            path: '/api/stage/apply',
            headers: {
              Host: `127.0.0.1:${server.port}`,
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
              [TOKEN_HEADER]: server.token,
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => done({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> }));
          },
        );
        req.on('error', fail);
        req.end(payload);
      });
      expect(postRes.status).toBe(200);
      expect(postRes.body.ok).toBe(true);

      // Connect SSE AFTER the push: must immediately replay stage_apply with the cached StageSceneDoc!
      const replayed = await readFirstSseData(server.port, server.token);
      expect(replayed.type).toBe('stage_apply');
      expect((replayed.doc as { slug: string; duration: number }).slug).toBe('late_tab_replay_48');
      expect((replayed.doc as { duration: number }).duration).toBe(4.8);
    } finally {
      await server.close();
      rmSync(exportRoot, { recursive: true, force: true });
    }
  });

  it('supports PowerShell-safe cli.ts agent --args-file and custom 4.8s + custom audioFile stage round-trips', async () => {
    const sandbox = join(REPO_ROOT, '.tools', 'tmp', 'phase0_cli_audio');
    mkdirSync(sandbox, { recursive: true });
    try {
      const pcm = synthesizeStarterBreakcoreStereo(4.8, 44100, 174);
      const customWavRel = '.tools/tmp/phase0_cli_audio/custom_track_174.wav';
      writeFileSync(join(REPO_ROOT, customWavRel), encodeStereoWav16(pcm.left, pcm.right, pcm.sampleRate));

      const argsPath = join(sandbox, 'apply_args.json');
      writeFileSync(
        argsPath,
        JSON.stringify({
          durationSec: 4.8,
          bpm: 174,
          audioFile: customWavRel,
          cutOnTransients: true,
          shatterAtPeak: true,
        }),
      );

      const cliRun = spawnSync(
        process.execPath,
        [join(REPO_ROOT, 'packages', 'studio-app', 'src', 'cli.ts'), 'agent', 'cf_stage_apply', '--args-file', argsPath, '--export-root', sandbox],
        { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true },
      );
      expect(cliRun.status, cliRun.stderr).toBe(0);
      const applied = JSON.parse(cliRun.stdout) as { ok: boolean; doc: import('@sakugra/contracts').StageSceneDoc };
      expect(applied.ok).toBe(true);
      expect(applied.doc.duration).toBe(4.8);
      expect(applied.doc.audioFile).toBe(customWavRel);

      // Run that exact 4.8s + custom audioFile doc through cf_run_gates, cf_stage_storyboard (with outRelPath), and cf_export_memory_stage
      const gatesRes = await callSakugraTool('cf_run_gates', { stageDoc: applied.doc }, { exportRoot: sandbox });
      expect(gatesRes.structured.ok).toBe(true);

      const sbRes = await callSakugraTool('cf_stage_storyboard', { doc: applied.doc, outRelPath: 'sb_48.png' }, { exportRoot: sandbox });
      expect(sbRes.structured.ok).toBe(true);
      expect(existsSync(join(sandbox, '_diagnostics', 'sb_48.png'))).toBe(true);

      const gridRes = await callSakugraTool(
        'cf_explore_grid',
        {
          outRelPath: 'grid_mixed.png',
          candidates: [
            { label: 'Jane 64', cast: 'hero_cloak', state: 'idle_unarmed', weapon: null },
            { label: 'Hero 96', cast: 'hero_vagabond', state: 'idle_armed', weapon: 'twin_blades' },
          ],
        },
        { exportRoot: sandbox },
      );
      expect(gridRes.structured.ok).toBe(true);
      expect(existsSync(join(sandbox, '_diagnostics', 'grid_mixed.png'))).toBe(true);

      const portraitRes = await callSakugraTool(
        'cf_render_portrait',
        { characterPreset: 'hero_cloak', view: 'bust', outRelPath: 'jane_bust.png' },
        { exportRoot: sandbox },
      );
      expect(portraitRes.structured.ok).toBe(true);
      expect(existsSync(join(sandbox, '_diagnostics', 'jane_bust.png'))).toBe(true);
      expect(readFileSync(join(sandbox, '_diagnostics', 'jane_bust.png')).byteLength).toBeGreaterThan(500);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
