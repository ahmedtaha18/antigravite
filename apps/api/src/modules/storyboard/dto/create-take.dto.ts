import { IsUUID, IsOptional, IsBoolean, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateTakeDto {
  @ApiProperty({ description: 'UUID of the MediaAsset from the Project Media Bin to bind to this shot' })
  @IsUUID()
  mediaAssetId: string;

  @ApiPropertyOptional({ description: 'Optional label for this take' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;

  @ApiPropertyOptional({ description: 'Set as active hero take immediately', default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
