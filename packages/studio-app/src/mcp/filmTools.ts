import { FILM_TRANSITIONS, hashFilm } from '@sakugra/contracts';
import { resolve } from 'node:path';
import { listFilmStyleCuts } from '../film/filmTimeline.ts';
import { readRequestedFilm, renderRequestedFilm } from '../humanMp4Export.ts';
import { getHumanSession } from '../humanSessionStore.ts';
import { makeError, makeTextResult } from '../mcpToolsSpec.ts';
import { DEFAULT_EXPORT_ROOT } from '../server/proc.ts';
import { FILM_ASPECTS, FILM_VAULT_SUBJECTS, MAX_FILM_FRAMES, buildFilmPlan, type FilmBrief } from './filmPlanning.ts';
import type { RegisteredTool } from './registry.ts';

const string = { type: 'string', minLength: 1 };
const object = { type: 'object' };
const boolean = { type: 'boolean' };
const sessionId = { type: 'string', maxLength: 64 };

export const FILM_TOOLS: readonly RegisteredTool[] = [
  {
    name: 'sakugra_plan_film',
    description: 'Build a validated 60 fps FilmDoc from a brief and optional ordered shots. Each shot can set a style, frame count, subject, camera, caption and peel. A closing zero-AI receipt card is added by default. Saves the timeline to your session.',
    tier: 'pro_studio',
    surfaces: ['power'],
    schema: {
      type: 'object',
      properties: {
        brief: { ...string, maxLength: 4000 }, title: { ...string, maxLength: 120 },
        aspect: { type: 'string', enum: FILM_ASPECTS }, sessionId, closingReceipt: boolean,
        shotlist: {
          type: 'array', minItems: 1, maxItems: 64,
          items: {
            type: 'object',
            properties: {
              label: string, style: string, cartridgeId: string, caption: { ...string, maxLength: 160 }, peel: boolean,
              durationFrames: { type: 'integer', minimum: 1, maximum: MAX_FILM_FRAMES },
              transition: { type: 'string', enum: FILM_TRANSITIONS },
              subject: { type: 'string', enum: FILM_VAULT_SUBJECTS }, camera: object, perspectiveCamera: object,
            },
            additionalProperties: false,
          },
        },
      },
      required: ['brief'],
      additionalProperties: false,
    },
    handler(args) {
      const filmDoc = buildFilmPlan(args as unknown as FilmBrief);
      const session = getHumanSession(args.sessionId);
      session.filmDoc = filmDoc;
      session.idea = (args.brief as string).trim();
      return makeTextResult({
        kind: 'film_plan', ok: true, sessionId: session.id, filmDoc, filmSha256: hashFilm(filmDoc), styleCuts: listFilmStyleCuts(filmDoc),
      }, `Planned ${filmDoc.lanes.shots.length} shots across ${filmDoc.header.durationFrames} frames at 60 fps.`);
    },
  },
  {
    name: 'sakugra_render_film',
    description: 'Render a FilmDoc or the saved session timeline to deterministic MP4. Set alchemy for a staged FilmDoc, with optional decoded PNG media.',
    tier: 'pro_studio',
    surfaces: ['power'],
    schema: {
      type: 'object',
      properties: {
        filmDoc: object, sessionId, name: string, exactCpuProof: boolean, alchemy: boolean, media: object,
        profile: { type: 'string', enum: ['master', 'social'] },
        receiptMode: { type: 'string', enum: ['standard', 'social-safe'] },
        width: { type: 'integer', minimum: 64, maximum: 1920 },
        height: { type: 'integer', minimum: 64, maximum: 1920 },
      },
      additionalProperties: false,
    },
    async handler(args, ctx) {
      const session = getHumanSession(args.sessionId);
      const film = readRequestedFilm(args, session.filmDoc);
      if (!film) return makeError('Pass filmDoc or plan a film in this session first');
      return renderRequestedFilm(args, film, session.id, resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT), 'film_render');
    },
  },
];
