export function createRateLimiter(redis) {
  async function consume(key, max, windowSeconds) {
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, windowSeconds);
    }
    return count <= max;
  }

  return { consume };
}
