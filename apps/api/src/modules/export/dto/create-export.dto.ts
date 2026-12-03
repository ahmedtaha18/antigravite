import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';
import {
  ExportPreset,
  ColorGradePreset,
  LoudnessNorm,
  SubtitleExportMode,
  SocialCropMode,
} from '@prisma/client';

export class CreateExportDto {
  @ApiProperty({
    enum: ExportPreset,
    example: ExportPreset.WEB_MASTER_1080P,
    description: 'Master export format target',
  })
  @IsEnum(ExportPreset)
  exportPreset: ExportPreset;

  @ApiPropertyOptional({
    enum: ColorGradePreset,
    default: ColorGradePreset.NONE,
    description: 'Unified color grading profile pass',
  })
  @IsOptional()
  @IsEnum(ColorGradePreset)
  colorGradePreset?: ColorGradePreset;

  @ApiPropertyOptional({ example: 'lut-asset-uuid', description: 'Optional custom .cube 3D LUT media asset' })
  @IsOptional()
  @IsString()
  lutAssetId?: string;

  @ApiPropertyOptional({ example: false, default: false, description: 'Apply cinematic 2.39:1 letterbox matte' })
  @IsOptional()
  @IsBoolean()
  cinemaLetterbox?: boolean;

  @ApiPropertyOptional({ example: true, default: true, description: 'Auto-duck music/ambience under dialogue' })
  @IsOptional()
  @IsBoolean()
  autoDuckingEnabled?: boolean;

  @ApiPropertyOptional({ enum: LoudnessNorm, default: LoudnessNorm.EBU_R128_WEB })
  @IsOptional()
  @IsEnum(LoudnessNorm)
  loudnessNorm?: LoudnessNorm;

  @ApiPropertyOptional({ enum: SubtitleExportMode, default: SubtitleExportMode.NONE })
  @IsOptional()
  @IsEnum(SubtitleExportMode)
  subtitleMode?: SubtitleExportMode;

  @ApiPropertyOptional({
    enum: SocialCropMode,
    description: 'Required if exportPreset is SOCIAL_VERTICAL_9_16',
  })
  @IsOptional()
  @IsEnum(SocialCropMode)
  cropMode?: SocialCropMode;

  @ApiPropertyOptional({
    example: 'NATURAL_CINEMA',
    description: 'Optional FFmpeg cinema LUT grade: NATURAL_CINEMA | TEAL_AND_ORANGE | MOODY_NOIR | GOLDEN_DESERT',
  })
  @IsOptional()
  @IsString()
  colorGrade?: string;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description: 'Optional Windows-safe FFmpeg subtitle burn-in',
  })
  @IsOptional()
  @IsBoolean()
  burnSubtitles?: boolean;
}
