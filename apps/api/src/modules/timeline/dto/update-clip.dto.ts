import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEnum, IsNumber, IsObject, IsOptional, IsString, Min } from 'class-validator';
import { EndBehavior, TransitionType } from '@prisma/client';

export class UpdateClipDto {
  @ApiPropertyOptional({ example: 'uuid-track-id', description: 'Move clip to a different track in the project' })
  @IsOptional()
  @IsString()
  trackId?: string;

  @ApiPropertyOptional({ example: 2.0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  startTimeSec?: number;

  @ApiPropertyOptional({ example: 5.0, description: 'Duration of the clip in seconds' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  durationSec?: number;

  @ApiPropertyOptional({ example: 8.0 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  endTimelineSec?: number;

  @ApiPropertyOptional({ example: 0.5 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  trimInSec?: number;

  @ApiPropertyOptional({ example: 6.5 })
  @IsOptional()
  @IsNumber()
  trimOutSec?: number;

  @ApiPropertyOptional({ enum: EndBehavior })
  @IsOptional()
  @IsEnum(EndBehavior)
  endBehavior?: EndBehavior;

  @ApiPropertyOptional({ example: -3.0 })
  @IsOptional()
  @IsNumber()
  volumeDb?: number;

  @ApiPropertyOptional({ example: 0.5 })
  @IsOptional()
  @IsNumber()
  fadeInSec?: number;

  @ApiPropertyOptional({ example: 0.5 })
  @IsOptional()
  @IsNumber()
  fadeOutSec?: number;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  playbackSpeed?: number;

  @ApiPropertyOptional({
    example: [
      { timeSec: 0.0, volumeDb: -6.0 },
      { timeSec: 2.0, volumeDb: 0.0 },
    ],
    description: 'Volume keyframe curve automation points',
  })
  @IsOptional()
  @IsArray()
  volumeKeyframes?: Array<{ timeSec: number; volumeDb: number }>;

  @ApiPropertyOptional({
    example: { x: 0, y: 0, scale: 1.0, opacity: 1.0 },
  })
  @IsOptional()
  @IsObject()
  overlayTransform?: Record<string, any>;

  @ApiPropertyOptional({
    example: { type: 'EASE_IN_OUT', startScale: 1.0, endScale: 1.15 },
  })
  @IsOptional()
  @IsObject()
  kenBurnsConfig?: Record<string, any>;

  @ApiPropertyOptional({ enum: TransitionType })
  @IsOptional()
  @IsEnum(TransitionType)
  transitionType?: TransitionType;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  transitionDurationSec?: number;

  @ApiPropertyOptional({ example: false, description: 'Ripple subsequent clips forward or backward on duration/start change' })
  @IsOptional()
  @IsBoolean()
  ripple?: boolean;

  // Text card edits
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  textContent?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fontFamily?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  fontSize?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fontColor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  boxColor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  textPosition?: string;
}
