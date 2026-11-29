import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ImportTakeDto {
  @ApiProperty({ example: 'asset-uuid-101', description: 'MediaAsset ID to import onto shot' })
  @IsString()
  @IsNotEmpty({ message: 'mediaAssetId is required' })
  mediaAssetId: string;

  @ApiPropertyOptional({ example: 'Imported Practical Camera B-Roll', description: 'Take label' })
  @IsOptional()
  @IsString()
  label?: string;

  @ApiPropertyOptional({ example: true, description: 'Immediately activate this take for NLE / playback' })
  @IsOptional()
  @IsBoolean()
  activate?: boolean;
}
