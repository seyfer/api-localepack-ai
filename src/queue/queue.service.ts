import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { JobsOptions, Queue } from 'bullmq';
import {
  DEAD_LETTER_QUEUE,
  DEFAULT_QUEUE,
  FILE_PROCESSING_QUEUE,
  TRANSLATION_QUEUE,
  TRANSLATION_SCHEDULER_QUEUE,
  ZIP_GENERATION_QUEUE,
} from './queue.constants';

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly queues: Record<string, Queue>;

  constructor(
    @Inject(DEFAULT_QUEUE) private readonly defaultQueue: Queue,
    @Inject(FILE_PROCESSING_QUEUE)
    private readonly fileProcessingQueue: Queue,
    @Inject(TRANSLATION_SCHEDULER_QUEUE)
    private readonly translationSchedulerQueue: Queue,
    @Inject(TRANSLATION_QUEUE) private readonly translationQueue: Queue,
    @Inject(ZIP_GENERATION_QUEUE)
    private readonly zipGenerationQueue: Queue,
    @Inject(DEAD_LETTER_QUEUE) private readonly deadLetterQueue: Queue,
  ) {
    this.queues = {
      [DEFAULT_QUEUE]: this.defaultQueue,
      [FILE_PROCESSING_QUEUE]: this.fileProcessingQueue,
      [TRANSLATION_SCHEDULER_QUEUE]: this.translationSchedulerQueue,
      [TRANSLATION_QUEUE]: this.translationQueue,
      [ZIP_GENERATION_QUEUE]: this.zipGenerationQueue,
      [DEAD_LETTER_QUEUE]: this.deadLetterQueue,
    };
  }

  async addJob<T extends Record<string, unknown>>(
    queueName: string,
    data: T,
    options?: JobsOptions,
    jobName = queueName,
  ): Promise<void> {
    const queue = this.queues[queueName] ?? this.defaultQueue;
    await queue.add(jobName, data, options);
  }

  /**
   * Remove a job by its jobId from a specific queue.
   * Used to clear stale completed/failed jobs before re-queuing
   * (BullMQ silently ignores .add() when a job with the same jobId exists).
   */
  async removeJob(queueName: string, jobId: string): Promise<void> {
    const queue = this.queues[queueName] ?? this.defaultQueue;
    const job = await queue.getJob(jobId);
    if (job) {
      await job.remove();
    }
  }

  async onModuleDestroy() {
    await Promise.all(Object.values(this.queues).map((queue) => queue.close()));
  }
}
