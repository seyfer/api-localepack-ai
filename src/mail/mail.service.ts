import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { I18nContext } from 'nestjs-i18n';
import { MailData } from './interfaces/mail-data.interface';

import { MaybeType } from '../utils/types/maybe.type';
import { ResendService } from '../resend/resend.service';
import path from 'path';
import { AllConfigType } from '../config/config.type';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    private readonly resendService: ResendService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  async userSignUp(mailData: MailData<{ hash: string }>): Promise<void> {
    const i18n = I18nContext.current();
    let emailConfirmTitle: MaybeType<string>;
    let text1: MaybeType<string>;
    let text2: MaybeType<string>;
    let text3: MaybeType<string>;

    if (i18n) {
      [emailConfirmTitle, text1, text2, text3] = await Promise.all([
        i18n.t('common.confirmEmail'),
        i18n.t('confirm-email.text1'),
        i18n.t('confirm-email.text2'),
        i18n.t('confirm-email.text3'),
      ]);
    }

    const url = new URL(
      this.configService.getOrThrow('app.frontendDomain', {
        infer: true,
      }) + '/confirm-email',
    );
    url.searchParams.set('hash', mailData.data.hash);

    await this.resendService.sendMail({
      to: mailData.to,
      subject: emailConfirmTitle || 'Confirm Email',
      text: `${url.toString()} ${emailConfirmTitle}`,
      templatePath: path.join(__dirname, 'mail-templates', 'activation.hbs'),
      context: {
        title: emailConfirmTitle,
        url: url.toString(),
        actionTitle: emailConfirmTitle,
        app_name: this.configService.get('app.name', { infer: true }),
        text1,
        text2,
        text3,
      },
    });
  }

  async forgotPassword(
    mailData: MailData<{ hash: string; tokenExpires: number }>,
  ): Promise<void> {
    const i18n = I18nContext.current();
    let resetPasswordTitle: MaybeType<string>;
    let text1: MaybeType<string>;
    let text2: MaybeType<string>;
    let text3: MaybeType<string>;
    let text4: MaybeType<string>;

    if (i18n) {
      [resetPasswordTitle, text1, text2, text3, text4] = await Promise.all([
        i18n.t('common.resetPassword'),
        i18n.t('reset-password.text1'),
        i18n.t('reset-password.text2'),
        i18n.t('reset-password.text3'),
        i18n.t('reset-password.text4'),
      ]);
    }

    const url = new URL(
      this.configService.getOrThrow('app.frontendDomain', {
        infer: true,
      }) + '/password-change',
    );
    url.searchParams.set('hash', mailData.data.hash);
    url.searchParams.set('expires', mailData.data.tokenExpires.toString());

    await this.resendService.sendMail({
      to: mailData.to,
      subject: resetPasswordTitle || 'Reset Password',
      text: `${url.toString()} ${resetPasswordTitle}`,
      templatePath: path.join(
        __dirname,
        'mail-templates',
        'reset-password.hbs',
      ),
      context: {
        title: resetPasswordTitle,
        url: url.toString(),
        actionTitle: resetPasswordTitle,
        app_name: this.configService.get('app.name', {
          infer: true,
        }),
        text1,
        text2,
        text3,
        text4,
      },
    });
  }

  async confirmNewEmail(mailData: MailData<{ hash: string }>): Promise<void> {
    const i18n = I18nContext.current();
    let emailConfirmTitle: MaybeType<string>;
    let text1: MaybeType<string>;
    let text2: MaybeType<string>;
    let text3: MaybeType<string>;

    if (i18n) {
      [emailConfirmTitle, text1, text2, text3] = await Promise.all([
        i18n.t('common.confirmEmail'),
        i18n.t('confirm-new-email.text1'),
        i18n.t('confirm-new-email.text2'),
        i18n.t('confirm-new-email.text3'),
      ]);
    }

    const url = new URL(
      this.configService.getOrThrow('app.frontendDomain', {
        infer: true,
      }) + '/confirm-new-email',
    );
    url.searchParams.set('hash', mailData.data.hash);

    await this.resendService.sendMail({
      to: mailData.to,
      subject: emailConfirmTitle || 'Confirm Email',
      text: `${url.toString()} ${emailConfirmTitle}`,
      templatePath: path.join(
        __dirname,
        'mail-templates',
        'confirm-new-email.hbs',
      ),
      context: {
        title: emailConfirmTitle,
        url: url.toString(),
        actionTitle: emailConfirmTitle,
        app_name: this.configService.get('app.name', { infer: true }),
        text1,
        text2,
        text3,
      },
    });
  }

  /**
   * Send order payment confirmation email
   * Called after successful Stripe checkout for translation orders
   */
  async orderPaymentConfirmation(
    mailData: MailData<{ orderUUID: string; amount: string }>,
  ): Promise<void> {
    const frontendDomain = this.configService.getOrThrow('app.frontendDomain', {
      infer: true,
    });
    const appName = this.configService.get('app.name', { infer: true });

    const orderStatusUrl = `${frontendDomain}/order/${mailData.data.orderUUID}`;

    await this.resendService.sendMail({
      to: mailData.to,
      subject: 'Payment Confirmed - Your Translation Order is Processing',
      text: `Thank you for your payment of $${mailData.data.amount}. Your translation order is now being processed. Track your order at: ${orderStatusUrl}`,
      templatePath: path.join(
        __dirname,
        'mail-templates',
        'order-confirmation.hbs',
      ),
      context: {
        title: 'Payment Confirmed',
        app_name: appName,
        orderUUID: mailData.data.orderUUID,
        amount: mailData.data.amount,
        orderStatusUrl,
      },
    });

    this.logger.log(`Order confirmation email sent to ${mailData.to}`);
  }

  /**
   * Send order refund confirmation email
   * Called after a refund is issued via admin or Stripe Dashboard
   */
  async orderRefundConfirmation(
    mailData: MailData<{ orderUUID: string; amount: string }>,
  ): Promise<void> {
    const frontendDomain = this.configService.getOrThrow('app.frontendDomain', {
      infer: true,
    });
    const appName = this.configService.get('app.name', { infer: true });

    const orderStatusUrl = `${frontendDomain}/order/${mailData.data.orderUUID}`;

    await this.resendService.sendMail({
      to: mailData.to,
      subject: 'Refund Confirmed - Your Translation Order Has Been Refunded',
      text: `Your refund of $${mailData.data.amount} has been processed. The amount will be returned to your original payment method. Order ID: ${mailData.data.orderUUID}`,
      templatePath: path.join(__dirname, 'mail-templates', 'order-refund.hbs'),
      context: {
        title: 'Refund Confirmed',
        app_name: appName,
        orderUUID: mailData.data.orderUUID,
        amount: mailData.data.amount,
        orderStatusUrl,
      },
    });

    this.logger.log(`Order refund confirmation email sent to ${mailData.to}`);
  }

  /**
   * Send translation complete email when ZIP is ready for download
   * Called by ZIP generation worker when all translations are complete
   */
  async translationComplete(
    mailData: MailData<{
      orderUUID: string;
      languageCount: number;
      downloadUrl: string;
    }>,
  ): Promise<void> {
    const frontendDomain = this.configService.getOrThrow('app.frontendDomain', {
      infer: true,
    });
    const appName = this.configService.get('app.name', { infer: true });

    const orderUrl = `${frontendDomain}/order/${mailData.data.orderUUID}`;

    await this.resendService.sendMail({
      to: mailData.to,
      subject: 'Your LocalePack Translations Are Ready!',
      text: `Great news! Your project has been translated to ${mailData.data.languageCount} languages. Download your translations at: ${mailData.data.downloadUrl}`,
      templatePath: path.join(
        __dirname,
        'mail-templates',
        'translation-complete.hbs',
      ),
      context: {
        title: 'Your Translations Are Ready!',
        app_name: appName,
        orderUUID: mailData.data.orderUUID,
        languageCount: mailData.data.languageCount,
        downloadUrl: mailData.data.downloadUrl,
        orderUrl,
      },
    });

    this.logger.log(`Translation complete email sent to ${mailData.to}`);
  }

  /**
   * Send abandoned cart reminder email (24h after CREATED without payment)
   * Called by AbandonedCartService cron job
   */
  async abandonedCartReminder(
    mailData: MailData<{
      orderUUID: string;
      languageCount: number;
      totalPrice: string;
    }>,
  ): Promise<void> {
    const frontendDomain = this.configService.getOrThrow('app.frontendDomain', {
      infer: true,
    });
    const appName = this.configService.get('app.name', { infer: true });

    const checkoutUrl = `${frontendDomain}/checkout/${mailData.data.orderUUID}`;

    await this.resendService.sendMail({
      to: mailData.to,
      subject: 'Complete Your LocalePack Translation Order',
      text: `You started a translation order but didn't complete checkout. Your file and settings are still saved. Complete your order at: ${checkoutUrl}`,
      templatePath: path.join(
        __dirname,
        'mail-templates',
        'abandoned-cart.hbs',
      ),
      context: {
        title: 'Complete Your Order',
        app_name: appName,
        orderUUID: mailData.data.orderUUID,
        languageCount: mailData.data.languageCount,
        totalPrice: mailData.data.totalPrice,
        checkoutUrl,
      },
    });

    this.logger.log(`Abandoned cart reminder email sent to ${mailData.to}`);
  }
}
