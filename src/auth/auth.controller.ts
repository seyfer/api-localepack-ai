import { Controller } from '@nestjs/common';

/**
 * Simplified AuthController for LocalePack.
 * Traditional email/password authentication endpoints are disabled.
 * For anonymous order-based authentication, use SessionController.
 *
 * TODO: Re-enable full auth endpoints when needed for admin/user accounts.
 */
@Controller({
  path: 'auth',
  version: '1',
})
export class AuthController {
  // Auth endpoints are disabled for now
  // All authentication is handled via AnonymousJwtStrategy for orders
}
