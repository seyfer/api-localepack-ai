import { Controller } from '@nestjs/common';

/**
 * Simplified AuthGoogleController for LocalePack.
 * Google OAuth login is disabled for now.
 *
 * TODO: Re-enable when Google OAuth is needed.
 */
@Controller({
  path: 'auth/google',
  version: '1',
})
export class AuthGoogleController {
  // Google OAuth endpoints are disabled for now
}
