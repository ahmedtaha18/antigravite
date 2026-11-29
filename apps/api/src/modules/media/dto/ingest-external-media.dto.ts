import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, IsUrl, IsOptional, IsEnum } from 'class-validator';
import { AssetType, StemCategory } from '@prisma/client';

export class IngestExternalMediaDto {
  @ApiProperty({ description: 'Public or presigned URL of the external media source' })
  @IsUrl()
  @IsNotEmpty()
  sourceUrl: string;

  @ApiProperty({ enum: AssetType, description: 'Type of asset (VIDEO, AUDIO, IMAGE, SCRIPT)' })
  @IsEnum(AssetType)
  assetType: AssetType;

  @ApiPropertyOptional({ enum: StemCategory, description: 'Optional audio/video stem category' })
  @IsOptional()
  @IsEnum(StemCategory)
  stemCategory?: StemCategory;

  @ApiPropertyOptional({ description: 'Optional human-readable label or file name' })
  @IsOptional()
  @IsString()
  label?: string;
}
