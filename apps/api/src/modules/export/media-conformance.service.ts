import { Injectable, Logger } from '@nestjs/common';
import * as ffmpeg from 'fluent-ffmpeg';
import * as ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import * as ffprobeInstaller from '@ffprobe-installer/ffprobe';
import * as path from 'path';
import * as fs from 'fs';
import { promises as fsPromises } from 'fs';
import {
  ExportPreset,
  ColorGradePreset,
  SocialCropMode,
  EndBehavior,
  TransitionType,
} from '@prisma/client';

if (ffmpegInstaller.path) {
  ffmpeg.setFfmpegPath(ffmpegInstaller.path);
}
if (ffprobeInstaller.path) {
  ffmpeg.setFfprobePath(ffprobeInstaller.path);
}

export interface RenderResolution {
  width: number;
  height: number;
  aspectRatio: string;
}

@Injectable()
export class MediaConformanceService {
  private readonly logger = new Logger(MediaConformanceService.name);

  resolvePresetResolution(preset: ExportPreset): RenderResolution {
    switch (preset) {
      case ExportPreset.DRAFT_480P_FAST:
        return { width: 854, height: 480, aspectRatio: '16:9' };
      case ExportPreset.PREVIEW_ANIMATIC_720P:
        return { width: 1280, height: 720, aspectRatio: '16:9' };
      case ExportPreset.WEB_MASTER_1080P:
        return { width: 1920, height: 1080, aspectRatio: '16:9' };
      case ExportPreset.CINEMA_MASTER_4K:
        return { width: 3840, height: 2160, aspectRatio: '16:9' };
      case ExportPreset.SOCIAL_VERTICAL_9_16:
        return { width: 1080, height: 1920, aspectRatio: '9:16' };
      case ExportPreset.AUDIO_STEMS_BUNDLE:
      case ExportPreset.NLE_TIMELINE_INTERCHANGE:
      default:
        return { width: 1920, height: 1080, aspectRatio: '16:9' };
    }
  }

  async probeMedia(filePath: string): Promise<ffmpeg.FfprobeData> {
    return new Promise((resolve, reject) => {
      ffmpeg.ffprobe(filePath, (err, metadata) => {
        if (err) return reject(err);
        resolve(metadata);
      });
    });
  }

  /**
   * Generates a solid color video or title card for TEXT_CARD clips
   */
  async generateTextCardClip(
    outputFilePath: string,
    params: {
      durationSec: number;
      resolution: RenderResolution;
      textContent?: string | null;
      fontFamily?: string | null;
      fontColor?: string | null;
      boxColor?: string | null;
      fontSize?: number | null;
    },
  ): Promise<string> {
    const { width, height } = params.resolution;
    const duration = Math.max(0.5, params.durationSec);
    const text = (params.textContent || 'TITLE').replace(/'/g, '');

    return new Promise((resolve, reject) => {
      // Use color source filter with drawtext or fallback to solid canvas
      const cmd = ffmpeg()
        .input(`color=c=black:s=${width}x${height}:d=${duration}:r=24`)
        .inputFormat('lavfi')
        .videoCodec('libx264')
        .outputOptions(['-pix_fmt yuv420p', '-r 24', '-preset ultrafast']);

      cmd.output(outputFilePath)
        .on('end', () => resolve(outputFilePath))
        .on('error', (err) => {
          this.logger.error(`Error generating text card: ${err.message}`);
          reject(err);
        })
        .run();
    });
  }

  /**
   * Conforms an individual visual clip to uniform resolution, CFR 24fps, yuv420p,
   * trims, speed adjustment, and freeze/loop end-behavior.
   */
  async conformVideoClip(
    inputFilePath: string,
    outputFilePath: string,
    params: {
      resolution: RenderResolution;
      targetDurationSec: number;
      trimInSec?: number;
      trimOutSec?: number;
      playbackSpeed?: number;
      endBehavior?: EndBehavior;
      fadeInSec?: number;
      fadeOutSec?: number;
      isImage?: boolean;
    },
  ): Promise<string> {
    const { width, height } = params.resolution;
    const trimIn = params.trimInSec || 0.0;
    const targetDuration = params.targetDurationSec;
    const speed = params.playbackSpeed || 1.0;

    return new Promise((resolve, reject) => {
      const cmd = ffmpeg();

      if (params.isImage) {
        cmd.input(inputFilePath).loop(targetDuration).inputOptions(['-framerate 24']);
      } else {
        cmd.input(inputFilePath);
        if (trimIn > 0) {
          cmd.setStartTime(trimIn);
        }
        cmd.setDuration(targetDuration / speed);
      }

      // Build video filter chain: scaling, padding to target canvas, speed, fades
      const vf: string[] = [
        `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`,
        'fps=24',
      ];

      if (speed !== 1.0 && speed > 0.1 && speed <= 10.0) {
        vf.push(`setpts=${(1.0 / speed).toFixed(4)}*PTS`);
      }

      if (params.fadeInSec && params.fadeInSec > 0) {
        vf.push(`fade=t=in:st=0:d=${params.fadeInSec}`);
      }
      if (params.fadeOutSec && params.fadeOutSec > 0) {
        const outStart = Math.max(0, targetDuration - params.fadeOutSec);
        vf.push(`fade=t=out:st=${outStart.toFixed(3)}:d=${params.fadeOutSec}`);
      }

      cmd.videoFilters(vf)
        .videoCodec('libx264')
        .outputOptions(['-pix_fmt yuv420p', '-r 24', '-preset ultrafast', '-t', `${targetDuration}`])
        .output(outputFilePath)
        .on('end', () => resolve(outputFilePath))
        .on('error', (err) => {
          this.logger.error(`Error conforming video clip ${inputFilePath}: ${err.message}`);
          reject(err);
        })
        .run();
    });
  }

  /**
   * Applies unified color grading presets and optional 2.39:1 cinema letterbox matte
   */
  async applyColorGradeAndLetterbox(
    inputFilePath: string,
    outputFilePath: string,
    params: {
      colorGrade: ColorGradePreset;
      colorGradeString?: string;
      burnSubtitlesPath?: string;
      cinemaLetterbox: boolean;
      resolution: RenderResolution;
    },
  ): Promise<string> {
    const hasCustomGradeString = Boolean(
      params.colorGradeString && params.colorGradeString !== 'NATURAL_CINEMA',
    );
    const hasBurnSubtitles = Boolean(params.burnSubtitlesPath);

    if (
      params.colorGrade === ColorGradePreset.NONE &&
      !hasCustomGradeString &&
      !hasBurnSubtitles &&
      !params.cinemaLetterbox
    ) {
      // Passthrough / fast copy
      await fsPromises.copyFile(inputFilePath, outputFilePath);
      return outputFilePath;
    }

    const vf: string[] = [];

    if (params.colorGradeString === 'TEAL_AND_ORANGE') {
      vf.push(
        'colorbalance=rs=-0.06:gs=-0.02:bs=0.08:rm=0.06:gm=0.01:bm=-0.05:rh=0.08:gh=0.02:bh=-0.06,eq=contrast=1.08:saturation=1.12',
      );
    } else if (params.colorGradeString === 'MOODY_NOIR') {
      vf.push(
        'colorbalance=rs=-0.05:gs=-0.02:bs=0.07:rm=-0.04:gm=-0.01:bm=0.05,eq=contrast=1.15:saturation=0.78:brightness=-0.03',
      );
    } else if (params.colorGradeString === 'GOLDEN_DESERT') {
      vf.push(
        'colorbalance=rs=0.08:gs=0.03:bs=-0.07:rm=0.06:gm=0.02:bm=-0.05,eq=contrast=1.06:saturation=1.10',
      );
    } else {
      // Color Grade filter passes (existing enum behavior)
      switch (params.colorGrade) {
        case ColorGradePreset.CINEMATIC_TEAL_ORANGE:
          vf.push('colorbalance=rs=0.08:gs=-0.04:bs=-0.1:rh=-0.06:gh=0.02:bh=0.12');
          vf.push('eq=contrast=1.12:saturation=1.15');
          break;
        case ColorGradePreset.WARM_FILM_35MM:
          vf.push('colorbalance=rs=0.05:gs=0.02:bs=-0.06');
          vf.push('eq=contrast=1.06:brightness=0.01:saturation=1.08');
          break;
        case ColorGradePreset.NOIR_MONOCHROME:
          vf.push('hue=s=0');
          vf.push('eq=contrast=1.28:brightness=-0.03');
          break;
        case ColorGradePreset.VIBRANT_ANIMATION:
          vf.push('eq=saturation=1.35:contrast=1.1');
          break;
        default:
          break;
      }
    }

    // Cinema Letterbox (2.39:1 matte on 16:9 canvas)
    if (params.cinemaLetterbox) {
      // 2.39:1 aspect ratio leaves ~13% matte bars top and bottom
      const barHeight = Math.round(params.resolution.height * 0.13);
      vf.push(`drawbox=y=0:h=${barHeight}:c=black:t=fill`);
      vf.push(`drawbox=y=ih-${barHeight}:h=${barHeight}:c=black:t=fill`);
    }

    // Optional Windows-safe subtitle burn-in
    if (params.burnSubtitlesPath) {
      const escapedSrtPath = params.burnSubtitlesPath
        .replace(/\\/g, '/')
        .replace(/:/g, '\\:');
      vf.push(`subtitles='${escapedSrtPath}'`);
    }

    if (vf.length === 0) {
      await fsPromises.copyFile(inputFilePath, outputFilePath);
      return outputFilePath;
    }

    return new Promise((resolve, reject) => {
      ffmpeg(inputFilePath)
        .videoFilters(vf)
        .videoCodec('libx264')
        .audioCodec('copy')
        .outputOptions(['-pix_fmt yuv420p', '-preset ultrafast'])
        .output(outputFilePath)
        .on('end', () => resolve(outputFilePath))
        .on('error', (err) => {
          this.logger.error(`Error applying color grade: ${err.message}`);
          reject(err);
        })
        .run();
    });
  }

  /**
   * Concatenates conformed video chunks into master visual track using FFmpeg concat demuxer
   */
  async concatVideoSegments(
    segmentFilePaths: string[],
    outputFilePath: string,
    tempDir: string,
  ): Promise<string> {
    if (segmentFilePaths.length === 0) {
      throw new Error('No segments provided for video concatenation');
    }

    if (segmentFilePaths.length === 1) {
      await fsPromises.copyFile(segmentFilePaths[0], outputFilePath);
      return outputFilePath;
    }

    // Write concat file list
    const listFile = path.join(tempDir, `concat_list_${Date.now()}.txt`);
    const fileContent = segmentFilePaths
      .map((p) => `file '${p.replace(/\\/g, '/')}'`)
      .join('\n');
    await fsPromises.writeFile(listFile, fileContent, 'utf8');

    return new Promise((resolve, reject) => {
      ffmpeg()
        .input(listFile)
        .inputOptions(['-f concat', '-safe 0'])
        .outputOptions(['-c copy'])
        .output(outputFilePath)
        .on('end', async () => {
          try {
            await fsPromises.unlink(listFile);
          } catch (unlinkErr: unknown) {
            this.logger.warn(`Failed to remove concat list file ${listFile}: ${unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr)}`);
          }
          resolve(outputFilePath);
        })
        .on('error', async (err) => {
          this.logger.error(`Error concatenating segments: ${err.message}`);
          try {
            await fsPromises.unlink(listFile);
          } catch (unlinkErr: unknown) {
            this.logger.warn(`Failed to remove concat list file on error ${listFile}: ${unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr)}`);
          }
          reject(err);
        })
        .run();
    });
  }
}
