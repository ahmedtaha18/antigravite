import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ImportSrtDto {
  @ApiProperty({
    example: '1\n00:00:01,000 --> 00:00:04,000\nHello world!\n\n2\n00:00:04,500 --> 00:00:08,000\nWelcome to CineCraft Studio.',
    description: 'Raw SRT string content',
  })
  @IsString()
  @IsNotEmpty({ message: 'SRT content is required' })
  srtContent: string;

  @ApiPropertyOptional({ example: false, default: false, description: 'If true, removes existing subtitle cues before importing' })
  @IsOptional()
  @IsBoolean()
  overwriteExisting?: boolean;
}
