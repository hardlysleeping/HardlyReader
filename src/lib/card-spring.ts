/**
 * The curve a finger's card settle rides after the scroll has stopped.
 *
 * The browser's `scroll-snap-type` lands on the snap point with its own ease,
 * which on a phone reads as a sudden pull back to the middle. A damped spring
 * leaves from rest, travels fast, goes a little past the card's centre and
 * settles back — smooth and quick, with a small elastic bounce rather than a
 * linear move or a jump.
 *
 * `cardSpring(t)` is the step response of an underdamped spring, normalised so
 * 0 is the start and 1 is the target. It starts and ends at rest; damping below
 * 1 is what gives it the overshoot above 1.
 */
export interface CardSpringSpec {
  /** Damping ratio: 1 would not overshoot, lower values bounce more. */
  damping: number;
  /** Natural frequency in radians per second — higher is quicker. */
  omega: number;
  /** The settle is finished here even if a sub-pixel tail remains. */
  maxMs: number;
}

export const CARD_SPRING: CardSpringSpec = {
  damping: 0.68,
  omega: 26,
  maxMs: 420,
};

export function cardSpring(tMs: number, spec: CardSpringSpec = CARD_SPRING): number {
  const t = Math.max(0, tMs) / 1000;
  if (t === 0) return 0;
  const damping = Math.min(Math.max(spec.damping, 0.01), 0.999);
  const omega = Math.max(0.01, spec.omega);
  const decay = damping * omega;
  const damped = omega * Math.sqrt(1 - damping * damping);
  return 1 - Math.exp(-decay * t) * (Math.cos(damped * t) + (decay / damped) * Math.sin(damped * t));
}
