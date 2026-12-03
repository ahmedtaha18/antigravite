import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator';
import { VoiceCategory, VoiceAgeGroup, VocalStyle } from '@prisma/client';

export class CreateVoiceProfileDto {
  @ApiProperty({ example: 'General Thaddeus Vance', description: 'Voice profile name' })
  @IsString()
  @IsNotEmpty({ message: 'Name is required' })
  name: string;

  @ApiPropertyOptional({ enum: VoiceCategory, default: VoiceCategory.HUMAN })
  @IsOptional()
  @IsEnum(VoiceCategory)
  category?: VoiceCategory;

  @ApiPropertyOptional({ enum: VoiceAgeGroup, default: VoiceAgeGroup.MIDDLE_AGED })
  @IsOptional()
  @IsEnum(VoiceAgeGroup)
  ageGroup?: VoiceAgeGroup;

  @ApiPropertyOptional({ example: 'Male', description: 'Gender identification' })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiPropertyOptional({ example: 'en-US', default: 'en-US', description: 'Primary spoken language/dialect (e.g. ar-EG, ar-SA, en-US)' })
  @IsOptional()
  @IsString()
  language?: string;

  @ApiPropertyOptional({ example: 'Midwestern American', description: 'Regional accent or dialect' })
  @IsOptional()
  @IsString()
  dialect?: string;

  @ApiPropertyOptional({ enum: VocalStyle, default: VocalStyle.NATURALISTIC_REALISM })
  @IsOptional()
  @IsEnum(VocalStyle)
  vocalStyle?: VocalStyle;

  @ApiPropertyOptional({ example: 'Resonant, gravelly baritone with commanding military cadence', description: 'Descriptive vocal traits' })
  @IsOptional()
  @IsString()
  vocalTraits?: string;

  @ApiPropertyOptional({
    example: { elevenlabs: 'pNInz6obpgDQGcFmaJgB', openai: 'onyx', cartesia: 'a0e99841-438c-4a64-b679-ae501e7d6091' },
    description: 'Direct provider voice IDs mapped by provider name',
  })
  @IsOptional()
  @IsObject()
  providerVoiceMappings?: Record<string, string>;

  @ApiPropertyOptional({ example: 'asset-uuid-clone-sample', description: 'MinIO MediaAsset ID used for zero-shot voice cloning' })
  @IsOptional()
  @IsString()
  cloneSampleAssetId?: string;
}
