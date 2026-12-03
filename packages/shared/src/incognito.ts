/**
 * Incognito chats (the user, 2026-12-03): the id says it, so every place that saves, syncs or lists chats
 * can leave them out. They live in Harv's memory only and are gone when closed or when Harv restarts.
 */
const PREFIX = 'incognito-';

export const incognitoId = (uuid: string) => `${PREFIX}${uuid}`;

/** Also true for what belongs to one (its terminal's id holds the chat's). */
export const isIncognito = (id: unknown): boolean => typeof id === 'string' && id.includes(PREFIX);
