import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export const INGEST_TARGET_TYPES = [
  'CHARACTER_FRONT',
  'CHARACTER_SIDE',
  'CHARACTER_BACK',
  'LOCATION',
  'PROP',
  'VOICE_PROFILE',
  'SHOT',
  'MEDIA_BIN',
] as const;

export type IngestTargetType = (typeof INGEST_TARGET_TYPES)[number];

export class WatchIngestTargetDto {
  @ApiProperty({ description: 'Target project ID for MediaAsset persistence' })
  @IsUUID()
  projectId: string;

  @ApiProperty({ enum: INGEST_TARGET_TYPES })
  @IsIn(INGEST_TARGET_TYPES)
  targetType: IngestTargetType;

  @ApiPropertyOptional({ description: 'Entity ID (Character, Location, Prop, or Shot)' })
  @IsOptional()
  @IsString()
  targetId?: string;

  @ApiPropertyOptional({ description: 'Human-readable target label for UI status' })
  @IsOptional()
  @IsString()
  targetLabel?: string;

  @ApiPropertyOptional({ example: 'Google Flow', description: 'External studio tool name' })
  @IsOptional()
  @IsString()
  sourceTool?: string;
}

export class UpdateWatchConfigDto {
  @ApiPropertyOptional({ description: 'Enable or disable automatic watch-folder scanning' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: 'Local watch-folder path' })
  @IsOptional()
  @IsString()
  watchDir?: string;

  @ApiPropertyOptional({ type: WatchIngestTargetDto, nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => WatchIngestTargetDto)
  activeTarget?: WatchIngestTargetDto | null;

  @ApiPropertyOptional({ description: 'Set true to clear the currently armed target' })
  @IsOptional()
  @IsBoolean()
  clearTarget?: boolean;
}
