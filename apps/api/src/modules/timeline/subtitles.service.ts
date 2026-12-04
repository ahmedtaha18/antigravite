import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { CreateSubtitleDto } from './dto/create-subtitle.dto';
import { UpdateSubtitleDto } from './dto/update-subtitle.dto';
import { ImportSrtDto } from './dto/import-srt.dto';
import { Prisma, TrackType, UserRole } from '@prisma/client';

export function formatSrtTimestamp(sec: number): string {
  const safeSec = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalMs = Math.round(safeSec * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function wrapSubtitleLines(text: string, maxChars = 42): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length <= maxChars) return cleaned;

  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === 1) {
        // Keep clean 2-line maximum by joining remaining words into line 2 if short, or truncating softly
      }
    }
  }
  if (current) lines.push(current);

  if (lines.length <= 2) return lines.join('\n');
  const first = lines[0];
  const rest = lines.slice(1).join(' ');
  return `${first}\n${rest.slice(0, maxChars)}`;
}

export function buildAudioSyncedSrt(
  cues: Array<{ startTimeSec: number; endTimeSec: number; text: string; speakerName?: string | null }>,
): string {
  return cues
    .filter((c) => c.text && c.text.trim().length > 0 && c.endTimeSec > c.startTimeSec)
    .map((sub, index) => {
      const start = formatSrtTimestamp(sub.startTimeSec);
      const end = formatSrtTimestamp(sub.endTimeSec);
      const speaker = sub.speakerName ? `[${sub.speakerName}] ` : '';
      const wrapped = wrapSubtitleLines(`${speaker}${sub.text.trim()}`, 42);
      return `${index + 1}\n${start} --> ${end}\n${wrapped}\n`;
    })
    .join('\n');
}

@Injectable()
export class SubtitlesService {
  private readonly logger = new Logger(SubtitlesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
  ) { }

  async getSubtitles(projectId: string, userId: string) {
    await this.projectsService.requireMembership(projectId, userId);
    return this.prisma.timelineSubtitle.findMany({
      where: { projectId },
      orderBy: { startTimeSec: 'asc' },
    });
  }

  async createSubtitle(projectId: string, userId: string, dto: CreateSubtitleDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    return this.prisma.timelineSubtitle.create({
      data: {
        projectId,
        startTimeSec: dto.startTimeSec,
        endTimeSec: dto.endTimeSec,
        text: dto.text.trim(),
        speakerName: dto.speakerName?.trim(),
        style: dto.style,
      },
    });
  }

  async updateSubtitle(
    projectId: string,
    subtitleId: string,
    userId: string,
    dto: UpdateSubtitleDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const subtitle = await this.prisma.timelineSubtitle.findUnique({
      where: { id: subtitleId },
    });

    if (!subtitle || subtitle.projectId !== projectId) {
      throw new NotFoundException(`Subtitle cue ${subtitleId} not found in project`);
    }

    return this.prisma.timelineSubtitle.update({
      where: { id: subtitleId },
      data: {
        startTimeSec: dto.startTimeSec ?? subtitle.startTimeSec,
        endTimeSec: dto.endTimeSec ?? subtitle.endTimeSec,
        text: dto.text?.trim() ?? subtitle.text,
        speakerName: dto.speakerName !== undefined ? dto.speakerName?.trim() : subtitle.speakerName,
        style: dto.style ? (JSON.parse(JSON.stringify(dto.style)) as Prisma.InputJsonValue) : (subtitle.style as Prisma.InputJsonValue),
      },
    });
  }

  async deleteSubtitle(projectId: string, subtitleId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const subtitle = await this.prisma.timelineSubtitle.findUnique({
      where: { id: subtitleId },
    });

    if (!subtitle || subtitle.projectId !== projectId) {
      throw new NotFoundException(`Subtitle cue ${subtitleId} not found in project`);
    }

    await this.prisma.timelineSubtitle.delete({
      where: { id: subtitleId },
    });

    return { message: `Subtitle cue ${subtitleId} deleted successfully` };
  }

  async autoGenerateFromScript(projectId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const scenes = await this.prisma.scene.findMany({
      where: { projectId },
      orderBy: { sceneNumber: 'asc' },
      include: {
        character: true,
        shots: { orderBy: { shotOrder: 'asc' } },
      },
    });

    let currentTimelineCursor = 0.0;
    const generatedCues = [];

    for (const scene of scenes) {
      const dialogueText = scene.dialogue?.trim();
      const sceneDuration = scene.shots.reduce((acc, s) => acc + (s.durationSec || 6.0), 0) || scene.targetDurationSec || 15.0;

      if (dialogueText) {
        // Split dialogue by speaker lines or sentences
        const lines = dialogueText.split(/\n+/).filter(Boolean);
        const perLineDuration = lines.length > 0 ? sceneDuration / lines.length : sceneDuration;

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          let speaker: string | undefined = scene.character?.name;
          let text = line;

          if (line.includes(':')) {
            const parts = line.split(':');
            speaker = parts[0].trim();
            text = parts.slice(1).join(':').trim();
          }

          const cueStart = Number((currentTimelineCursor + i * perLineDuration).toFixed(2));
          const cueEnd = Number((cueStart + Math.min(perLineDuration - 0.2, 5.0)).toFixed(2));

          const created = await this.prisma.timelineSubtitle.create({
            data: {
              projectId,
              startTimeSec: cueStart,
              endTimeSec: Math.max(cueStart + 1.0, cueEnd),
              text,
              speakerName: speaker,
            },
          });
          generatedCues.push(created);
        }
      }

      currentTimelineCursor += sceneDuration;
    }

    this.logger.log(`✓ Auto-generated ${generatedCues.length} subtitle cues for project ${projectId}`);
    return generatedCues;
  }

  async importSrt(projectId: string, userId: string, dto: ImportSrtDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    if (dto.overwriteExisting) {
      await this.prisma.timelineSubtitle.deleteMany({
        where: { projectId },
      });
    }

    const blocks = dto.srtContent.replace(/\r\n/g, '\n').split(/\n\s*\n/).filter(Boolean);
    const createdCues = [];

    for (const block of blocks) {
      const lines = block.split('\n').filter(Boolean);
      if (lines.length < 2) continue;

      // Find the timestamp line: "00:00:01,000 --> 00:00:04,000"
      const timeLine = lines.find((l) => l.includes('-->'));
      if (!timeLine) continue;

      const timeIndex = lines.indexOf(timeLine);
      const textLines = lines.slice(timeIndex + 1).join(' ').trim();
      if (!textLines) continue;

      const [startStr, endStr] = timeLine.split('-->').map((s) => s.trim());
      const startTimeSec = this.parseSrtTimestamp(startStr);
      const endTimeSec = this.parseSrtTimestamp(endStr);

      if (startTimeSec !== null && endTimeSec !== null && endTimeSec > startTimeSec) {
        let speakerName: string | undefined;
        let cleanText = textLines;

        if (textLines.startsWith('[') && textLines.includes(']')) {
          const match = textLines.match(/^\[(.*?)\]\s*(.*)$/);
          if (match) {
            speakerName = match[1];
            cleanText = match[2];
          }
        }

        const cue = await this.prisma.timelineSubtitle.create({
          data: {
            projectId,
            startTimeSec,
            endTimeSec,
            text: cleanText,
            speakerName,
          },
        });
        createdCues.push(cue);
      }
    }

    this.logger.log(`✓ Imported ${createdCues.length} subtitle cues from SRT into project ${projectId}`);
    return createdCues;
  }

  exportToSrt(subtitles: Array<{ startTimeSec: number; endTimeSec: number; text: string; speakerName?: string | null }>): string {
    return buildAudioSyncedSrt(subtitles);
  }

  async generateAudioSyncedSrtForProject(projectId: string, userId: string): Promise<string> {
    await this.projectsService.requireMembership(projectId, userId);

    const [videoTrack, scenes, explicitSubtitles] = await Promise.all([
      this.prisma.timelineTrack.findFirst({
        where: { projectId, trackType: TrackType.VIDEO_V1 },
        include: {
          clips: {
            orderBy: { startTimelineSec: 'asc' },
            include: { mediaAsset: { include: { shot: true } } },
          },
        },
      }),
      this.prisma.scene.findMany({
        where: { projectId },
        orderBy: { sceneNumber: 'asc' },
        include: { shots: { orderBy: { shotOrder: 'asc' } } },
      }),
      this.prisma.timelineSubtitle.findMany({
        where: { projectId },
        orderBy: { startTimeSec: 'asc' },
      }),
    ]);

    const cues: Array<{ startTimeSec: number; endTimeSec: number; text: string; speakerName?: string | null }> = [];

    if (videoTrack && videoTrack.clips.length > 0) {
      const flatShots = scenes.flatMap((s) => s.shots);
      videoTrack.clips.forEach((clip, idx) => {
        const linkedShot = clip.mediaAsset?.shot || flatShots[idx];
        const dialogue = (linkedShot?.spokenDialogue || '').trim();
        if (dialogue) {
          cues.push({
            startTimeSec: clip.startTimelineSec,
            endTimeSec: clip.endTimelineSec,
            text: dialogue,
          });
        }
      });
    }

    if (cues.length === 0 && explicitSubtitles.length > 0) {
      return buildAudioSyncedSrt(explicitSubtitles);
    }

    if (cues.length === 0) {
      let cursor = 0;
      for (const scene of scenes) {
        for (const shot of scene.shots) {
          const dur = Math.max(1, shot.durationSec || 4);
          const text = (shot.spokenDialogue || scene.dialogue || '').trim();
          if (text) {
            cues.push({
              startTimeSec: cursor,
              endTimeSec: cursor + dur,
              text,
            });
          }
          cursor += dur;
        }
      }
    }

    return buildAudioSyncedSrt(cues);
  }

  private parseSrtTimestamp(str: string): number | null {
    // "00:01:23,456" or "00:01:23.456"
    const regex = /(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/;
    const match = str.match(regex);
    if (!match) return null;

    const hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    const seconds = parseInt(match[3], 10);
    const milliseconds = parseInt(match[4], 10);

    return Number((hours * 3600 + minutes * 60 + seconds + milliseconds / 1000).toFixed(3));
  }

  private formatSrtTimestamp(totalSec: number): string {
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = Math.floor(totalSec % 60);
    const millis = Math.floor((totalSec % 1) * 1000);

    const pad = (n: number, z = 2) => String(n).padStart(z, '0');
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
  }
}
