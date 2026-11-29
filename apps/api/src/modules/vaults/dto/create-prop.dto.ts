import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreatePropDto {
  @ApiProperty({ example: 'The Detonator Key', description: 'Prop name' })
  @IsString()
  @IsNotEmpty({ message: 'Prop name is required' })
  name: string;

  @ApiProperty({
    example: 'Heavy brass cylindrical key with engraved serial number 001-ALPHA',
    description: 'Prop description',
  })
  @IsString()
  @IsNotEmpty({ message: 'Description is required' })
  description: string;

  @ApiProperty({
    example: 'Aged brass surface, tarnished metallic sheen, numbered cylinder key on worn leather lanyard',
    description: 'Master prompt tags for AI prop consistency',
  })
  @IsString()
  @IsNotEmpty({ message: 'Prompt tags are required' })
  promptTags: string;

  @ApiPropertyOptional({ example: 'https://cdn.cinecraft.studio/props/key.png', description: 'Reference image URL' })
  @IsOptional()
  @IsString()
  referenceUrl?: string;
}
