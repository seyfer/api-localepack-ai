import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { ActivityLogModule } from './activity-log/activity-log.module';
import { StripeModule } from './stripe/stripe.module';
import databaseConfig from './database/config/database.config';
import stripeConfig from './stripe/config/stripe.config';
import authConfig from './auth/config/auth.config';
import appConfig from './config/app.config';
import resendConfig from './resend/config/resend.config';
import queueConfig from './queue/config/queue.config';
import openaiConfig from './openai/config/openai.config';
import path from 'path';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HeaderResolver, I18nModule } from 'nestjs-i18n';
import { TypeOrmConfigService } from './database/typeorm-config.service';
import { MailModule } from './mail/mail.module';
import { HomeModule } from './home/home.module';
import { DataSource, DataSourceOptions } from 'typeorm';
import { AllConfigType } from './config/config.type';
import { SessionModule } from './session/session.module';
import { ResendModule } from './resend/resend.module';
import { QueueModule } from './queue/queue.module';
import { OrdersModule } from './orders/orders.module';
import { TranslationsModule } from './translations/translations.module';
import { OpenAIModule } from './openai/openai.module';
import { SupportModule } from './support/support.module';

// TODO: Re-enable when Google OAuth is needed
// import { AuthGoogleModule } from './auth-google/auth-google.module';
// import googleConfig from './auth-google/config/google.config';
import fileConfig from './config/file.config';

const infrastructureDatabaseModule = TypeOrmModule.forRootAsync({
  useClass: TypeOrmConfigService,
  dataSourceFactory: async (options: DataSourceOptions) => {
    return new DataSource(options).initialize();
  },
});

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60000, limit: 60 }],
    }),
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        databaseConfig,
        authConfig,
        appConfig,
        resendConfig,
        queueConfig,
        stripeConfig,
        openaiConfig,
        fileConfig,
        // TODO: Re-enable when Google OAuth is needed
        // googleConfig,
      ],
      envFilePath: ['.env'],
    }),
    ScheduleModule.forRoot(),
    infrastructureDatabaseModule,
    I18nModule.forRootAsync({
      useFactory: (configService: ConfigService<AllConfigType>) => ({
        fallbackLanguage: configService.getOrThrow('app.fallbackLanguage', {
          infer: true,
        }),
        loaderOptions: {
          path: path.join(__dirname, 'i18n'),
          watch: false,
        },
      }),
      resolvers: [
        {
          use: HeaderResolver,
          useFactory: (configService: ConfigService<AllConfigType>) => {
            return [
              configService.get('app.headerLanguage', {
                infer: true,
              }),
            ];
          },
          inject: [ConfigService],
        },
      ],
      imports: [ConfigModule],
      inject: [ConfigService],
    }),
    UsersModule,
    AuthModule,
    SessionModule,
    MailModule,
    ResendModule,
    QueueModule,
    HomeModule,
    ActivityLogModule,
    StripeModule,
    OrdersModule,
    TranslationsModule,
    OpenAIModule,
    SupportModule,
    // TODO: Re-enable when Google OAuth is needed
    // FilesModule,
    // AuthGoogleModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
