import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { AiCapability } from '../../../common/ai/gemini-discovery';

export class ProbeCredentialDto {
  @ApiPropertyOptional({ example: 'black-forest-labs/FLUX.1-schnell', description: 'Optional target model ID to probe' })
  @IsOptional()
  @IsString()
  modelId?: string;

  @ApiPropertyOptional({ enum: ['IMAGE', 'TEXT', 'AUDIO', 'VIDEO'], default: 'IMAGE' })
  @IsOptional()
  @IsIn(['IMAGE', 'TEXT', 'AUDIO', 'VIDEO'])
  capability?: AiCapability;
}
