import { Controller, Post, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AnonymousSessionService } from './anonymous-session.service';
import { CreateSessionDto } from './dto/create-session.dto';
import { SessionResponseDto } from './dto/session-response.dto';

@ApiTags('Session')
@Controller({ path: 'session', version: '1' })
export class SessionController {
  constructor(
    private readonly anonymousSessionService: AnonymousSessionService,
  ) {}

  @Post()
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create anonymous session for checkout flow' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Session created successfully',
    type: SessionResponseDto,
  })
  async createSession(
    @Body() dto: CreateSessionDto,
  ): Promise<SessionResponseDto> {
    return this.anonymousSessionService.createAnonymousSession(dto.orderUUID);
  }
}
