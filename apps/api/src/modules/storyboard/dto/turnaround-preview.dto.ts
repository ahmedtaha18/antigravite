import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class TurnaroundPreviewDto {
  @ApiPropertyOptional({ description: 'Saved Character ID for Flow thread persistence' })
  @IsOptional()
  @IsString()
  characterId?: string;

  @ApiPropertyOptional({ description: 'Character name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Character dramatic role' })
  @IsOptional()
  @IsString()
  dramaticRole?: string;

  @ApiPropertyOptional({ description: 'ProductionMedium visual style' })
  @IsOptional()
  @IsString()
  visualStyle?: string;

  @ApiPropertyOptional({ description: 'Prompt consistency tags / visual description' })
  @IsOptional()
  @IsString()
  promptConsistencyTags?: string;

  @ApiPropertyOptional({ description: 'Cultural origin' })
  @IsOptional()
  @IsString()
  origin?: string;

  @ApiPropertyOptional({ description: 'Age group' })
  @IsOptional()
  @IsString()
  ageGroup?: string;

  @ApiPropertyOptional({ description: 'Gender presentation' })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiPropertyOptional({ description: 'Optional model override' })
  @IsOptional()
  @IsString()
  modelId?: string;

  @ApiPropertyOptional({ description: 'Experimental opt-in flag for Flow Autopilot sandbox' })
  @IsOptional()
  @IsBoolean()
  useFlowAutopilot?: boolean;

  @ApiPropertyOptional({ description: 'Alias opt-in flag for Flow Autopilot' })
  @IsOptional()
  @IsBoolean()
  useFlow?: boolean;

  @ApiPropertyOptional({ description: 'Optional direct Google Flow project URL override' })
  @IsOptional()
  @IsString()
  flowProjectUrl?: string;
}

export class FrontCandidatesDto extends TurnaroundPreviewDto {}

export class SingleFrontCandidateDto extends FrontCandidatesDto {
  @ApiProperty({ description: 'Candidate take index (0, 1, or 2)' })
  @IsInt()
  @Min(0)
  @Max(2)
  takeIndex!: number;

  @ApiPropertyOptional({ description: 'Optional seed jitter to force a fresh LCG seed on retry' })
  @IsOptional()
  @IsNumber()
  seedJitter?: number;
}

export class TurnaroundFromHeroDto {
  @ApiPropertyOptional({ description: 'Saved Character ID if editing an existing Vault character' })
  @IsOptional()
  @IsString()
  characterId?: string;

  @ApiPropertyOptional({ description: 'Character name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Character dramatic role' })
  @IsOptional()
  @IsString()
  dramaticRole?: string;

  @ApiPropertyOptional({ description: 'ProductionMedium visual style' })
  @IsOptional()
  @IsString()
  visualStyle?: string;

  @ApiPropertyOptional({ description: 'Prompt consistency tags / visual description' })
  @IsOptional()
  @IsString()
  promptConsistencyTags?: string;

  @ApiPropertyOptional({ description: 'Cultural origin' })
  @IsOptional()
  @IsString()
  origin?: string;

  @ApiPropertyOptional({ description: 'Age group' })
  @IsOptional()
  @IsString()
  ageGroup?: string;

  @ApiPropertyOptional({ description: 'Gender presentation' })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiProperty({ description: 'Selected or uploaded Hero Front image URL' })
  @IsString()
  heroImageUrl!: string;

  @ApiPropertyOptional({ description: 'Optional S3 key of the selected Hero Front image' })
  @IsOptional()
  @IsString()
  heroS3Key?: string;

  @ApiPropertyOptional({ description: 'Locked deterministic hero seed' })
  @IsOptional()
  @IsNumber()
  heroSeed?: number;

  @ApiPropertyOptional({ description: 'Specific angles to generate (defaults to ["SIDE_90", "BACK"])' })
  @IsOptional()
  @IsArray()
  @IsIn(['SIDE_90', 'BACK'], { each: true })
  targetAngles?: ('SIDE_90' | 'BACK')[];

  @ApiPropertyOptional({ description: 'Optional seed jitter for single-angle re-rolls' })
  @IsOptional()
  @IsNumber()
  seedJitter?: number;

  @ApiPropertyOptional({ description: 'Optional model override' })
  @IsOptional()
  @IsString()
  modelId?: string;

  @ApiPropertyOptional({ description: 'Experimental opt-in flag for Flow Autopilot sandbox' })
  @IsOptional()
  @IsBoolean()
  useFlowAutopilot?: boolean;

  @ApiPropertyOptional({ description: 'Alias opt-in flag for Flow Autopilot' })
  @IsOptional()
  @IsBoolean()
  useFlow?: boolean;

  @ApiPropertyOptional({ description: 'Optional direct Google Flow project URL override' })
  @IsOptional()
  @IsString()
  flowProjectUrl?: string;
}

export class CraftCharacterPromptDto {
  @ApiPropertyOptional({ description: 'Character name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Dramatic role' })
  @IsOptional()
  @IsString()
  dramaticRole?: string;

  @ApiPropertyOptional({ description: 'Visual medium key' })
  @IsOptional()
  @IsString()
  visualStyle?: string;

  @ApiPropertyOptional({ description: 'Cultural origin' })
  @IsOptional()
  @IsString()
  origin?: string;

  @ApiPropertyOptional({ description: 'Age group' })
  @IsOptional()
  @IsString()
  ageGroup?: string;

  @ApiPropertyOptional({ description: 'Gender presentation' })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiPropertyOptional({ description: 'Optional Arabic or English notes' })
  @IsOptional()
  @IsString()
  customNotes?: string;
}

export class SyncCastMediumDto {
  @ApiProperty({ description: 'Target visual medium key (LIVE_ACTION, ANIME, ANIMATION_3D, GRAPHIC_NOIR, PERIOD_DRAMA)' })
  @IsString()
  visualStyle!: string;
}

export class DiagnosticImageDto {
  @ApiPropertyOptional({ description: 'Optional test prompt' })
  @IsOptional()
  @IsString()
  prompt?: string;

  @ApiPropertyOptional({ description: 'Optional model ID override' })
  @IsOptional()
  @IsString()
  modelId?: string;
}

export class GenerateLocationConceptArtDto {
  @ApiPropertyOptional({ description: 'Location name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Location atmosphere / environment description' })
  @IsOptional()
  @IsString()
  atmosphere?: string;

  @ApiPropertyOptional({ description: 'Optional crafted or user-supplied prompt consistency tags' })
  @IsOptional()
  @IsString()
  promptTags?: string;

  @ApiPropertyOptional({ description: 'ProductionMedium or Foundry visual style' })
  @IsOptional()
  @IsString()
  visualStyle?: string;

  @ApiPropertyOptional({ description: 'Target aspect ratio (default 16:9)' })
  @IsOptional()
  @IsString()
  aspectRatio?: string;

  @ApiPropertyOptional({ description: 'Opt-in flag for Flow Autopilot browser automation' })
  @IsOptional()
  @IsBoolean()
  useFlowAutopilot?: boolean;

  @ApiPropertyOptional({ description: 'Alias opt-in flag for Flow Autopilot' })
  @IsOptional()
  @IsBoolean()
  useFlow?: boolean;

  @ApiPropertyOptional({ description: 'Optional direct Google Flow project URL override' })
  @IsOptional()
  @IsString()
  flowProjectUrl?: string;

  @ApiPropertyOptional({ description: 'Optional model ID override' })
  @IsOptional()
  @IsString()
  modelId?: string;
}

export class GenerateLocationConceptCandidatesDto extends GenerateLocationConceptArtDto {
  @ApiPropertyOptional({ description: 'Candidate take index (0, 1, or 2) for single-take retry' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2)
  takeIndex?: 0 | 1 | 2;

  @ApiPropertyOptional({ description: 'Optional seed jitter to force a fresh LCG seed on retry' })
  @IsOptional()
  @IsNumber()
  seedJitter?: number;
}

export class GeneratePropConceptCandidatesDto {
  @ApiPropertyOptional({ description: 'Prop name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Prop physical description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Additional prompt consistency tags' })
  @IsOptional()
  @IsString()
  promptTags?: string;

  @ApiPropertyOptional({ description: 'ProductionMedium or Foundry visual style' })
  @IsOptional()
  @IsString()
  visualStyle?: string;

  @ApiPropertyOptional({ description: 'Target aspect ratio (default 16:9)' })
  @IsOptional()
  @IsString()
  aspectRatio?: string;

  @ApiPropertyOptional({ description: 'Opt-in flag for Flow Autopilot browser automation' })
  @IsOptional()
  @IsBoolean()
  useFlowAutopilot?: boolean;

  @ApiPropertyOptional({ description: 'Alias opt-in flag for Flow Autopilot' })
  @IsOptional()
  @IsBoolean()
  useFlow?: boolean;

  @ApiPropertyOptional({ description: 'Optional direct Google Flow project URL override' })
  @IsOptional()
  @IsString()
  flowProjectUrl?: string;

  @ApiPropertyOptional({ description: 'Optional model ID override' })
  @IsOptional()
  @IsString()
  modelId?: string;

  @ApiPropertyOptional({ description: 'Candidate take index (0, 1, or 2) for single-take retry' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2)
  takeIndex?: 0 | 1 | 2;

  @ApiPropertyOptional({ description: 'Optional seed jitter to force a fresh LCG seed on retry' })
  @IsOptional()
  @IsNumber()
  seedJitter?: number;
}

export class CraftVisualAssetPromptDto {
  @ApiProperty({ enum: ['LOCATION', 'PROP'], description: 'Target vault asset type' })
  @IsString()
  @IsIn(['LOCATION', 'PROP'])
  assetType!: 'LOCATION' | 'PROP';

  @ApiProperty({ description: 'Asset name (location or prop title)' })
  @IsString()
  name!: string;

  @ApiProperty({ description: 'Atmosphere or physical prop description' })
  @IsString()
  description!: string;

  @ApiPropertyOptional({ description: 'ProductionMedium or Foundry visual style' })
  @IsOptional()
  @IsString()
  visualStyle?: string;
}
