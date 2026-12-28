import { Injectable } from '@nestjs/common';

/**
 * Simplified AuthService for LocalePack.
 * Traditional email/password authentication has been removed.
 * For anonymous order-based authentication, use AnonymousSessionService.
 *
 * TODO: Re-enable full auth when needed for admin/user accounts.
 */
@Injectable()
export class AuthService {
  // Auth service is a stub for now
  // All authentication is handled via AnonymousJwtStrategy for orders
}
