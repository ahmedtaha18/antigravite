import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ProductionMedium, ProviderType } from '@prisma/client';

export class GenerateVaultImageDto {
  @ApiProperty({ example: 'Cinematic portrait of Elena Vance, cyberpunk detective, dramatic neon rim lighting' })
  @IsString()
  @IsNotEmpty({ message: 'Prompt is required for AI image generation' })
  prompt: string;

  @ApiPropertyOptional({ example: '1:1', default: '1:1' })
  @IsOptional()
  @IsString()
  aspectRatio?: string;

  @ApiPropertyOptional({ enum: ProviderType })
  @IsOptional()
  @IsEnum(ProviderType)
  provider?: ProviderType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  credentialId?: string;

  @ApiPropertyOptional({ example: 'black-forest-labs/FLUX.1-schnell', description: 'Optional model ID override' })
  @IsOptional()
  @IsString()
  modelId?: string;

  @ApiPropertyOptional({ enum: ProductionMedium, default: ProductionMedium.PHOTOREALISTIC_CINEMA })
  @IsOptional()
  @IsEnum(ProductionMedium)
  medium?: ProductionMedium;
}
