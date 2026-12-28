import { Logger } from '@nestjs/common';
import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq';

const LOG_THROTTLE_WINDOW_MS = 60_000;

type ThrottleState = {
  lastLoggedAt: number;
  suppressed: number;
};

/**
 * Shared worker host that keeps transient Redis failover errors readable
 * and avoids noisy repeated logs during provider maintenance windows.
 */
export abstract class BaseBullmqWorker extends WorkerHost {
  private static readonly throttleByKey = new Map<string, ThrottleState>();

  private readonly infrastructureLogger: Logger;

  protected constructor(
    private readonly workerLabel: string,
    private readonly queueName: string,
  ) {
    super();
    this.infrastructureLogger = new Logger(workerLabel);
  }

  @OnWorkerEvent('error')
  onWorkerError(error: Error): void {
    if (this.isTransientRedisInfrastructureError(error)) {
      this.logTransientRedisError(error);
      return;
    }

    this.infrastructureLogger.error(
      `Worker infrastructure error on queue ${this.queueName}`,
      error?.stack,
    );
  }

  private logTransientRedisError(error: Error): void {
    const now = Date.now();
    const category = this.getTransientErrorCategory(error);
    const key = `${this.queueName}:${category}`;
    const current = BaseBullmqWorker.throttleByKey.get(key);

    if (current && now - current.lastLoggedAt < LOG_THROTTLE_WINDOW_MS) {
      current.suppressed += 1;
      return;
    }

    const suppressed = current?.suppressed ?? 0;
    BaseBullmqWorker.throttleByKey.set(key, {
      lastLoggedAt: now,
      suppressed: 0,
    });

    const suffix =
      suppressed > 0
        ? ` (suppressed ${suppressed} similar log${suppressed === 1 ? '' : 's'} in last minute)`
        : '';

    this.infrastructureLogger.warn(
      `Transient Redis failover event on queue ${this.queueName}: ${category}. Worker will keep retrying.${suffix}`,
    );
  }

  private isTransientRedisInfrastructureError(error: Error): boolean {
    const message = error?.message?.toLowerCase() ?? '';
    return (
      message.includes(
        'readonly writes are temporarily rejected due to server upgrade',
      ) || message.includes('err caller gone')
    );
  }

  private getTransientErrorCategory(error: Error): string {
    const message = error?.message?.toLowerCase() ?? '';

    if (
      message.includes(
        'readonly writes are temporarily rejected due to server upgrade',
      )
    ) {
      return 'redis-readonly-upgrade';
    }

    if (message.includes('err caller gone')) {
      return 'redis-caller-gone';
    }

    return 'redis-transient';
  }
}
