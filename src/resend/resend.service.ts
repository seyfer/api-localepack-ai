import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import fs from 'node:fs/promises';
import Handlebars from 'handlebars';
import { AllConfigType } from '../config/config.type';

export interface SendEmailOptions {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  templatePath?: string;
  context?: Record<string, unknown>;
}

@Injectable()
export class ResendService {
  private readonly logger = new Logger(ResendService.name);
  private readonly resend: Resend;
  private readonly fromEmail: string;
  private readonly fromName: string;

  constructor(private readonly configService: ConfigService<AllConfigType>) {
    const apiKey = this.configService.getOrThrow('resend.apiKey', {
      infer: true,
    });
    this.resend = new Resend(apiKey);
    this.fromEmail = this.configService.getOrThrow('resend.fromEmail', {
      infer: true,
    });
    this.fromName = this.configService.getOrThrow('resend.fromName', {
      infer: true,
    });
  }

  async sendMail(options: SendEmailOptions): Promise<void> {
    const { to, subject, text, templatePath, context } = options;
    let { html } = options;

    // If templatePath is provided, compile the template with context
    if (templatePath && context) {
      const template = await fs.readFile(templatePath, 'utf-8');
      html = Handlebars.compile(template, {
        strict: true,
      })(context);
    }

    try {
      // Using any due to Resend SDK type complexity

      const emailPayload: any = {
        from: `${this.fromName} <${this.fromEmail}>`,
        to,
        subject: subject || 'No Subject',
      };

      if (html) {
        emailPayload.html = html;
      }
      if (text) {
        emailPayload.text = text;
      }

      const result = await this.resend.emails.send(emailPayload);

      if (result.error) {
        this.logger.error(`Failed to send email to ${to}:`, result.error);
        throw new Error(result.error.message);
      }

      this.logger.log(`Email sent successfully to ${to}`);
    } catch (error) {
      this.logger.error(`Failed to send email to ${to}:`, error);
      throw error;
    }
  }
}
