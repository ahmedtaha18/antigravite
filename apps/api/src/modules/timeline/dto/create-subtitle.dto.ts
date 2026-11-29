import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsNumber, IsObject, IsOptional, IsString, Min } from 'class-validator';

export class CreateSubtitleDto {
  @ApiProperty({ example: 2.0, description: 'Subtitle cue start time in seconds' })
  @IsNumber()
  @Min(0)
  startTimeSec: number;

  @ApiProperty({ example: 6.5, description: 'Subtitle cue end time in seconds' })
  @IsNumber()
  @Min(0.1)
  endTimeSec: number;

  @ApiProperty({ example: 'We knew the world would not be the same.' })
  @IsString()
  @IsNotEmpty({ message: 'Subtitle text is required' })
  text: string;

  @ApiPropertyOptional({ example: 'OPPENHEIMER' })
  @IsOptional()
  @IsString()
  speakerName?: string;

  @ApiPropertyOptional({
    example: { fontFamily: 'Arial', fontSize: 32, primaryColor: '#FFFFFF', boxColor: '#00000099', verticalPosition: 'BOTTOM' },
  })
  @IsOptional()
  @IsObject()
  style?: Record<string, any>;
}
