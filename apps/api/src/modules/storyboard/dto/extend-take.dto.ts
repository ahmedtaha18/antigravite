import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class ExtendTakeDto {
  @ApiProperty({ example: 6.0, default: 6.0, description: 'Duration in seconds of the continuation segment' })
  @IsNumber()
  @Min(1)
  durationSec: number;

  @ApiPropertyOptional({ example: 'The camera pushes past the terminal as sparks begin to cascade', description: 'Action progression prompt' })
  @IsOptional()
  @IsString()
  promptAddition?: string;
}
