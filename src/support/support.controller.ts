import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { SupportService } from './support.service';
import { SupportRequestDto } from './dto/support-request.dto';
import { AllConfigType } from '../config/config.type';

@ApiTags('Support')
@Controller({ path: 'support', version: '1' })
export class SupportController {
  private readonly logger = new Logger(SupportController.name);

  constructor(
    private readonly supportService: SupportService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  @Post()
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a support request email' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Support request sent successfully',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input or reCAPTCHA verification failed',
  })
  async sendSupportRequest(
    @Body() dto: SupportRequestDto,
  ): Promise<{ success: boolean }> {
    // Verify reCAPTCHA in production
    const nodeEnv = this.configService.get('app.nodeEnv', { infer: true });
    if (nodeEnv === 'production') {
      if (!dto.recaptchaToken) {
        throw new BadRequestException('RECAPTCHA_REQUIRED');
      }

      const isValid = await this.verifyRecaptcha(dto.recaptchaToken);
      if (!isValid) {
        throw new BadRequestException('RECAPTCHA_FAILED');
      }
    } else {
      this.logger.debug('Development mode: Skipping reCAPTCHA validation');
    }

    await this.supportService.sendSupportRequest(dto);
    return { success: true };
  }

  private async verifyRecaptcha(token: string): Promise<boolean> {
    const secret = process.env.RECAPTCHA_SITE_SECRET;
    if (!secret) {
      this.logger.error('RECAPTCHA_SITE_SECRET is not configured');
      return false;
    }

    try {
      const response = await fetch(
        'https://www.google.com/recaptcha/api/siteverify',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: `secret=${encodeURIComponent(secret)}&response=${encodeURIComponent(token)}`,
        },
      );

      const data = await response.json();
      return data.success === true;
    } catch (error) {
      this.logger.error(
        `reCAPTCHA verification error: ${(error as Error).message}`,
      );
      return false;
    }
  }
}
