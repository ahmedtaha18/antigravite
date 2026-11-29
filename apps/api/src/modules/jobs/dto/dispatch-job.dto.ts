import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator';
import { JobType, ProviderType } from '@prisma/client';

export class DispatchJobDto {
  @ApiProperty({ enum: JobType, example: JobType.AI_IMAGE_GENERATION })
  @IsEnum(JobType)
  jobType: JobType;

  @ApiProperty({ enum: ProviderType, example: ProviderType.FAL_AI })
  @IsEnum(ProviderType)
  provider: ProviderType;

  @ApiPropertyOptional({ example: 'fal-ai/flux-pro' })
  @IsOptional()
  @IsString()
  modelName?: string;

  @ApiPropertyOptional({ example: 'credential-uuid-1' })
  @IsOptional()
  @IsString()
  credentialId?: string;

  @ApiProperty({
    example: { prompt: 'Wide cinematic shot of bunker', durationSec: 6.0 },
    description: 'Job input payload matching the stage',
  })
  @IsObject()
  @IsNotEmpty()
  inputPayload: Record<string, any>;
}
