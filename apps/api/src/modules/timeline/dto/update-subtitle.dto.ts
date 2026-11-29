import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsObject, IsOptional, IsString, Min } from 'class-validator';

export class UpdateSubtitleDto {
  @ApiPropertyOptional({ example: 2.5 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  startTimeSec?: number;

  @ApiPropertyOptional({ example: 7.0 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  endTimeSec?: number;

  @ApiPropertyOptional({ example: 'A few people laughed, a few people cried.' })
  @IsOptional()
  @IsString()
  text?: string;

  @ApiPropertyOptional({ example: 'OPPENHEIMER' })
  @IsOptional()
  @IsString()
  speakerName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  style?: Record<string, any>;
}
