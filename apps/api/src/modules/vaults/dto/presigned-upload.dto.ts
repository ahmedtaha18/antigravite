import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, IsIn } from 'class-validator';

export class PresignedUploadDto {
  @ApiProperty({ example: 'character_concept.png', description: 'Original file name' })
  @IsString()
  @IsNotEmpty({ message: 'Filename is required' })
  filename: string;

  @ApiProperty({ example: 'image/png', description: 'MIME type of the media asset' })
  @IsString()
  @IsNotEmpty({ message: 'MIME type is required' })
  mimeType: string;

  @ApiProperty({
    example: 'characters',
    enum: ['characters', 'locations', 'props', 'voices', 'assets'],
    description: 'Vault category for organization',
  })
  @IsIn(['characters', 'locations', 'props', 'voices', 'assets'], {
    message: 'Entity category must be characters, locations, props, voices, or assets',
  })
  entityType: 'characters' | 'locations' | 'props' | 'voices' | 'assets';
}
