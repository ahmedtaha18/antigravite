import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { ProviderType } from '@prisma/client';

export class CreateCredentialDto {
  @ApiProperty({ enum: ProviderType, example: ProviderType.OPENAI, description: 'Target AI Provider' })
  @IsEnum(ProviderType, { message: 'Must be a supported ProviderType' })
  provider: ProviderType;

  @ApiProperty({ example: 'My Production OpenAI Key', description: 'User-friendly label' })
  @IsString()
  @IsNotEmpty({ message: 'Label is required' })
  label: string;

  @ApiProperty({ example: 'sk-proj-abc123xyz789...', description: 'Raw API Key (encrypted at rest)' })
  @IsString()
  @IsNotEmpty({ message: 'API Key is required' })
  apiKey: string;

  @ApiPropertyOptional({ example: 'https://api.openai.com/v1', description: 'Custom/Proxy API base URL' })
  @IsOptional()
  @IsString()
  endpointUrl?: string;

  @ApiPropertyOptional({ example: 'https://api.openai.com/v1', description: 'Alias for endpointUrl' })
  @IsOptional()
  @IsString()
  baseUrl?: string;

  @ApiPropertyOptional({ example: 'gemini-2.5-flash', description: 'Preferred or custom Model ID' })
  @IsOptional()
  @IsString()
  defaultModel?: string;

  @ApiPropertyOptional({ example: 10, description: 'Higher priority credentials are tried first in fallback chains' })
  @IsOptional()
  @IsInt()
  priority?: number;

  @ApiPropertyOptional({ example: 100.0, description: 'Monthly spending cap in USD' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyBudgetUsd?: number;

  @ApiPropertyOptional({ example: 100.0, description: 'Alias for monthlyBudgetUsd' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyCapUsd?: number;

  @ApiPropertyOptional({ example: 50.0, description: 'Initial deposited credit balance in USD' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  initialBalanceUsd?: number;

  @ApiPropertyOptional({ example: 10.0, description: 'Trigger alert when remaining balance/budget falls below this USD value' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  lowBalanceAlertUsd?: number;
}
