import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';

export class RepairPipelineStageDto {
  @ApiProperty({
    enum: ['RECOMPILE_SAFE_PROMPTS', 'FILL_MISSING_MEDIA', 'SYNC_TIMELINE', 'RENDER_MASTER'],
  })
  @IsString()
  @IsNotEmpty()
  @IsIn(['RECOMPILE_SAFE_PROMPTS', 'FILL_MISSING_MEDIA', 'SYNC_TIMELINE', 'RENDER_MASTER'])
  action: string;
}
