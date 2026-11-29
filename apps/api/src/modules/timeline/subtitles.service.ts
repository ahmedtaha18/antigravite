import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { CreateSubtitleDto } from './dto/create-subtitle.dto';
import { UpdateSubtitleDto } from './dto/update-subtitle.dto';
import { ImportSrtDto } from './dto/import-srt.dto';
import { Prisma, UserRole } from '@prisma/client';

@Injectable()
export class SubtitlesService {
  private readonly logger = new Logger(SubtitlesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
  ) {}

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
    return subtitles
      .map((sub, index) => {
        const start = this.formatSrtTimestamp(sub.startTimeSec);
        const end = this.formatSrtTimestamp(sub.endTimeSec);
        const speaker = sub.speakerName ? `[${sub.speakerName}] ` : '';
        return `${index + 1}\n${start} --> ${end}\n${speaker}${sub.text}\n`;
      })
      .join('\n');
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
