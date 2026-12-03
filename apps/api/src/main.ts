import { NestFactory } from '@nestjs/core';
import { INestApplication, ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';

// Polyfill BigInt JSON serialization for Prisma BigInt fields (e.g. fileSizeBytes) without type casting
Object.defineProperty(BigInt.prototype, 'toJSON', {
  value: function () {
    const intVal = Number(this);
    return Number.isSafeInteger(intVal) ? intVal : this.toString();
  },
  writable: true,
  configurable: true,
});

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  logger.log(`[API_SERVER_PID=${process.pid}] Initializing CineCraft Studio API Server...`);
  const app = await NestFactory.create(AppModule);

  // Global API Prefix
  const apiPrefix = process.env.API_PREFIX || '/api/v1';
  app.setGlobalPrefix(apiPrefix);

  // Enable CORS
  const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';
  app.enableCors({
    origin: corsOrigin,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true
  });

  // Global DTO Validation Pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      transformOptions: {
        enableImplicitConversion: true
      }
    })
  );

  // Global Filters & Interceptors
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());

  // Swagger Documentation Setup
  const config = new DocumentBuilder()
    .setTitle('CineCraft Studio Core API')
    .setDescription('Enterprise Full-Stack AI Film Production Platform API')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  if (process.env.NODE_ENV !== 'production') {
    const fs = await import('fs');
    const path = await import('path');
    const telemetryJs = path.join(__dirname, '__dev_telemetry__', 'bootstrap.js');
    const telemetryTs = path.join(__dirname, '__dev_telemetry__', 'bootstrap.ts');
    const telemetryEntry = fs.existsSync(telemetryJs) ? telemetryJs : fs.existsSync(telemetryTs) ? telemetryTs : null;
    if (telemetryEntry) {
      const mod = require(telemetryEntry) as {
        initBackendDevTelemetry?: (nestApp: INestApplication) => void;
      };
      mod.initBackendDevTelemetry?.(app);
    }
  }

  const port = process.env.PORT || 4000;
  await app.listen(port);

  logger.log(`🚀 CineCraft Studio API running at: http://localhost:${port}${apiPrefix}`);
  logger.log(`📚 Swagger documentation available at: http://localhost:${port}/api/docs`);
}

bootstrap();
