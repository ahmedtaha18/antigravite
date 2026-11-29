import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { StemCategory } from '@prisma/client';

export class ConfirmMediaUploadDto {
  @ApiProperty({ example: 'projects/proj-id/media/video/1700000000-clip.mp4', description: 'S3 Key where object was uploaded' })
  @IsString()
  @IsNotEmpty({ message: 's3Key is required' })
  s3Key: string;

  @ApiProperty({ enum: StemCategory, example: StemCategory.VIDEO })
  @IsEnum(StemCategory)
  stemCategory: StemCategory;

  @ApiProperty({ example: 'video/mp4' })
  @IsString()
  @IsNotEmpty({ message: 'mimeType is required' })
  mimeType: string;

  @ApiProperty({ example: 10485760, description: 'File size in bytes' })
  @IsNumber()
  @Min(1)
  fileSizeBytes: number;

  @ApiPropertyOptional({ example: 14.5, description: 'Duration in seconds' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  durationSec?: number;

  @ApiPropertyOptional({ example: 3840, description: 'Pixel width' })
  @IsOptional()
  @IsNumber()
  width?: number;

  @ApiPropertyOptional({ example: 2160, description: 'Pixel height' })
  @IsOptional()
  @IsNumber()
  height?: number;

  @ApiPropertyOptional({ example: 24.0, description: 'Frames per second' })
  @IsOptional()
  @IsNumber()
  fps?: number;

  @ApiPropertyOptional({ example: 'shot-uuid-1', description: 'Optional initial Shot assignment' })
  @IsOptional()
  @IsString()
  shotId?: string;
}
