import { findHumanSession, getHumanSession } from '../humanSessionStore.ts';

export const COACH_RESOURCE_TEMPLATE = {
  uriTemplate: 'sakugra://session/{id}/coach',
  name: 'sakugra-session-coach',
  title: 'Sakugra Session Coach',
  description: 'Creative direction, taste guidance, recent cuts and alternate takes for this session.',
  mimeType: 'application/json',
} as const;

export function saveSessionCoach(id: unknown, section: string, data: Record<string, unknown>): string {
  const session = getHumanSession(id);
  session.coach = { ...session.coach, [section]: data };
  return coachUri(session.id);
}

export function coachUri(id: string): string {
  return `sakugra://session/${encodeURIComponent(id)}/coach`;
}

export function readSessionCoach(uri: string) {
  const match = /^sakugra:\/\/session\/([^/]+)\/coach$/.exec(uri);
  if (!match) return null;
  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const session = findHumanSession(id);
  if (!session) return null;
  return {
    uri,
    mimeType: COACH_RESOURCE_TEMPLATE.mimeType,
    text: JSON.stringify({ sessionId: session.id, idea: session.idea, ...session.coach }, null, 2),
  };
}
