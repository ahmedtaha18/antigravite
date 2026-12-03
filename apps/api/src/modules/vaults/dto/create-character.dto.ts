import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ProductionMedium } from '@prisma/client';

export class CreateCharacterDto {
  @ApiProperty({ example: 'Dr. Robert Vance', description: 'Character name' })
  @IsString()
  @IsNotEmpty({ message: 'Character name is required' })
  name: string;

  @ApiProperty({ example: 'Lead Theoretical Physicist / Protagonist', description: 'Story role' })
  @IsString()
  @IsNotEmpty({ message: 'Role is required' })
  role: string;

  @ApiPropertyOptional({ example: 'Exhausted genius burdened with atomic consequences', description: 'Biography' })
  @IsOptional()
  @IsString()
  bio?: string;

  @ApiProperty({
    example: 'Caucasian male in late 40s, sharp cheekbones, piercing grey eyes, tailored 1940s wool suit',
    description: 'Master prompt tags ensuring AI visual consistency across shots',
  })
  @IsString()
  @IsNotEmpty({ message: 'Prompt tags are required for consistency' })
  promptTags: string;

  @ApiPropertyOptional({ enum: ProductionMedium, default: ProductionMedium.PHOTOREALISTIC_CINEMA })
  @IsOptional()
  @IsEnum(ProductionMedium)
  visualStyle?: ProductionMedium;

  @ApiPropertyOptional({ example: 'https://cdn.cinecraft.studio/turnaround/vance_front.jpg', description: 'Front view reference' })
  @IsOptional()
  @IsString()
  frontReferenceUrl?: string;

  @ApiPropertyOptional({ example: 'https://cdn.cinecraft.studio/turnaround/vance_side.jpg', description: 'Side view profile reference' })
  @IsOptional()
  @IsString()
  sideReferenceUrl?: string;

  @ApiPropertyOptional({ example: 'https://cdn.cinecraft.studio/turnaround/vance_back.jpg', description: 'Back view reference' })
  @IsOptional()
  @IsString()
  backReferenceUrl?: string;

  @ApiPropertyOptional({ example: '<lora:vance_v2:0.85>', description: 'Trained LoRA token or trigger word' })
  @IsOptional()
  @IsString()
  loraToken?: string;

  @ApiPropertyOptional({ example: 'voice-profile-uuid', description: 'Linked VoiceProfile ID from Casting Vault' })
  @IsOptional()
  @IsString()
  defaultVoiceProfileId?: string;

  @ApiPropertyOptional({ example: 'elevenlabs-voice-id-8821', description: 'Legacy raw voice ID' })
  @IsOptional()
  @IsString()
  voiceId?: string;

  @ApiPropertyOptional({ example: 'Deep Cinematic Baritone', description: 'Legacy voice descriptor' })
  @IsOptional()
  @IsString()
  voiceName?: string;

  @ApiPropertyOptional({ example: 'https://cdn.cinecraft.studio/avatars/vance.jpg', description: 'Avatar / Concept art URL' })
  @IsOptional()
  @IsString()
  avatarUrl?: string;

  @ApiPropertyOptional({ example: 'Egyptian (Cairo)', description: 'Cultural origin or ethnic presentation' })
  @IsOptional()
  @IsString()
  origin?: string;

  @ApiPropertyOptional({ example: 'Mid-30s (30-39)', description: 'Character age group' })
  @IsOptional()
  @IsString()
  ageGroup?: string;

  @ApiPropertyOptional({ example: 'Male', description: 'Character gender presentation' })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiPropertyOptional({ example: 'LIVE_ACTION', description: 'Foundry visual medium key' })
  @IsOptional()
  @IsString()
  medium?: string;
}
