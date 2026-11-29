import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsString } from 'class-validator';
import { StemCategory } from '@prisma/client';

export class PresignMediaUploadDto {
  @ApiProperty({ example: 'cinematic_b_roll.mp4', description: 'Original file name' })
  @IsString()
  @IsNotEmpty({ message: 'Filename is required' })
  filename: string;

  @ApiProperty({ example: 'video/mp4', description: 'File MIME type' })
  @IsString()
  @IsNotEmpty({ message: 'MIME type is required' })
  mimeType: string;

  @ApiPropertyOptional({ enum: StemCategory, default: StemCategory.VIDEO, description: 'Media stem classification' })
  @IsEnum(StemCategory)
  stemCategory: StemCategory;
}
