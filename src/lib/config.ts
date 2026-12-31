/**
 * Site-wide game settings. Change them here; nothing else needs editing.
 */

/** The game's home time zone. Countdowns use it, whatever the visitor's own zone is. */
export const TIMEZONE = 'America/Toronto';

/** When the next round opens, in TIMEZONE. weekday: 0 = Sunday, 1 = Monday. */
export const NEXT_ROUND_OPENS = { weekday: 1, hour: 9, minute: 0 } as const;

/** Shown under every prize. Set to null to hide the line. */
export const PRIZE_SPONSOR: string | null = 'MLSE';
