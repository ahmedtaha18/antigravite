import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { ProviderCategory, ProviderType } from '@prisma/client';

export class EstimateCostDto {
  @ApiProperty({ enum: ProviderType, example: ProviderType.RUNWAY })
  @IsEnum(ProviderType)
  provider: ProviderType;

  @ApiProperty({ enum: ProviderCategory, example: ProviderCategory.VIDEO_GENERATION })
  @IsEnum(ProviderCategory)
  category: ProviderCategory;

  @ApiProperty({ example: 'gen-3-alpha', description: 'Selected Model Name' })
  @IsString()
  @IsNotEmpty({ message: 'Model name is required' })
  modelName: string;

  @ApiProperty({ example: 10, description: 'Calculation units (seconds for video/audio, count for images, tokens/chars for text)' })
  @IsNumber()
  @Min(0.1)
  units: number;

  @ApiPropertyOptional({ example: 'project-uuid-1', description: 'Optional project ID to check against project budget cap' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({ example: 'credential-uuid-1', description: 'Optional credential ID to check against user monthly budget/balance' })
  @IsOptional()
  @IsString()
  credentialId?: string;
}
