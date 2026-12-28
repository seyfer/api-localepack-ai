import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AllConfigType } from '../config/config.type';
import { SessionResponseDto } from './dto/session-response.dto';
import ms from 'ms';

@Injectable()
export class AnonymousSessionService {
  private readonly tokenExpiresInMs: number;
  private readonly jwtSecret: string;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {
    const expiresIn =
      this.configService.get('auth.expires', { infer: true }) || '24h';
    this.tokenExpiresInMs = ms(expiresIn);
    this.jwtSecret = this.configService.getOrThrow('auth.secret', {
      infer: true,
    });
  }

  async createAnonymousSession(orderUUID: string): Promise<SessionResponseDto> {
    const payload = { orderUUID };

    const token = await this.jwtService.signAsync(payload, {
      expiresIn: this.tokenExpiresInMs,
      secret: this.jwtSecret,
    });

    // Calculate expiration timestamp
    const decoded = this.jwtService.decode(token) as { exp: number };
    const expiresAt = new Date(decoded.exp * 1000).toISOString();

    return {
      token,
      orderUUID,
      expiresAt,
    };
  }
}
