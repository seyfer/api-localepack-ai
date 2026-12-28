/**
 * Shared ExecutionContext factories for guard specs.
 */

/** Minimal request shape for guard tests. */
export const makeRequest = (
  params: Record<string, string> = {},
  body: Record<string, unknown> = {},
) => ({
  params,
  body,
  orderUUID: undefined as string | undefined,
});

/** Build an ExecutionContext with the given headers (e.g. for AdminApiKeyGuard). */
export const makeContextWithHeaders = (headers: Record<string, string> = {}) =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ headers }),
    }),
  }) as any;

/** Build an ExecutionContext wrapping a request object (e.g. for OrderJwtGuard). */
export const makeContextFromRequest = (
  request: ReturnType<typeof makeRequest>,
) =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
  }) as any;
