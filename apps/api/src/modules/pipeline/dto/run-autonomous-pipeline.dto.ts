import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class RunAutonomousPipelineDto {
  @ApiPropertyOptional({ description: 'Optional film concept to generate a screenplay in Stage 1' })
  @IsOptional()
  @IsString()
  concept?: string;

  @ApiPropertyOptional({ description: 'Optional existing screenplay to parse in Stage 2' })
  @IsOptional()
  @IsString()
  screenplay?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 8, default: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8)
  targetScenes?: number;

  @ApiPropertyOptional({ description: 'Optional dramatic tone' })
  @IsOptional()
  @IsString()
  tone?: string;

  @ApiPropertyOptional({ description: 'Optional Tool 1 -> Tool 2 screenplay refinement mode' })
  @IsOptional()
  @IsString()
  refinementMode?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  generateVisuals?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  generateAudio?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  renderMaster?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  skipExistingAssets?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  preserveManualTimelineEdits?: boolean;

  @ApiPropertyOptional({ description: 'Optional FFmpeg LUT color grade' })
  @IsOptional()
  @IsString()
  colorGrade?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  burnSubtitles?: boolean;
}
