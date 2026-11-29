import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';

export enum AutoAssembleScope {
  FULL_PROJECT = 'FULL_PROJECT',
  SCENE = 'SCENE',
}

export class AutoAssembleDto {
  @ApiPropertyOptional({ enum: AutoAssembleScope, default: AutoAssembleScope.FULL_PROJECT })
  @IsOptional()
  @IsEnum(AutoAssembleScope)
  scope?: AutoAssembleScope;

  @ApiPropertyOptional({ example: 'scene-uuid', description: 'Required if scope is SCENE' })
  @IsOptional()
  @IsString()
  sceneId?: string;

  @ApiPropertyOptional({ example: false, default: false, description: 'If true, clears existing placed clips before rough-cut build' })
  @IsOptional()
  @IsBoolean()
  overwriteExisting?: boolean;

  @ApiPropertyOptional({ example: true, default: true, description: 'If true, falls back to animatic/keyframe images when video takes are absent' })
  @IsOptional()
  @IsBoolean()
  includeAnimaticKeyframes?: boolean;
}
