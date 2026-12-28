/**
 * Process role for role-based module loading in main.ts.
 * Set via ROLE env var. Used to run API only, workers only, or both.
 */
export enum AppRole {
  Api = 'api',
  Worker = 'worker',
  All = 'all',
}

const VALID_ROLES: string[] = Object.values(AppRole);

export function parseAppRole(envValue: string | undefined): AppRole {
  const raw = (envValue ?? '').toLowerCase().trim();
  if (VALID_ROLES.includes(raw)) {
    return raw as AppRole;
  }
  return AppRole.Api;
}

export function isKnownAppRole(envValue: string | undefined): boolean {
  const raw = (envValue ?? '').toLowerCase().trim();
  return VALID_ROLES.includes(raw);
}
