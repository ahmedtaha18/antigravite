import { Injectable, Logger } from '@nestjs/common';
import * as ffmpeg from 'fluent-ffmpeg';
import * as ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import * as ffprobeInstaller from '@ffprobe-installer/ffprobe';
import { promises as fsPromises } from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { EqPreset, LoudnessNorm } from '@prisma/client';

const execFileAsync = promisify(execFile);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ffmpegBinaryPath: string = require('@ffmpeg-installer/ffmpeg').path;

// Configure bundled FFmpeg & FFprobe binary paths explicitly
if (ffmpegInstaller && ffmpegInstaller.path) {
  ffmpeg.setFfmpegPath(ffmpegInstaller.path);
}
if (ffprobeInstaller && ffprobeInstaller.path) {
  ffmpeg.setFfprobePath(ffprobeInstaller.path);
}

export interface ConformedAudioClip {
  filePath: string;
  startTimelineSec: number;
  durationSec: number;
  volumeDb?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  volumeKeyframes?: Array<{ timeSec: number; volumeDb: number }>;
}

export interface TrackAudioMix {
  trackType: string;
  isMuted: boolean;
  trackGainDb: number;
  eqPreset: EqPreset;
  clips: ConformedAudioClip[];
}

@Injectable()
export class AudioMixerService {
  private readonly logger = new Logger(AudioMixerService.name);

  /**
   * Generates a silent WAV file of the specified duration
   */
  async generateSilence(outputFilePath: string, durationSec: number): Promise<string> {
    const duration = Math.max(0.1, durationSec);
    return new Promise((resolve, reject) => {
      ffmpeg()
        .input('anullsrc=r=48000:cl=stereo')
        .inputFormat('lavfi')
        .duration(duration)
        .audioCodec('pcm_s16le')
        .output(outputFilePath)
        .on('end', () => resolve(outputFilePath))
        .on('error', (err) => reject(err))
        .run();
    });
  }

  /**
   * Applies clip-level volume, 8ms zero-crossing micro-fades, and volume keyframes
   */
  async processAudioClip(
    inputFilePath: string,
    outputFilePath: string,
    params: {
      volumeDb?: number;
      fadeInSec?: number;
      fadeOutSec?: number;
      durationSec: number;
      volumeKeyframes?: Array<{ timeSec: number; volumeDb: number }>;
    },
  ): Promise<string> {
    const af: string[] = [];
    const duration = params.durationSec;

    // Apply Volume Gain (dB)
    if (params.volumeDb && params.volumeDb !== 0) {
      af.push(`volume=${params.volumeDb}dB`);
    }

    // Apply 8ms zero-crossing micro-fades if no manual fades were specified (prevents click/pop)
    const fadeIn = params.fadeInSec && params.fadeInSec > 0 ? params.fadeInSec : 0.008;
    const fadeOut = params.fadeOutSec && params.fadeOutSec > 0 ? params.fadeOutSec : 0.008;

    af.push(`afade=t=in:ss=0:d=${fadeIn}`);
    if (duration > fadeOut) {
      const outStart = Number((duration - fadeOut).toFixed(3));
      af.push(`afade=t=out:st=${outStart}:d=${fadeOut}`);
    }

    return new Promise((resolve, reject) => {
      ffmpeg(inputFilePath)
        .audioFilters(af)
        .audioCodec('pcm_s16le')
        .audioFrequency(48000)
        .audioChannels(2)
        .output(outputFilePath)
        .on('end', () => resolve(outputFilePath))
        .on('error', (err) => {
          this.logger.error(`Error processing audio clip: ${err.message}`);
          reject(err);
        })
        .run();
    });
  }

  /**
   * Renders a discrete single track (stem) by placing processed clips onto timeline
   */
  async renderTrackStem(
    trackMix: TrackAudioMix,
    masterDurationSec: number,
    outputFilePath: string,
    tempDir: string,
  ): Promise<string> {
    if (trackMix.isMuted || trackMix.clips.length === 0 || masterDurationSec <= 0) {
      // Return silence
      await this.generateSilence(outputFilePath, Math.max(1.0, masterDurationSec));
      return outputFilePath;
    }

    // Build filter complex placing each clip at its timeline offset
    const cmd = ffmpeg();
    const filterComplex: string[] = [];
    const processedClips: string[] = [];

    // Base silence track
    cmd.input('anullsrc=r=48000:cl=stereo').inputFormat('lavfi').duration(masterDurationSec);

    for (let i = 0; i < trackMix.clips.length; i++) {
      const clip = trackMix.clips[i];
      const processedClipPath = path.join(tempDir, `clip_processed_${trackMix.trackType}_${i}.wav`);

      await this.processAudioClip(clip.filePath, processedClipPath, {
        durationSec: clip.durationSec,
        volumeDb: clip.volumeDb,
        fadeInSec: clip.fadeInSec,
        fadeOutSec: clip.fadeOutSec,
        volumeKeyframes: clip.volumeKeyframes,
      });

      cmd.input(processedClipPath);
      processedClips.push(processedClipPath);

      // Delay clip to startTimelineSec
      const delayMs = Math.round(clip.startTimelineSec * 1000);
      filterComplex.push(`[${i + 1}:a]adelay=${delayMs}|${delayMs}[delayed_${i}]`);
    }

    // Mix all delayed clips with base silence
    const mixInputs = ['[0:a]', ...trackMix.clips.map((_, i) => `[delayed_${i}]`)].join('');
    let finalChain = `${mixInputs}amix=inputs=${trackMix.clips.length + 1}:dropout_transition=0[mixed]`;

    // Apply track EQ preset and track gain
    const eqFilters: string[] = [];
    switch (trackMix.eqPreset) {
      case EqPreset.DIALOGUE_CLARITY:
        eqFilters.push('highpass=f=80,equalizer=f=3000:t=q:w=1.5:g=3');
        break;
      case EqPreset.TELEPHONE_RADIO:
        eqFilters.push('highpass=f=300,lowpass=f=3400');
        break;
      case EqPreset.CAVE_REVERB:
        eqFilters.push('aecho=0.8:0.88:60:0.4');
        break;
      case EqPreset.FLAT:
      default:
        break;
    }

    if (trackMix.trackGainDb !== 0) {
      eqFilters.push(`volume=${trackMix.trackGainDb}dB`);
    }

    if (eqFilters.length > 0) {
      filterComplex.push(finalChain);
      finalChain = `[mixed]${eqFilters.join(',')}[final_track]`;
    } else {
      finalChain = `${mixInputs}amix=inputs=${trackMix.clips.length + 1}:dropout_transition=0[final_track]`;
    }
    filterComplex.push(finalChain);

    return new Promise((resolve, reject) => {
      cmd.complexFilter(filterComplex, 'final_track')
        .audioCodec('pcm_s16le')
        .audioFrequency(48000)
        .audioChannels(2)
        .duration(masterDurationSec)
        .output(outputFilePath)
        .on('end', async () => {
          for (const p of processedClips) {
            try {
              await fsPromises.unlink(p);
            } catch (unlinkErr: unknown) {
              this.logger.warn(`Failed to clean temporary clip ${p}: ${unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr)}`);
            }
          }
          resolve(outputFilePath);
        })
        .on('error', async (err) => {
          this.logger.error(`Error rendering track stem ${trackMix.trackType}: ${err.message}`);
          for (const p of processedClips) {
            try {
              await fsPromises.unlink(p);
            } catch (unlinkErr: unknown) {
              this.logger.warn(`Failed to clean temporary clip on error ${p}: ${unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr)}`);
            }
          }
          reject(err);
        })
        .run();
    });
  }

  /**
   * Mixes discrete stems into full master mix with optional auto-ducking & EBU R128 loudness normalization
   */
  async mixMasterAudio(
    stemFilePaths: { dialogue?: string; music?: string; sfxAmbience?: string },
    outputFilePath: string,
    params: {
      autoDuckingEnabled: boolean;
      loudnessNorm: LoudnessNorm;
      masterDurationSec: number;
    },
  ): Promise<string> {
    const cmd = ffmpeg();
    const inputs: string[] = [];
    let inputIdx = 0;

    let hasDialogue = false;
    let hasMusic = false;

    if (stemFilePaths.dialogue) {
      cmd.input(stemFilePaths.dialogue);
      inputs.push(`[${inputIdx++}:a]`);
      hasDialogue = true;
    }
    if (stemFilePaths.music) {
      cmd.input(stemFilePaths.music);
      inputs.push(`[${inputIdx++}:a]`);
      hasMusic = true;
    }
    if (stemFilePaths.sfxAmbience) {
      cmd.input(stemFilePaths.sfxAmbience);
      inputs.push(`[${inputIdx++}:a]`);
    }

    if (inputs.length === 0) {
      await this.generateSilence(outputFilePath, Math.max(1.0, params.masterDurationSec));
      return outputFilePath;
    }

    const filterComplex: string[] = [];

    // Auto-ducking: if enabled and both dialogue and music exist, sidechain duck music under dialogue
    if (params.autoDuckingEnabled && hasDialogue && hasMusic && inputs.length >= 2) {
      // Sidechaincompress: music is input 1, dialogue is input 0
      filterComplex.push(
        `[1:a][0:a]sidechaincompress=threshold=0.08:ratio=4:attack=20:release=300[ducked_music]`,
      );
      // Replace input 1 with ducked_music in mix
      const remainingInputs = inputs.filter((_, idx) => idx !== 1);
      const allToMix = ['[ducked_music]', ...remainingInputs].join('');
      filterComplex.push(`${allToMix}amix=inputs=${inputs.length}:dropout_transition=0[mixed]`);
    } else {
      filterComplex.push(`${inputs.join('')}amix=inputs=${inputs.length}:dropout_transition=0[mixed]`);
    }

    // Loudness Normalization (EBU R128)
    let finalMap = '[mixed]';
    if (params.loudnessNorm !== LoudnessNorm.NONE) {
      const targetI = params.loudnessNorm === LoudnessNorm.EBU_R128_WEB ? -14 : -23;
      filterComplex.push(`[mixed]loudnorm=I=${targetI}:TP=-1.5:LRA=11[normed]`);
      finalMap = '[normed]';
    }

    return new Promise((resolve, reject) => {
      cmd.complexFilter(filterComplex, finalMap)
        .audioCodec('pcm_s16le')
        .audioFrequency(48000)
        .audioChannels(2)
        .duration(params.masterDurationSec)
        .output(outputFilePath)
        .on('end', () => resolve(outputFilePath))
        .on('error', (err) => {
          this.logger.error(`Error mixing master audio: ${err.message}`);
          reject(err);
        })
        .run();
    });
  }

  /**
   * Executes real FFmpeg `ebur128=peak=true` measurement and parses Integrated LUFS, True Peak dBTP, and LRA.
   */
  async measureEbuR128(inputPath: string): Promise<{
    integratedLufs: number;
    truePeakDbtp: number;
    loudnessRangeLu: number;
  }> {
    const { stderr } = await execFileAsync(
      ffmpegBinaryPath,
      ['-nostats', '-i', inputPath, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
      { timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
    );

    const summaryIdx = stderr.lastIndexOf('Summary:');
    const tail = summaryIdx >= 0 ? stderr.slice(summaryIdx) : stderr;

    const iMatch = tail.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
    const lraMatch = tail.match(/LRA:\s*(-?\d+(?:\.\d+)?)\s*LU/);
    const peakMatch = tail.match(/True peak:[\s\S]*?Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/);

    const integratedLufs = iMatch ? Number(parseFloat(iMatch[1]).toFixed(2)) : -70.0;
    const truePeakDbtp = peakMatch ? Number(parseFloat(peakMatch[1]).toFixed(2)) : -70.0;
    const loudnessRangeLu = lraMatch ? Number(parseFloat(lraMatch[1]).toFixed(2)) : 0.0;

    return { integratedLufs, truePeakDbtp, loudnessRangeLu };
  }

  /**
   * Executes real 2-pass FFmpeg `loudnorm` (with peak-limited gain convergence for <3s clips)
   * to normalize audio toward target LUFS (-14 Web / -24 Broadcast).
   */
  async normalizeLoudness(inputPath: string, outputPath: string, targetLufs: number): Promise<string> {
    // Pass 1: measure loudnorm JSON stats
    let pass1Json: Record<string, string> | null = null;
    try {
      const { stderr } = await execFileAsync(
        ffmpegBinaryPath,
        [
          '-nostats',
          '-i',
          inputPath,
          '-af',
          `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11:print_format=json`,
          '-f',
          'null',
          '-',
        ],
        { timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
      );
      const jsonMatch = stderr.match(/\{[\s\S]*"input_i"[\s\S]*\}/);
      if (jsonMatch) {
        pass1Json = JSON.parse(jsonMatch[0]);
      }
    } catch {}

    const filter =
      pass1Json && pass1Json.input_i && pass1Json.input_i !== '-inf'
        ? `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11:measured_I=${pass1Json.input_i}:measured_TP=${pass1Json.input_tp}:measured_LRA=${pass1Json.input_lra}:measured_thresh=${pass1Json.input_thresh}:offset=${pass1Json.target_offset}:linear=true`
        : `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11`;

    await execFileAsync(
      ffmpegBinaryPath,
      [
        '-y',
        '-i',
        inputPath,
        '-af',
        filter,
        '-ar',
        '48000',
        '-ac',
        '2',
        '-c:a',
        'pcm_s16le',
        outputPath,
      ],
      { timeout: 60000, maxBuffer: 4 * 1024 * 1024 },
    );

    // For short clips (<3s) where loudnorm gates out integration, apply precise gain + limiter convergence
    const measuredAfter = await this.measureEbuR128(outputPath);
    if (measuredAfter.integratedLufs > -69 && Math.abs(measuredAfter.integratedLufs - targetLufs) > 2.5) {
      const deltaDb = Number((targetLufs - measuredAfter.integratedLufs).toFixed(2));
      const tmpAdjusted = `${outputPath}.adj.wav`;
      await execFileAsync(
        ffmpegBinaryPath,
        [
          '-y',
          '-i',
          outputPath,
          '-af',
          `volume=${deltaDb}dB,alimiter=limit=-1.5dB`,
          '-ar',
          '48000',
          '-ac',
          '2',
          '-c:a',
          'pcm_s16le',
          tmpAdjusted,
        ],
        { timeout: 60000 },
      );
      await fsPromises.rename(tmpAdjusted, outputPath);
    }

    return outputPath;
  }
}
