import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, IsOptional, IsEnum, IsUUID } from 'class-validator';
import { ProviderType } from '@prisma/client';

export class ScriptBreakdownDto {
  @ApiProperty({
    description: 'Raw screenplay text containing scene headings, action lines, and character dialogue',
    example: 'EXT. NEON ALLEYWAY - NIGHT\n\nRain hammers the asphalt. ELENA (30s) emerges from the steam.\n\nELENA\nThey know we are here.',
  })
  @IsString()
  @IsNotEmpty()
  rawScriptText: string;

  @ApiPropertyOptional({
    description: 'Optional explicit AI provider for breakdown (e.g. GEMINI, OPENAI, ANTHROPIC)',
    enum: ProviderType,
  })
  @IsOptional()
  @IsEnum(ProviderType)
  provider?: ProviderType;

  @ApiPropertyOptional({
    description: 'Optional vault credential ID to use for API authorization',
  })
  @IsOptional()
  @IsUUID()
  credentialId?: string;
}
