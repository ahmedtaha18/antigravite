import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class UpdateMarkerDto {
  @ApiPropertyOptional({ example: 14.0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  timeSec?: number;

  @ApiPropertyOptional({ example: 'Color match verified' })
  @IsOptional()
  @IsString()
  label?: string;

  @ApiPropertyOptional({ example: '#00CC66' })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({ example: 'Graded in DaVinci' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isResolved?: boolean;
}
