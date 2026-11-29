import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Min } from 'class-validator';

export class SplitClipDto {
  @ApiProperty({ example: 2.5, description: 'Exact timeline split timestamp in seconds (must be strictly inside clip start and end)' })
  @IsNumber()
  @Min(0)
  splitAtSec: number;
}
