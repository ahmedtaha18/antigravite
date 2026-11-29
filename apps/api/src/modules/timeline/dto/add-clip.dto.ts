import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsNumber, IsObject, IsOptional, IsString, Min } from 'class-validator';
import { ClipType, EndBehavior, TransitionType } from '@prisma/client';

export class AddClipDto {
  @ApiPropertyOptional({ enum: ClipType, default: ClipType.MEDIA })
  @IsOptional()
  @IsEnum(ClipType)
  clipType?: ClipType;

  @ApiPropertyOptional({ example: 'media-asset-uuid' })
  @IsOptional()
  @IsString()
  mediaAssetId?: string;

  @ApiProperty({ example: 0.0, description: 'Timeline placement start time in seconds' })
  @IsNumber()
  @Min(0)
  startTimeSec: number;

  @ApiPropertyOptional({ example: 5.0, description: 'Timeline placement duration in seconds (defaults to media asset duration)' })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  durationSec?: number;

  @ApiPropertyOptional({ example: 0.0, default: 0.0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  trimInSec?: number;

  @ApiPropertyOptional({ example: 5.0 })
  @IsOptional()
  @IsNumber()
  trimOutSec?: number;

  // Text Card fields
  @ApiPropertyOptional({ example: 'CHAPTER ONE: THE CHAIN REACTION' })
  @IsOptional()
  @IsString()
  textContent?: string;

  @ApiPropertyOptional({ example: 'Arial' })
  @IsOptional()
  @IsString()
  fontFamily?: string;

  @ApiPropertyOptional({ example: 48 })
  @IsOptional()
  @IsNumber()
  fontSize?: number;

  @ApiPropertyOptional({ example: '#FFFFFF' })
  @IsOptional()
  @IsString()
  fontColor?: string;

  @ApiPropertyOptional({ example: '#00000080' })
  @IsOptional()
  @IsString()
  boxColor?: string;

  @ApiPropertyOptional({ example: 'BOTTOM_CENTER' })
  @IsOptional()
  @IsString()
  textPosition?: string;

  // J/L Cut offsets
  @ApiPropertyOptional({ example: 0.0, description: 'Audio starts before video (seconds)' })
  @IsOptional()
  @IsNumber()
  jCutOffsetSec?: number;

  @ApiPropertyOptional({ example: 0.0, description: 'Audio continues past video (seconds)' })
  @IsOptional()
  @IsNumber()
  lCutOffsetSec?: number;

  @ApiPropertyOptional({ enum: EndBehavior, default: EndBehavior.CUT_TO_GAP })
  @IsOptional()
  @IsEnum(EndBehavior)
  endBehavior?: EndBehavior;

  @ApiPropertyOptional({ example: 0.0 })
  @IsOptional()
  @IsNumber()
  volumeDb?: number;

  @ApiPropertyOptional({ example: 0.0 })
  @IsOptional()
  @IsNumber()
  fadeInSec?: number;

  @ApiPropertyOptional({ example: 0.0 })
  @IsOptional()
  @IsNumber()
  fadeOutSec?: number;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  playbackSpeed?: number;

  @ApiPropertyOptional({ enum: TransitionType, default: TransitionType.NONE })
  @IsOptional()
  @IsEnum(TransitionType)
  transitionType?: TransitionType;

  @ApiPropertyOptional({ example: 0.0 })
  @IsOptional()
  @IsNumber()
  transitionDurationSec?: number;

  @ApiPropertyOptional({ example: false, description: 'When true, shifts subsequent clips right by clip duration' })
  @IsOptional()
  @IsBoolean()
  ripple?: boolean;

  @ApiPropertyOptional({ example: false, description: 'If audio track exists in media, extracts embedded audio to A1/A3' })
  @IsOptional()
  @IsBoolean()
  extractEmbeddedAudio?: boolean;
}
