/**
 * Worker type selection for conditional processor registration in WorkersModule.
 * Set via WORKER_TYPE env var when ROLE=worker.
 */
export enum WorkerType {
  FileProcessor = 'file-processor',
  TranslationScheduler = 'translation-scheduler',
  Translator = 'translator',
  Zipper = 'zipper',
  All = 'all',
}

const VALID_WORKER_TYPES: string[] = Object.values(WorkerType);

export function parseWorkerType(envValue: string | undefined): WorkerType {
  const raw = (envValue ?? '').toLowerCase().trim();
  if (VALID_WORKER_TYPES.includes(raw)) {
    return raw as WorkerType;
  }
  return WorkerType.All;
}

export function isKnownWorkerType(envValue: string | undefined): boolean {
  const raw = (envValue ?? '').toLowerCase().trim();
  return VALID_WORKER_TYPES.includes(raw);
}

/**
 * Check if a specific worker type should be enabled based on WORKER_TYPE env.
 */
export function shouldEnableWorker(
  workerType: WorkerType,
  envWorkerType: WorkerType,
): boolean {
  if (envWorkerType === WorkerType.All) {
    return true;
  }
  return workerType === envWorkerType;
}
