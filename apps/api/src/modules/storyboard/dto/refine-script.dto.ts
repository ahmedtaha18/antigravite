import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';

export class RefineScriptDto {
  @ApiProperty({ description: 'Current screenplay text to polish in Tool 1 -> Tool 2 pass' })
  @IsString()
  @IsNotEmpty({ message: 'Screenplay text is required for refinement' })
  screenplay: string;

  @ApiProperty({
    enum: ['DRAMATIC_DIALOGUE', 'VISUAL_CINEMATOGRAPHY', 'PACING_TIGHTEN'],
    example: 'VISUAL_CINEMATOGRAPHY',
  })
  @IsString()
  @IsNotEmpty()
  @IsIn(['DRAMATIC_DIALOGUE', 'VISUAL_CINEMATOGRAPHY', 'PACING_TIGHTEN'])
  refinementMode: string;
}
