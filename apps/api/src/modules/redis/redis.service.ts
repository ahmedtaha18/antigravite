import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    const host = this.config.get<string>('REDIS_HOST', 'localhost');
    const port = this.config.get<number>('REDIS_PORT', 6379);
    const password = this.config.get<string>('REDIS_PASSWORD', '');

    try {
      this.client = new Redis({
        host,
        port,
        password: password || undefined,
        lazyConnect: true,
        maxRetriesPerRequest: null,
        enableOfflineQueue: true,
      });

      this.client.on('connect', () => {
        this.logger.log(`✓ Connected to Redis server at ${host}:${port}`);
      });

      this.client.on('error', (err) => {
        this.logger.warn(`Redis client warning: ${err.message}`);
      });

      this.client.connect().catch((err) => {
        this.logger.warn(`Initial Redis connection deferred: ${err.message}`);
      });
    } catch (err) {
      this.logger.warn(`Redis setup deferred: ${err.message}`);
    }
  }

  async onModuleDestroy() {
    if (this.client) {
      await this.client.quit().catch(() => {});
      this.logger.log('Redis client disconnected');
    }
  }

  getClient(): Redis | null {
    return this.client;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (!this.client) return;
    if (ttlSeconds) {
      await this.client.set(key, value, 'EX', ttlSeconds);
    } else {
      await this.client.set(key, value);
    }
  }

  async get(key: string): Promise<string | null> {
    if (!this.client) return null;
    return this.client.get(key);
  }

  async del(key: string): Promise<void> {
    if (!this.client) return;
    await this.client.del(key);
  }

  async checkHealth(): Promise<{ status: 'healthy' | 'unhealthy'; latencyMs: number; error?: string }> {
    const start = Date.now();
    if (!this.client) {
      return { status: 'unhealthy', latencyMs: 0, error: 'Redis client not initialized' };
    }

    try {
      const pong = await this.client.ping();
      if (pong === 'PONG') {
        return { status: 'healthy', latencyMs: Date.now() - start };
      }
      return { status: 'unhealthy', latencyMs: Date.now() - start, error: 'Unexpected ping response' };
    } catch (error) {
      return { status: 'unhealthy', latencyMs: Date.now() - start, error: error.message };
    }
  }
}
