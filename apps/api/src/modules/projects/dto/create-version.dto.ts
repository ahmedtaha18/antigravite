import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateVersionDto {
  @ApiProperty({ example: 'v1.0.0-rough-cut', description: 'Unique semantic version tag' })
  @IsString()
  @IsNotEmpty({ message: 'Version tag is required' })
  versionTag: string;

  @ApiPropertyOptional({
    example: 'First assembly cut before master color grading',
    description: 'Snapshot description and notes',
  })
  @IsOptional()
  @IsString()
  description?: string;
}
