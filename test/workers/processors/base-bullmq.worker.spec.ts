import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { Processor } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { BaseBullmqWorker } from '../../../src/workers/processors/base-bullmq.worker';

@Processor('test-queue')
class TestWorker extends BaseBullmqWorker {
  constructor() {
    super('TestWorker', 'test-queue');
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async process(_job: Job): Promise<void> {
    void _job;
  }
}

describe('BaseBullmqWorker', () => {
  let worker: TestWorker;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    // Clear the static throttle map between tests
    (BaseBullmqWorker as any).throttleByKey = new Map();

    worker = new TestWorker();
    warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('isTransientRedisInfrastructureError classification', () => {
    it('should classify readonly upgrade error as transient', () => {
      const error = new Error(
        'READONLY Writes are temporarily rejected due to server upgrade',
      );
      worker.onWorkerError(error);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('redis-readonly-upgrade'),
      );
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it('should classify caller-gone error as transient', () => {
      const error = new Error('ERR caller gone');
      worker.onWorkerError(error);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('redis-caller-gone'),
      );
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it('should log non-transient errors with error level', () => {
      const error = new Error('Connection refused');
      worker.onWorkerError(error);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Worker infrastructure error'),
        error.stack,
      );
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  describe('throttle logic', () => {
    it('should log transient error the first time', () => {
      const error = new Error(
        'READONLY Writes are temporarily rejected due to server upgrade',
      );
      worker.onWorkerError(error);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Transient Redis failover event'),
      );
    });

    it('should suppress repeated transient errors within throttle window', () => {
      const error = new Error(
        'READONLY Writes are temporarily rejected due to server upgrade',
      );

      worker.onWorkerError(error);
      expect(warnSpy).toHaveBeenCalledTimes(1);

      worker.onWorkerError(error);
      worker.onWorkerError(error);
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('should log again after throttle window expires with suppression count', () => {
      const error = new Error(
        'READONLY Writes are temporarily rejected due to server upgrade',
      );

      worker.onWorkerError(error);
      expect(warnSpy).toHaveBeenCalledTimes(1);

      worker.onWorkerError(error);
      worker.onWorkerError(error);

      vi.advanceTimersByTime(61_000);

      worker.onWorkerError(error);
      expect(warnSpy).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('suppressed 2 similar logs'),
      );
    });

    it('should handle singular suppression message', () => {
      const error = new Error('ERR caller gone');

      worker.onWorkerError(error);
      worker.onWorkerError(error);

      vi.advanceTimersByTime(61_000);

      worker.onWorkerError(error);
      expect(warnSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('suppressed 1 similar log '),
      );
    });

    it('should track different error categories independently', () => {
      const readonlyError = new Error(
        'READONLY Writes are temporarily rejected due to server upgrade',
      );
      const callerGoneError = new Error('ERR caller gone');

      worker.onWorkerError(readonlyError);
      worker.onWorkerError(callerGoneError);

      expect(warnSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('onWorkerError - null safety', () => {
    it('should handle error with undefined message', () => {
      const error = new Error();
      (error as any).message = undefined;
      worker.onWorkerError(error);
      expect(errorSpy).toHaveBeenCalled();
    });

    it('should handle null error', () => {
      worker.onWorkerError(null as any);
      expect(errorSpy).toHaveBeenCalled();
    });
  });
});
