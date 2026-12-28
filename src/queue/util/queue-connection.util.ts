/**
 * Build Redis connection options from a Redis URL.
 * Used by QueueModule (bullmq Queue) and WorkersModule (BullModule).
 */
export type QueueConnectionOptions = {
  host: string;
  port: number;
  username?: string;
  password?: string;
  tls?: Record<string, unknown>;
};

export function buildQueueConnectionFromUrl(
  redisUrl: string,
): QueueConnectionOptions {
  const url = new URL(redisUrl);
  const useTls = url.protocol === 'rediss:';

  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    username: url.username || undefined,
    password: url.password || undefined,
    tls: useTls ? {} : undefined,
  };
}
