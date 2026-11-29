import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsNumber, IsOptional, IsString, Min, IsEnum } from 'class-validator';
import { ProductionMedium } from '@prisma/client';

export class CreateSceneDto {
  @ApiProperty({ example: 1, description: 'Scene sequence number' })
  @IsNumber()
  @Min(1)
  sceneNumber: number;

  @ApiProperty({ example: 'INT. COMMAND BUNKER - NIGHT', description: 'Screenplay scene heading' })
  @IsString()
  @IsNotEmpty({ message: 'Heading is required' })
  heading: string;

  @ApiProperty({ example: 'Dim amber lamps illuminate the concrete command center.', description: 'Visual action description' })
  @IsString()
  @IsNotEmpty({ message: 'Visual description is required' })
  visualDescription: string;

  @ApiProperty({ example: 'COMMANDER: The countdown has reached zero.', description: 'Dialogue block' })
  @IsString()
  @IsNotEmpty({ message: 'Dialogue is required' })
  dialogue: string;

  @ApiPropertyOptional({ example: 30.0, default: 30.0, description: 'Target total duration in seconds' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  targetDurationSec?: number;

  @ApiPropertyOptional({ enum: ProductionMedium, description: 'Optional scene-level style medium override' })
  @IsOptional()
  @IsEnum(ProductionMedium)
  productionMedium?: ProductionMedium;

  @ApiPropertyOptional({ example: 'Hum of ventilation, distant siren', description: 'Ambience sound cue' })
  @IsOptional()
  @IsString()
  ambienceCue?: string;

  @ApiPropertyOptional({ example: 'Heavy metallic switch click', description: 'Foley sound cue' })
  @IsOptional()
  @IsString()
  foleyCue?: string;

  @ApiPropertyOptional({ example: 'Sub-bass drone, rising string tension', description: 'Music scoring cue' })
  @IsOptional()
  @IsString()
  musicCue?: string;

  @ApiPropertyOptional({ example: 'character-uuid', description: 'Primary focal character' })
  @IsOptional()
  @IsString()
  characterId?: string;

  @ApiPropertyOptional({ example: 'location-uuid', description: 'Location from Bible Vault' })
  @IsOptional()
  @IsString()
  locationId?: string;
}
