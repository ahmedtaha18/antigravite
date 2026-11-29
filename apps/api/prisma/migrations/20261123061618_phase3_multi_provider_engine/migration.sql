-- CreateEnum
CREATE TYPE "ProductionMedium" AS ENUM ('PHOTOREALISTIC_CINEMA', 'ANIMATION_3D', 'ANIME_2D', 'CARTOON_2D', 'STOP_MOTION_CLAY', 'HYBRID_MIXED');

-- CreateEnum
CREATE TYPE "VoiceCategory" AS ENUM ('HUMAN', 'ANIMAL', 'CREATURE');

-- CreateEnum
CREATE TYPE "VoiceAgeGroup" AS ENUM ('CHILD', 'TEEN', 'YOUNG_ADULT', 'MIDDLE_AGED', 'ELDERLY', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "VocalStyle" AS ENUM ('NATURALISTIC_REALISM', 'THEATRICAL_CARTOON', 'EXPRESSIVE_ANIME');

-- CreateEnum
CREATE TYPE "AssetOrigin" AS ENUM ('AI_GENERATED', 'USER_UPLOAD');

-- CreateEnum
CREATE TYPE "StemCategory" AS ENUM ('IMAGE', 'VIDEO', 'DIALOGUE_TTS', 'ANIMAL_CREATURE_SFX', 'AMBIENCE_NATURE', 'FOLEY_ACTION', 'SCORE_MUSIC', 'VOCAL_SONG');

-- CreateEnum
CREATE TYPE "ProviderType" AS ENUM ('OPENAI', 'GEMINI', 'ANTHROPIC', 'ELEVENLABS', 'CARTESIA', 'RUNWAY', 'LUMA', 'KLING', 'SYNC_LABS', 'SUNO', 'UDIO', 'FAL_AI', 'OPENROUTER', 'REPLICATE', 'CUSTOM_COMPATIBLE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "JobType" ADD VALUE 'AI_AUDIO_FOLEY';
ALTER TYPE "JobType" ADD VALUE 'AI_AUDIO_MUSIC';
ALTER TYPE "JobType" ADD VALUE 'AI_LIP_SYNC';
ALTER TYPE "JobType" ADD VALUE 'AI_VIDEO_EXTEND';
ALTER TYPE "JobType" ADD VALUE 'AI_SEGMENT_RETRY';
ALTER TYPE "JobType" ADD VALUE 'MEDIA_INSPECT_CONFIRM';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ProviderCategory" ADD VALUE 'AUDIO_MUSIC';
ALTER TYPE "ProviderCategory" ADD VALUE 'AUDIO_FOLEY';
ALTER TYPE "ProviderCategory" ADD VALUE 'LIP_SYNC';

-- AlterTable
ALTER TABLE "characters" ADD COLUMN     "backReferenceUrl" TEXT,
ADD COLUMN     "defaultVoiceProfileId" TEXT,
ADD COLUMN     "frontReferenceUrl" TEXT,
ADD COLUMN     "sideReferenceUrl" TEXT,
ADD COLUMN     "visualStyle" "ProductionMedium";

-- AlterTable
ALTER TABLE "cost_logs" ADD COLUMN     "credentialId" TEXT,
ADD COLUMN     "stemCategory" "StemCategory";

-- AlterTable
ALTER TABLE "locations" ADD COLUMN     "acousticProfile" JSONB,
ADD COLUMN     "visualStyle" "ProductionMedium";

-- AlterTable
ALTER TABLE "media_assets" ADD COLUMN     "fps" DOUBLE PRECISION,
ADD COLUMN     "origin" "AssetOrigin" NOT NULL DEFAULT 'AI_GENERATED',
ADD COLUMN     "stemCategory" "StemCategory" NOT NULL DEFAULT 'IMAGE',
ADD COLUMN     "thumbnailAssetId" TEXT;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "presetId" TEXT,
ADD COLUMN     "productionMedium" "ProductionMedium" NOT NULL DEFAULT 'PHOTOREALISTIC_CINEMA';

-- AlterTable
ALTER TABLE "scenes" ADD COLUMN     "ambienceCue" TEXT,
ADD COLUMN     "foleyCue" TEXT,
ADD COLUMN     "lookBible" JSONB,
ADD COLUMN     "musicCue" TEXT,
ADD COLUMN     "productionMedium" "ProductionMedium";

-- AlterTable
ALTER TABLE "shots" ADD COLUMN     "cameraAngle" TEXT,
ADD COLUMN     "emotionDirection" TEXT,
ADD COLUMN     "eyelineDirection" TEXT,
ADD COLUMN     "screenPosition" TEXT,
ADD COLUMN     "soundCues" JSONB;

-- CreateTable
CREATE TABLE "voice_profiles" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "VoiceCategory" NOT NULL DEFAULT 'HUMAN',
    "ageGroup" "VoiceAgeGroup" NOT NULL DEFAULT 'YOUNG_ADULT',
    "gender" TEXT,
    "language" TEXT NOT NULL DEFAULT 'en-US',
    "dialect" TEXT,
    "vocalStyle" "VocalStyle" NOT NULL DEFAULT 'NATURALISTIC_REALISM',
    "vocalTraits" TEXT,
    "providerVoiceMappings" JSONB,
    "cloneSampleAssetId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "voice_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shot_takes" (
    "id" TEXT NOT NULL,
    "shotId" TEXT NOT NULL,
    "takeNumber" INTEGER NOT NULL,
    "label" TEXT,
    "stemCategory" "StemCategory" NOT NULL DEFAULT 'VIDEO',
    "origin" "AssetOrigin" NOT NULL DEFAULT 'AI_GENERATED',
    "mediaAssetId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "generationParams" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shot_takes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shot_segments" (
    "id" TEXT NOT NULL,
    "takeId" TEXT NOT NULL,
    "segmentIndex" INTEGER NOT NULL,
    "durationSec" DOUBLE PRECISION NOT NULL,
    "mediaAssetId" TEXT,
    "status" "JobStatus" NOT NULL DEFAULT 'QUEUED',
    "lastFrameAssetId" TEXT,
    "prompt" TEXT,
    "costUSD" DECIMAL(10,4) NOT NULL DEFAULT 0.00,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shot_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_credentials" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "ProviderType" NOT NULL,
    "label" TEXT NOT NULL,
    "encryptedApiKey" TEXT NOT NULL,
    "maskedKeyHint" TEXT NOT NULL,
    "endpointUrl" TEXT,
    "monthlyBudgetUsd" DECIMAL(10,2),
    "initialBalanceUsd" DECIMAL(10,2),
    "currentSpendUsd" DECIMAL(10,4) NOT NULL DEFAULT 0.00,
    "liveRemainingBalanceUsd" DECIMAL(10,2),
    "lowBalanceAlertUsd" DECIMAL(10,2),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastVerifiedAt" TIMESTAMP(3),
    "lastBalanceSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shot_takes_shotId_takeNumber_key" ON "shot_takes"("shotId", "takeNumber");

-- CreateIndex
CREATE UNIQUE INDEX "shot_segments_takeId_segmentIndex_key" ON "shot_segments"("takeId", "segmentIndex");

-- CreateIndex
CREATE UNIQUE INDEX "user_credentials_userId_provider_label_key" ON "user_credentials"("userId", "provider", "label");

-- AddForeignKey
ALTER TABLE "characters" ADD CONSTRAINT "characters_defaultVoiceProfileId_fkey" FOREIGN KEY ("defaultVoiceProfileId") REFERENCES "voice_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_profiles" ADD CONSTRAINT "voice_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shot_takes" ADD CONSTRAINT "shot_takes_shotId_fkey" FOREIGN KEY ("shotId") REFERENCES "shots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shot_takes" ADD CONSTRAINT "shot_takes_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shot_segments" ADD CONSTRAINT "shot_segments_takeId_fkey" FOREIGN KEY ("takeId") REFERENCES "shot_takes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shot_segments" ADD CONSTRAINT "shot_segments_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shot_segments" ADD CONSTRAINT "shot_segments_lastFrameAssetId_fkey" FOREIGN KEY ("lastFrameAssetId") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_credentials" ADD CONSTRAINT "user_credentials_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_logs" ADD CONSTRAINT "cost_logs_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "user_credentials"("id") ON DELETE SET NULL ON UPDATE CASCADE;
