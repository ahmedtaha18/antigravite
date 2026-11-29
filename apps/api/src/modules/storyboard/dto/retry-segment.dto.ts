import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class RetrySegmentDto {
  @ApiPropertyOptional({ example: 'Sharper focus on hands inserting key, less motion blur', description: 'Surgical prompt refinement' })
  @IsOptional()
  @IsString()
  refinedPrompt?: string;
}
