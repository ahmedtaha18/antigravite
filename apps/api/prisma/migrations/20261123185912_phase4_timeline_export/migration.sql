-- CreateEnum
CREATE TYPE "EqPreset" AS ENUM ('FLAT', 'DIALOGUE_CLARITY', 'TELEPHONE_RADIO', 'CAVE_REVERB');

-- CreateEnum
CREATE TYPE "ClipType" AS ENUM ('MEDIA', 'TEXT_CARD');

-- CreateEnum
CREATE TYPE "EndBehavior" AS ENUM ('CUT_TO_GAP', 'HOLD_LAST_FRAME', 'PING_PONG_LOOP', 'AUTO_SPEED_FIT');

-- CreateEnum
CREATE TYPE "TransitionType" AS ENUM ('NONE', 'CUT', 'CROSS_DISSOLVE', 'FADE_BLACK', 'DIP_WHITE');

-- CreateEnum
CREATE TYPE "ExportPreset" AS ENUM ('DRAFT_480P_FAST', 'PREVIEW_ANIMATIC_720P', 'WEB_MASTER_1080P', 'CINEMA_MASTER_4K', 'SOCIAL_VERTICAL_9_16', 'AUDIO_STEMS_BUNDLE', 'NLE_TIMELINE_INTERCHANGE');

-- CreateEnum
CREATE TYPE "ExportStatus" AS ENUM ('QUEUED', 'RUNNING_QC', 'CONFORMING_MEDIA', 'RENDERING_SCENES', 'GRADING_COLOR', 'MIXING_AUDIO', 'MUXING_MASTER', 'UPLOADING_ARTIFACTS', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ColorGradePreset" AS ENUM ('NONE', 'CINEMATIC_TEAL_ORANGE', 'WARM_FILM_35MM', 'NOIR_MONOCHROME', 'VIBRANT_ANIMATION');

-- CreateEnum
CREATE TYPE "LoudnessNorm" AS ENUM ('NONE', 'EBU_R128_WEB', 'EBU_R128_CINEMA');

-- CreateEnum
CREATE TYPE "SubtitleExportMode" AS ENUM ('NONE', 'SIDECAR_SRT', 'SOFT_SUBTITLE_TRACK', 'BURNED_IN');

-- CreateEnum
CREATE TYPE "SocialCropMode" AS ENUM ('SMART_SPEAKER_FOCUS', 'BLURRED_LETTERBOX');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TrackType" ADD VALUE 'VIDEO_V2_OVERLAY';
ALTER TYPE "TrackType" ADD VALUE 'AUDIO_A1_DIALOGUE';
ALTER TYPE "TrackType" ADD VALUE 'AUDIO_A2_MUSIC';
ALTER TYPE "TrackType" ADD VALUE 'AUDIO_A3_SFX_FOLEY';
ALTER TYPE "TrackType" ADD VALUE 'AUDIO_A4_AMBIENCE';
ALTER TYPE "TrackType" ADD VALUE 'CUSTOM';

-- DropForeignKey
ALTER TABLE "timeline_clips" DROP CONSTRAINT "timeline_clips_mediaAssetId_fkey";

-- DropIndex
DROP INDEX "timeline_tracks_projectId_trackType_key";

-- AlterTable
ALTER TABLE "timeline_clips" ADD COLUMN     "boxColor" TEXT DEFAULT '#00000080',
ADD COLUMN     "clipType" "ClipType" NOT NULL DEFAULT 'MEDIA',
ADD COLUMN     "endBehavior" "EndBehavior" NOT NULL DEFAULT 'CUT_TO_GAP',
ADD COLUMN     "fadeInSec" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
ADD COLUMN     "fadeOutSec" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
ADD COLUMN     "fontColor" TEXT DEFAULT '#FFFFFF',
ADD COLUMN     "fontFamily" TEXT DEFAULT 'Arial',
ADD COLUMN     "fontSize" INTEGER DEFAULT 48,
ADD COLUMN     "kenBurnsConfig" JSONB,
ADD COLUMN     "overlayTransform" JSONB,
ADD COLUMN     "playbackSpeed" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
ADD COLUMN     "textContent" TEXT,
ADD COLUMN     "textPosition" TEXT DEFAULT 'BOTTOM_CENTER',
ADD COLUMN     "transitionDurationSec" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
ADD COLUMN     "transitionType" "TransitionType" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "trimInSec" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
ADD COLUMN     "trimOutSec" DOUBLE PRECISION,
ADD COLUMN     "volumeDb" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
ADD COLUMN     "volumeKeyframes" JSONB,
ALTER COLUMN "mediaAssetId" DROP NOT NULL,
ALTER COLUMN "outPointSec" DROP NOT NULL;

-- AlterTable
ALTER TABLE "timeline_tracks" ADD COLUMN     "eqPreset" "EqPreset" NOT NULL DEFAULT 'FLAT',
ADD COLUMN     "isSolo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "name" TEXT,
ADD COLUMN     "trackGainDb" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "timeline_markers" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "timeSec" DOUBLE PRECISION NOT NULL,
    "label" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#FFCC00',
    "note" TEXT,
    "isResolved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "timeline_markers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timeline_subtitles" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "startTimeSec" DOUBLE PRECISION NOT NULL,
    "endTimeSec" DOUBLE PRECISION NOT NULL,
    "text" TEXT NOT NULL,
    "speakerName" TEXT,
    "style" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "timeline_subtitles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "export_jobs" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "exportPreset" "ExportPreset" NOT NULL,
    "status" "ExportStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "colorGradePreset" "ColorGradePreset" NOT NULL DEFAULT 'NONE',
    "lutAssetId" TEXT,
    "cinemaLetterbox" BOOLEAN NOT NULL DEFAULT false,
    "autoDuckingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "loudnessNorm" "LoudnessNorm" NOT NULL DEFAULT 'EBU_R128_WEB',
    "subtitleMode" "SubtitleExportMode" NOT NULL DEFAULT 'NONE',
    "cropMode" "SocialCropMode",
    "outputMediaAssetId" TEXT,
    "outputUrl" TEXT,
    "outputSizeBytes" BIGINT,
    "durationSec" DOUBLE PRECISION,
    "qcReport" JSONB,
    "errorMessage" TEXT,
    "artifacts" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "export_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "timeline_markers_projectId_timeSec_idx" ON "timeline_markers"("projectId", "timeSec");

-- CreateIndex
CREATE INDEX "timeline_subtitles_projectId_startTimeSec_idx" ON "timeline_subtitles"("projectId", "startTimeSec");

-- CreateIndex
CREATE INDEX "export_jobs_projectId_status_idx" ON "export_jobs"("projectId", "status");

-- CreateIndex
CREATE INDEX "timeline_clips_trackId_idx" ON "timeline_clips"("trackId");

-- CreateIndex
CREATE INDEX "timeline_tracks_projectId_idx" ON "timeline_tracks"("projectId");

-- AddForeignKey
ALTER TABLE "timeline_clips" ADD CONSTRAINT "timeline_clips_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timeline_markers" ADD CONSTRAINT "timeline_markers_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timeline_subtitles" ADD CONSTRAINT "timeline_subtitles_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
