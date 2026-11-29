import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsEnum, IsNumber, Min } from 'class-validator';
import { AspectRatio, ProductionMedium } from '@prisma/client';

export class CreateProjectDto {
  @ApiProperty({ example: 'Oppenheimer: The Quantum Echo', description: 'Cinematic project title' })
  @IsString()
  @IsNotEmpty({ message: 'Project title is required' })
  title: string;

  @ApiProperty({ example: 'Historical Sci-Fi Drama', description: 'Film genre' })
  @IsString()
  @IsNotEmpty({ message: 'Genre is required' })
  genre: string;

  @ApiPropertyOptional({ example: 'A lone physicist racing against time in the desert.', description: 'Logline summary' })
  @IsOptional()
  @IsString()
  logline?: string;

  @ApiPropertyOptional({ enum: AspectRatio, default: AspectRatio.CINEMASCOPE_239, description: 'Cinema aspect ratio' })
  @IsOptional()
  @IsEnum(AspectRatio)
  aspectRatio?: AspectRatio;

  @ApiPropertyOptional({ enum: ProductionMedium, default: ProductionMedium.PHOTOREALISTIC_CINEMA, description: 'Primary visual style medium' })
  @IsOptional()
  @IsEnum(ProductionMedium)
  productionMedium?: ProductionMedium;

  @ApiPropertyOptional({ example: 'LIVE_ACTION_CINEMA', description: 'Template Studio Preset ID' })
  @IsOptional()
  @IsString()
  presetId?: string;

  @ApiPropertyOptional({ example: 'teal-orange', default: 'teal-orange', description: 'Master color grade LUT' })
  @IsOptional()
  @IsString()
  masterColorLut?: string;

  @ApiPropertyOptional({ example: 50.00, default: 10.00, description: 'AI generation budget cap in USD' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  budgetCapUSD?: number;
}
