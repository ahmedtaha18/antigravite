import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ProductionMedium } from '@prisma/client';

export class CreateLocationDto {
  @ApiProperty({ example: 'Los Alamos Bunker Omega', description: 'Location name' })
  @IsString()
  @IsNotEmpty({ message: 'Location name is required' })
  name: string;

  @ApiProperty({
    example: 'Claustrophobic reinforced concrete bunker with flickering amber incandescent lamps',
    description: 'Atmospheric description',
  })
  @IsString()
  @IsNotEmpty({ message: 'Atmosphere is required' })
  atmosphere: string;

  @ApiProperty({
    example: 'Brutalist concrete walls, vintage oscilloscope gauges, chalkboards with differential equations',
    description: 'Master prompt tags ensuring spatial consistency',
  })
  @IsString()
  @IsNotEmpty({ message: 'Prompt tags are required' })
  promptTags: string;

  @ApiPropertyOptional({ enum: ProductionMedium, default: ProductionMedium.PHOTOREALISTIC_CINEMA })
  @IsOptional()
  @IsEnum(ProductionMedium)
  visualStyle?: ProductionMedium;

  @ApiPropertyOptional({
    example: { roomTone: 'Low subterranean electrical hum with occasional distant metallic drips', reverb: 'chamber' },
    description: 'Acoustic spatial profile for automated sound design',
  })
  @IsOptional()
  acousticProfile?: Record<string, any>;

  @ApiPropertyOptional({ example: 'https://cdn.cinecraft.studio/locations/bunker-day.jpg', description: 'Day reference URL' })
  @IsOptional()
  @IsString()
  dayVariantUrl?: string;

  @ApiPropertyOptional({ example: 'https://cdn.cinecraft.studio/locations/bunker-night.jpg', description: 'Night reference URL' })
  @IsOptional()
  @IsString()
  nightVariantUrl?: string;
}
