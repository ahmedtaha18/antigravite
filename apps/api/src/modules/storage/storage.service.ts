import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  PutObjectCommand,
  PutBucketPolicyCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import * as fs from 'fs';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private s3Client: S3Client | null = null;
  private bucketName: string;

  constructor(private readonly config: ConfigService) {
    this.bucketName = this.config.get<string>('S3_BUCKET_NAME', 'cinecraft-assets');
  }

  onModuleInit() {
    const endpoint = this.config.get<string>('S3_ENDPOINT', 'http://localhost:9000');
    const region = this.config.get<string>('S3_REGION', 'us-east-1');
    const accessKeyId = this.config.get<string>('S3_ACCESS_KEY', 'minio_admin');
    const secretAccessKey = this.config.get<string>('S3_SECRET_KEY', 'minio_secure_password');
    const forcePathStyle = this.config.get<string>('S3_FORCE_PATH_STYLE', 'true') === 'true';

    try {
      this.s3Client = new S3Client({
        endpoint,
        region,
        credentials: {
          accessKeyId,
          secretAccessKey
        },
        forcePathStyle
      });
      this.logger.log(`✓ Initialized S3 Storage Client pointing to: ${endpoint}`);
    } catch (err) {
      this.logger.warn(`S3 Storage initialization deferred: ${err.message}`);
    }
  }

  getClient(): S3Client | null {
    return this.s3Client;
  }

  getBucketName(): string {
    return this.bucketName;
  }

  async ensureBucketExists(): Promise<void> {
    if (!this.s3Client) return;
    try {
      await this.s3Client.send(new HeadBucketCommand({ Bucket: this.bucketName }));
    } catch (err) {
      this.logger.log(`Bucket "${this.bucketName}" not found. Creating it...`);
      try {
        await this.s3Client.send(new CreateBucketCommand({ Bucket: this.bucketName }));
        this.logger.log(`✓ Bucket "${this.bucketName}" created successfully`);
      } catch (createErr) {
        this.logger.warn(`Failed to auto-create bucket: ${createErr.message}`);
      }
    }

    try {
      const publicReadPolicy = JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Sid: 'PublicRead',
            Effect: 'Allow',
            Principal: '*',
            Action: ['s3:GetObject'],
            Resource: [`arn:aws:s3:::${this.bucketName}/*`],
          },
        ],
      });
      await this.s3Client.send(
        new PutBucketPolicyCommand({
          Bucket: this.bucketName,
          Policy: publicReadPolicy,
        }),
      );
    } catch (policyErr: any) {
      this.logger.debug(`Bucket policy notice: ${policyErr.message}`);
    }
  }

  getPublicUrl(key: string): string {
    const endpoint = this.config.get<string>('S3_ENDPOINT', 'http://localhost:9000').replace(/\/+$/, '');
    const encodedKey = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${endpoint}/${this.bucketName}/${encodedKey}`;
  }

  async generatePresignedUploadUrl(
    key: string,
    contentType: string,
    expiresInSec = 900,
  ): Promise<{ uploadUrl: string; s3Key: string; publicUrl: string }> {
    if (!this.s3Client) {
      throw new Error('S3 client is not initialized');
    }
    await this.ensureBucketExists();
    const command = new PutObjectCommand({
      Bucket: this.bucketName,
      Key: key,
      ContentType: contentType,
    });
    const uploadUrl = await getSignedUrl(this.s3Client, command, { expiresIn: expiresInSec });
    const publicUrl = this.getPublicUrl(key);
    return { uploadUrl, s3Key: key, publicUrl };
  }

  async uploadBuffer(
    key: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<{ s3Key: string; publicUrl: string }> {
    if (!this.s3Client) {
      throw new Error('S3 client is not initialized');
    }
    await this.ensureBucketExists();
    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );
    const publicUrl = this.getPublicUrl(key);
    return { s3Key: key, publicUrl };
  }

  async downloadToFile(key: string, destPath: string): Promise<void> {
    if (!this.s3Client) {
      throw new Error('S3 client is not initialized');
    }
    const response = await this.s3Client.send(
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }),
    );
    if (!response.Body) {
      throw new Error(`Empty S3 object body for key: ${key}`);
    }
    await pipeline(response.Body as Readable, fs.createWriteStream(destPath));
  }

  async getObjectBuffer(key: string): Promise<{ buffer: Buffer; mimeType: string }> {
    if (!this.s3Client) {
      throw new Error('S3 client is not initialized');
    }
    const response = await this.s3Client.send(
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }),
    );
    if (!response.Body) {
      throw new Error(`Empty S3 object body for key: ${key}`);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of response.Body as AsyncIterable<Buffer | Uint8Array | string>) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
    }
    return {
      buffer: Buffer.concat(chunks),
      mimeType: response.ContentType || 'image/png',
    };
  }

  async deleteObject(key: string): Promise<void> {
    if (!this.s3Client) {
      throw new Error('S3 client is not initialized');
    }
    await this.s3Client.send(
      new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }),
    );
  }

  async checkHealth(): Promise<{ status: 'healthy' | 'unhealthy'; latencyMs: number; error?: string }> {
    const start = Date.now();
    if (!this.s3Client) {
      return { status: 'unhealthy', latencyMs: 0, error: 'S3 client not initialized' };
    }

    try {
      await this.ensureBucketExists();
      await this.s3Client.send(new HeadBucketCommand({ Bucket: this.bucketName }));
      return {
        status: 'healthy',
        latencyMs: Date.now() - start
      };
    } catch (error) {
      return {
        status: 'unhealthy',
        latencyMs: Date.now() - start,
        error: error.message
      };
    }
  }
}
