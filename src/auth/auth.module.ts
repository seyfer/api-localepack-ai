import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { AnonymousStrategy } from './strategies/anonymous.strategy';
import { AnonymousJwtStrategy } from './strategies/anonymous-jwt.strategy';

/**
 * Simplified AuthModule for LocalePack.
 * Only provides anonymous JWT strategy for order-scoped authentication.
 * Traditional email/password auth has been removed.
 */
@Module({
  imports: [PassportModule, JwtModule.register({})],
  providers: [AnonymousStrategy, AnonymousJwtStrategy],
  exports: [],
})
export class AuthModule {}
