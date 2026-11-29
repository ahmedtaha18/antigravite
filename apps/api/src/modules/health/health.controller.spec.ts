import { HealthController } from './health.controller';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { StorageService } from '../storage/storage.service';
import { HttpStatus } from '@nestjs/common';

describe('HealthController (/api/v1/health)', () => {
  let controller: HealthController;
  let mockPrisma: Partial<PrismaService>;
  let mockRedis: Partial<RedisService>;
  let mockStorage: Partial<StorageService>;

  beforeEach(() => {
    mockPrisma = {
      checkHealth: jest.fn().mockResolvedValue({ status: 'healthy', latencyMs: 3 })
    };
    mockRedis = {
      checkHealth: jest.fn().mockResolvedValue({ status: 'healthy', latencyMs: 1 })
    };
    mockStorage = {
      checkHealth: jest.fn().mockResolvedValue({ status: 'healthy', latencyMs: 5 }),
      getBucketName: jest.fn().mockReturnValue('cinecraft-assets')
    };

    controller = new HealthController(
      mockPrisma as PrismaService,
      mockRedis as RedisService,
      mockStorage as StorageService
    );
  });

  it('should return 200 OK with status "healthy" when all services are healthy', async () => {
    const mockJson = jest.fn();
    const mockStatus = jest.fn().mockReturnValue({ json: mockJson });
    const mockRes = { status: mockStatus } as any;

    await controller.check(mockRes);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.OK);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'healthy',
        version: '1.0.0',
        services: expect.objectContaining({
          database: expect.objectContaining({ status: 'healthy' }),
          redis: expect.objectContaining({ status: 'healthy' }),
          storage: expect.objectContaining({ status: 'healthy', bucket: 'cinecraft-assets' })
        })
      })
    );
  });

  it('should return status "degraded" when any infrastructure service fails', async () => {
    mockPrisma.checkHealth = jest.fn().mockResolvedValue({
      status: 'unhealthy',
      latencyMs: 12,
      error: 'Connection timeout'
    });

    const mockJson = jest.fn();
    const mockStatus = jest.fn().mockReturnValue({ json: mockJson });
    const mockRes = { status: mockStatus } as any;

    await controller.check(mockRes);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.OK);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'degraded',
        services: expect.objectContaining({
          database: expect.objectContaining({ status: 'unhealthy', error: 'Connection timeout' })
        })
      })
    );
  });
});
