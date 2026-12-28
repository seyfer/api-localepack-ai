/**
 * Shared BullMQ job factory for worker specs.
 * Mirrors the shape workers see at runtime: { id, data, attemptsMade, opts }.
 */
export const makeJob = <T>(
  data: T,
  overrides: Partial<{
    id: string;
    attemptsMade: number;
    opts: { attempts?: number };
  }> = {},
) =>
  ({
    id: overrides.id ?? 'job-1',
    data,
    attemptsMade: overrides.attemptsMade ?? 0,
    opts: { attempts: 5, ...overrides.opts },
  }) as any;
