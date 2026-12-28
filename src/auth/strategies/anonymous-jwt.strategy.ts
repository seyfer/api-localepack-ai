import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AllConfigType } from '../../config/config.type';
import { AnonymousJwtPayload } from './types/anonymous-jwt-payload.type';
import { OrNeverType } from '../../utils/types/or-never.type';

@Injectable()
export class AnonymousJwtStrategy extends PassportStrategy(
  Strategy,
  'jwt-anonymous',
) {
  constructor(configService: ConfigService<AllConfigType>) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: configService.getOrThrow('auth.secret', { infer: true }),
    });
  }

  public validate(
    payload: AnonymousJwtPayload,
  ): OrNeverType<AnonymousJwtPayload> {
    if (!payload.orderUUID) {
      throw new UnauthorizedException('INVALID_TOKEN');
    }
    return payload;
  }
}
