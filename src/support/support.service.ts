import { Injectable, Logger } from '@nestjs/common';
import { ResendService } from '../resend/resend.service';
import { SupportRequestDto } from './dto/support-request.dto';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);
  private readonly supportEmail = 'support@localepack.dev';

  constructor(private readonly resendService: ResendService) {}

  async sendSupportRequest(dto: SupportRequestDto): Promise<void> {
    const { name, email, orderId, message } = dto;

    const subject = orderId
      ? `[Support] Order ${orderId} — from ${email}`
      : `[Support] New request from ${email}`;

    const lines = [
      `<h2>New Support Request</h2>`,
      `<p><strong>From:</strong> ${escapeHtml(name || 'Not provided')} &lt;${escapeHtml(email)}&gt;</p>`,
      orderId ? `<p><strong>Order ID:</strong> ${escapeHtml(orderId)}</p>` : '',
      `<hr />`,
      `<p>${escapeHtml(message).replace(/\n/g, '<br />')}</p>`,
    ].filter(Boolean);

    const text = [
      `New Support Request`,
      `From: ${name || 'Not provided'} <${email}>`,
      orderId ? `Order ID: ${orderId}` : '',
      `---`,
      message,
    ]
      .filter(Boolean)
      .join('\n');

    await this.resendService.sendMail({
      to: this.supportEmail,
      subject,
      html: lines.join('\n'),
      text,
    });

    this.logger.log(`Support request sent from ${email}`);
  }
}
