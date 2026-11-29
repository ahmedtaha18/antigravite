import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsNumber, IsOptional, IsString } from 'class-validator';
import { EqPreset } from '@prisma/client';

export class UpdateTrackDto {
  @ApiPropertyOptional({ example: 'Dialogue Master' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isMuted?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isSolo?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isLocked?: boolean;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  volume?: number;

  @ApiPropertyOptional({ example: 0.0 })
  @IsOptional()
  @IsNumber()
  trackGainDb?: number;

  @ApiPropertyOptional({ enum: EqPreset })
  @IsOptional()
  @IsEnum(EqPreset)
  eqPreset?: EqPreset;
}
