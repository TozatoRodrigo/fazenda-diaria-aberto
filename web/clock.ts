/** Um instante nos dois relógios do aparelho. */
export type Moment = { wall: number; steady: number };

export const now = (): Moment => ({ wall: Date.now(), steady: performance.now() });

/**
 * Tempo passado desde o instante. Vale o relógio que andou mais: um para quando o aparelho
 * dorme, o outro muda quando alguém acerta a hora.
 */
export const elapsed = (since: Moment) =>
  Math.max(Date.now() - since.wall, performance.now() - since.steady);
