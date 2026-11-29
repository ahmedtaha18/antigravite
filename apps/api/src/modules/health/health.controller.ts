import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { StorageService } from '../storage/storage.service';
import { Public } from '../auth/decorators/public.decorator';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: StorageService
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Check live platform health (PostgreSQL, Redis, MinIO S3)' })
  @ApiResponse({ status: 200, description: 'Health check completed successfully' })
  async check(@Res() res: Response) {
    const [dbHealth, redisHealth, storageHealth] = await Promise.all([
      this.prisma.checkHealth(),
      this.redis.checkHealth(),
      this.storage.checkHealth()
    ]);

    const isAllHealthy =
      dbHealth.status === 'healthy' &&
      redisHealth.status === 'healthy' &&
      storageHealth.status === 'healthy';

    const payload = {
      status: isAllHealthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      version: '1.0.0',
      uptimeSec: Math.floor(process.uptime()),
      services: {
        database: {
          provider: 'PostgreSQL',
          ...dbHealth
        },
        redis: {
          provider: 'Redis',
          ...redisHealth
        },
        storage: {
          provider: 'MinIO / S3',
          bucket: this.storage.getBucketName(),
          ...storageHealth
        }
      }
    };

    return res.status(HttpStatus.OK).json(payload);
  }
}
