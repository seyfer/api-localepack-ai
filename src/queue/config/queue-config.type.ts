export type QueueConfig = {
  redisUrl: string;
  prefix: string;
  defaultQueueName: string;
  fileProcessorConcurrency: number;
  translationSchedulerConcurrency: number;
  translatorConcurrency: number;
  zipperConcurrency: number;
  translationRateLimitMax: number;
  translationRateLimitDurationMs: number;
};
