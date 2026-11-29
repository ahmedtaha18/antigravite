import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class CreateMarkerDto {
  @ApiProperty({ example: 12.5, description: 'Timeline position in seconds' })
  @IsNumber()
  @Min(0)
  timeSec: number;

  @ApiProperty({ example: 'Check grading match on close-up' })
  @IsString()
  @IsNotEmpty({ message: 'Label is required' })
  label: string;

  @ApiPropertyOptional({ example: '#FFCC00', default: '#FFCC00' })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({ example: 'Oppenheimer eye light needs more contrast to match master shot' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isResolved?: boolean;
}
