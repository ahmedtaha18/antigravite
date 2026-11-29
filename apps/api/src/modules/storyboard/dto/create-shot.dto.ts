import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class CreateShotDto {
  @ApiProperty({ example: 1, description: 'Shot ordering within the scene' })
  @IsNumber()
  @Min(1)
  shotOrder: number;

  @ApiProperty({ example: '1A: Wide Establishing Master', description: 'Descriptive segment label' })
  @IsString()
  @IsNotEmpty({ message: 'Segment label is required' })
  segmentLabel: string;

  @ApiPropertyOptional({ example: 6.0, default: 6.0, description: 'Shot duration in seconds (typically 5s–8s)' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  durationSec?: number;

  @ApiPropertyOptional({ example: 'Slow Dolly In', default: 'Slow Dolly In' })
  @IsOptional()
  @IsString()
  cameraMovement?: string;

  @ApiPropertyOptional({ example: 'WIDE_ESTABLISHING', enum: ['WIDE_ESTABLISHING', 'MEDIUM', 'CLOSE_UP', 'OVER_THE_SHOULDER', 'INSERT_DETAIL'] })
  @IsOptional()
  @IsString()
  cameraAngle?: string;

  @ApiPropertyOptional({ example: 'CENTER', enum: ['LEFT', 'CENTER', 'RIGHT'], description: '180-degree spatial screen positioning' })
  @IsOptional()
  @IsString()
  screenPosition?: string;

  @ApiPropertyOptional({ example: 'CAMERA_DIRECT', enum: ['SCREEN_LEFT', 'SCREEN_RIGHT', 'CAMERA_DIRECT'] })
  @IsOptional()
  @IsString()
  eyelineDirection?: string;

  @ApiPropertyOptional({ example: 'Solemn tension, unblinking focus' })
  @IsOptional()
  @IsString()
  emotionDirection?: string;

  @ApiProperty({ example: 'Wide shot of bunker command center, glowing oscilloscope dials', description: 'Director prompt description' })
  @IsString()
  @IsNotEmpty({ message: 'Refined prompt is required' })
  refinedPrompt: string;

  @ApiPropertyOptional({ description: 'Bound Location ID from Vault & Casting', nullable: true })
  @IsOptional()
  @IsString()
  locationId?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Bound Character IDs from Vault & Casting' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  characterIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Bound Prop IDs from Vault & Casting' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  propIds?: string[];

  @ApiPropertyOptional({ description: 'Bound VoiceProfile ID for spoken dialogue', nullable: true })
  @IsOptional()
  @IsString()
  voiceProfileId?: string | null;

  @ApiPropertyOptional({ description: 'Explicit compiled prompt override' })
  @IsOptional()
  @IsString()
  compiledPrompt?: string;

  @ApiPropertyOptional({ description: 'Spoken dialogue line for this shot' })
  @IsOptional()
  @IsString()
  spokenDialogue?: string;

  @ApiPropertyOptional({ description: 'Apply locationId and characterIds across all shots in the parent Scene' })
  @IsOptional()
  @IsBoolean()
  applyToScene?: boolean;

  @ApiPropertyOptional({ description: 'When true, keep manual prompt without overwriting compiledPrompt' })
  @IsOptional()
  @IsBoolean()
  preserveRawPrompt?: boolean;
}
