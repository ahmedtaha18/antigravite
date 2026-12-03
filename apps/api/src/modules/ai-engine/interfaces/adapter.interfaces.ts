import { ProductionMedium, ProviderCategory, ProviderType } from '@prisma/client';

export interface ProviderCapabilityDescriptor {
  provider: ProviderType;
  category: ProviderCategory;
  modelName: string;
  displayName: string;
  recommendedStyles: ProductionMedium[];
  supportedLanguages: string[];
  supportsVoiceCloning: boolean;
  supportsFirstLastFrame: boolean;
  maxDurationSec: number;
  supportedAspectRatios: string[];
  costPerUnitUSD: number;
  unitType: 'token' | 'image' | 'video_second' | 'audio_second' | 'character';
}

export interface ScriptBreakdownResult {
  lookBible: {
    visualStyle: ProductionMedium;
    colorPalette: string[];
    lightingGuidance: string;
    cameraOptics: string;
    textureDirectives: string;
  };
  scenes: {
    sceneNumber: number;
    heading: string;
    visualDescription: string;
    dialogue: string;
    targetDurationSec: number;
    ambienceCue: string;
    foleyCue: string;
    musicCue: string;
    shots: {
      shotOrder: number;
      segmentLabel: string;
      durationSec: number;
      cameraMovement: string;
      cameraAngle: 'WIDE_ESTABLISHING' | 'MEDIUM' | 'CLOSE_UP' | 'OVER_THE_SHOULDER' | 'INSERT_DETAIL';
      screenPosition: 'LEFT' | 'CENTER' | 'RIGHT';
      eyelineDirection: 'SCREEN_LEFT' | 'SCREEN_RIGHT' | 'CAMERA_DIRECT';
      emotionDirection: string;
      refinedPrompt: string;
      soundCues: { ambience: string; foley: string; music: string };
    }[];
  }[];
}

export interface ImageGenerationResult {
  imageUrl: string;
  revisedPrompt?: string;
  costUSD: number;
  providerUsed?: string;
  modelUsed?: string;
  seedUsed?: number;
  isFallback?: boolean;
  metadata?: Record<string, any>;
}

export interface VideoGenerationResult {
  videoUrl: string;
  durationSec: number;
  lastFrameUrl?: string;
  costUSD: number;
  metadata?: Record<string, any>;
}

export interface AudioGenerationResult {
  audioUrl: string;
  durationSec: number;
  costUSD: number;
  stemCategory: string;
  metadata?: Record<string, any>;
}
