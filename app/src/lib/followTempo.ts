/** Half, same or double time: the choice stays until another one is this much nearer. */
const KEEP_MULTIPLIER_WITHIN = Math.log(1.05);

/**
 * How fast a follower plays to match the Master, by the engine's rule: at half or double time when that is nearer to
 * its own tempo. `current` is the multiplier in use, if any.
 */
export function followRatio(
  masterBpm: number,
  masterRatio: number,
  followerBpm: number,
  current: number | null = null,
): { ratio: number; multiplier: number } {
  const plain = (masterBpm * masterRatio) / followerBpm;
  const distance = (multiplier: number) => Math.abs(Math.log(plain * multiplier));
  const nearest = [1, 0.5, 2].reduce((best, m) => (distance(m) < distance(best) ? m : best));
  const keep = current !== null && distance(current) - distance(nearest) <= KEEP_MULTIPLIER_WITHIN;
  const multiplier = keep ? current : nearest;
  return { ratio: plain * multiplier, multiplier };
}
