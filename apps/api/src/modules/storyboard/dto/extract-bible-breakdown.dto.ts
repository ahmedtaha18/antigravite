import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';
import { ProviderType } from '@prisma/client';

export class ExtractBibleBreakdownDto {
  @ApiPropertyOptional({
    description: 'Formatted screenplay text to extract into Production Bible & pre-bound Shots',
  })
  @IsOptional()
  @IsString()
  screenplay?: string;

  @ApiPropertyOptional({
    description: 'Backward-compatible alias for screenplay',
  })
  @IsOptional()
  @IsString()
  rawScriptText?: string;

  @ApiPropertyOptional({ default: true, description: 'Replace existing scenes and shots for this project' })
  @IsOptional()
  @IsBoolean()
  replaceExisting?: boolean;

  @ApiPropertyOptional({ enum: ProviderType })
  @IsOptional()
  @IsEnum(ProviderType)
  provider?: ProviderType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  credentialId?: string;
}
