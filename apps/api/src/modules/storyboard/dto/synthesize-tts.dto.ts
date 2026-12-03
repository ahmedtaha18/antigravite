import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class SynthesizeTtsDto {
  @ApiPropertyOptional({ description: 'Optional override text for TTS synthesis' })
  @IsOptional()
  @IsString()
  text?: string;

  @ApiPropertyOptional({ description: 'Optional sample text for Voice Profile audition' })
  @IsOptional()
  @IsString()
  sampleText?: string;

  @ApiPropertyOptional({ description: 'Optional Gemini voice actor name (e.g. Charon, Kore)' })
  @IsOptional()
  @IsString()
  voiceName?: string;

  @ApiPropertyOptional({ description: 'Dialect/accent preset ID (e.g. EGYPTIAN_ARABIC)' })
  @IsOptional()
  @IsString()
  accent?: string;

  @ApiPropertyOptional({ description: 'Custom dialect refinement instruction' })
  @IsOptional()
  @IsString()
  customAccent?: string;

  @ApiPropertyOptional({ description: 'Emotion preset ID' })
  @IsOptional()
  @IsString()
  emotion?: string;

  @ApiPropertyOptional({ description: 'Pacing preset ID' })
  @IsOptional()
  @IsString()
  pacing?: string;

  @ApiPropertyOptional({ description: 'Optional scene subtext direction' })
  @IsOptional()
  @IsString()
  subtextNote?: string;

  @ApiPropertyOptional({ description: 'When true, locks selected casting settings onto VoiceProfile' })
  @IsOptional()
  @IsBoolean()
  lockAsDefault?: boolean;
}

export class AuditionVoiceDto extends SynthesizeTtsDto {}
