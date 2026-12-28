import { timingSafeEqual } from 'crypto';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AllConfigType } from '../../config/config.type';

@Injectable()
export class AdminApiKeyGuard implements CanActivate {
  constructor(private readonly configService: ConfigService<AllConfigType>) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const apiKey = request.headers['x-admin-api-key'];
    const expectedKey = this.configService.get('app.adminApiKey', {
      infer: true,
    });

    if (!expectedKey) {
      throw new UnauthorizedException('ADMIN_KEY_NOT_CONFIGURED');
    }

    if (
      !apiKey ||
      typeof apiKey !== 'string' ||
      apiKey.length !== expectedKey.length ||
      !timingSafeEqual(Buffer.from(apiKey), Buffer.from(expectedKey))
    ) {
      throw new UnauthorizedException('INVALID_ADMIN_KEY');
    }

    return true;
  }
}
