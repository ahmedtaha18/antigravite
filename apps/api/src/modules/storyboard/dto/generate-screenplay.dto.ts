import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from 'class-validator';

export class GenerateScreenplayDto {
  @ApiProperty({ example: 'A blind watchmaker in old Cairo discovers a clock that counts backwards.' })
  @IsString()
  @IsNotEmpty({ message: 'Concept is required to generate a screenplay' })
  concept: string;

  @ApiPropertyOptional({ example: 3, minimum: 1, maximum: 12, default: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  targetScenes?: number;

  @ApiPropertyOptional({ example: 'Atmospheric Noir Mystery' })
  @IsOptional()
  @IsString()
  tone?: string;

  @ApiPropertyOptional({ example: 'PHOTOREALISTIC_CINEMA' })
  @IsOptional()
  @IsString()
  visualStyle?: string;
}
