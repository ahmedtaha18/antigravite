import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { TrackType, EqPreset } from '@prisma/client';

export class CreateTrackDto {
  @ApiProperty({ enum: TrackType, example: TrackType.VIDEO_V2_OVERLAY })
  @IsEnum(TrackType)
  trackType: TrackType;

  @ApiPropertyOptional({ example: 'V2 B-Roll Overlay' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  trackOrder?: number;

  @ApiPropertyOptional({ example: 1.0, default: 1.0 })
  @IsOptional()
  @IsNumber()
  volume?: number;

  @ApiPropertyOptional({ example: 0.0, default: 0.0 })
  @IsOptional()
  @IsNumber()
  trackGainDb?: number;

  @ApiPropertyOptional({ enum: EqPreset, default: EqPreset.FLAT })
  @IsOptional()
  @IsEnum(EqPreset)
  eqPreset?: EqPreset;
}
