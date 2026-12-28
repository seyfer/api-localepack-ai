import 'dotenv/config';
import {
  ClassSerializerInterceptor,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory, Reflector } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { useContainer } from 'class-validator';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { WorkersModule } from './workers/workers.module';
import validationOptions from './utils/validation-options';
import { AllConfigType } from './config/config.type';
import { ResolvePromisesInterceptor } from './utils/serializer.interceptor';
import { AppRole, isKnownAppRole, parseAppRole } from './config/app-role.enum';
import { isKnownWorkerType, parseWorkerType } from './config/worker-type.enum';

const role = parseAppRole(process.env.ROLE);
const workerType = parseWorkerType(process.env.WORKER_TYPE);

async function bootstrapApi() {
  const app = await NestFactory.create(AppModule, {
    rawBody: true, // Required for Stripe webhook signature verification
  });

  app.use(helmet());

  const configService = app.get(ConfigService<AllConfigType>);
  const frontendDomain = configService.get('app.frontendDomain', {
    infer: true,
  });

  app.enableCors({
    origin: frontendDomain
      ? [frontendDomain, 'http://localhost:3001']
      : ['http://localhost:3001'],
    credentials: true,
  });

  useContainer(app.select(AppModule), { fallbackOnErrors: true });

  app.enableShutdownHooks();
  app.setGlobalPrefix(
    configService.getOrThrow('app.apiPrefix', { infer: true }),
    {
      exclude: ['/'],
    },
  );
  app.enableVersioning({
    type: VersioningType.URI,
  });
  app.useGlobalPipes(new ValidationPipe(validationOptions));
  app.useGlobalInterceptors(
    // ResolvePromisesInterceptor is used to resolve promises in responses because class-transformer can't do it
    // https://github.com/typestack/class-transformer/issues/549
    new ResolvePromisesInterceptor(),
    new ClassSerializerInterceptor(app.get(Reflector)),
  );

  if (process.env.NODE_ENV !== 'production') {
    const options = new DocumentBuilder()
      .setTitle('API')
      .setDescription('API docs')
      .setVersion('1.0')
      .addBearerAuth()
      .addGlobalParameters({
        in: 'header',
        required: false,
        name: process.env.APP_HEADER_LANGUAGE || 'x-custom-lang',
        schema: {
          example: 'en',
        },
      })
      .build();

    const document = SwaggerModule.createDocument(app, options);
    SwaggerModule.setup('docs', app, document);
  }

  const port = configService.getOrThrow('app.port', { infer: true });
  await app.listen(port);
  console.log(`API server running on port ${port} (ROLE=${role})`);
}

async function bootstrapWorkers() {
  const workerApp = await NestFactory.createApplicationContext(WorkersModule);
  await workerApp.init();
  console.log(`Workers started (ROLE=${role}, WORKER_TYPE=${workerType})`);
}

async function bootstrap() {
  console.log(`Starting with ROLE=${role}, WORKER_TYPE=${workerType}`);

  if (!isKnownAppRole(process.env.ROLE)) {
    console.warn(
      `Unknown ROLE="${process.env.ROLE}". Use ROLE=api, ROLE=worker, or ROLE=all. Defaulting to api.`,
    );
  }

  if (!isKnownWorkerType(process.env.WORKER_TYPE) && process.env.WORKER_TYPE) {
    console.warn(
      `Unknown WORKER_TYPE="${process.env.WORKER_TYPE}". Valid values: file-processor, translation-scheduler, translator, zipper, all. Defaulting to all.`,
    );
  }

  const runWorkers = role === AppRole.Worker || role === AppRole.All;
  const runApi =
    role === AppRole.Api ||
    role === AppRole.All ||
    !isKnownAppRole(process.env.ROLE);

  if (runWorkers) {
    await bootstrapWorkers();
  }

  if (runApi) {
    await bootstrapApi();
  }
}

void bootstrap();
