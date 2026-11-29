import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { WorkerModule } from './worker.module';

// Polyfill BigInt JSON serialization for Prisma BigInt fields without type casting
Object.defineProperty(BigInt.prototype, 'toJSON', {
  value: function () {
    const intVal = Number(this);
    return Number.isSafeInteger(intVal) ? intVal : this.toString();
  },
  writable: true,
  configurable: true,
});

async function bootstrap() {
  const logger = new Logger('WorkerBootstrap');
  logger.log(`[BULLMQ_WORKER_PID=${process.pid}] Starting CineCraft BullMQ Worker...`);
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  logger.log(
    `[BULLMQ_WORKER_PID=${process.pid}] CineCraft BullMQ Worker started successfully and is listening to 'jobs' and 'export' queues.`,
  );
}

bootstrap().catch((err: unknown) => {
  const errMsg = err instanceof Error ? err.message : String(err);
  console.error(`[BULLMQ_WORKER_PID=${process.pid}] Fatal worker startup error:`, errMsg);
  process.exit(1);
});
