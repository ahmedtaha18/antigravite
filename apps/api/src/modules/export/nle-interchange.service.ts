import { Injectable } from '@nestjs/common';
import { Builder } from 'xml2js';

export interface InterchangeClip {
  clipOrder: number;
  clipName: string;
  trackType: string;
  trackName?: string;
  startSec: number;
  endSec: number;
  trimInSec: number;
  trimOutSec?: number | null;
  transitionType?: string | null;
}

export interface InterchangeProject {
  title: string;
  fps: number;
  durationSec: number;
  clips: InterchangeClip[];
}

@Injectable()
export class NleInterchangeService {
  private readonly xmlBuilder = new Builder({
    xmldec: { version: '1.0', encoding: 'UTF-8' },
    renderOpts: { pretty: true, indent: '  ' },
    headless: false,
  });

  /**
   * Generates industry-standard CMX 3600 EDL (Edit Decision List) format
   * preserving discrete track channels for Video (V, V2...) and Audio (A, A2, A3...)
   */
  generateCmx3600Edl(project: InterchangeProject): string {
    const fps = project.fps || 24;
    const lines: string[] = [
      `TITLE: ${project.title.replace(/[^a-zA-Z0-9_-]/g, '_').toUpperCase()}`,
      `FCM: NON-DROP FRAME`,
      '',
    ];

    let editIndex = 1;
    for (const clip of project.clips) {
      const editNumber = String(editIndex++).padStart(3, '0');
      const reel = 'AX      ';
      
      // Determine discrete channel from trackType or trackName
      let channel = 'V    ';
      const upperTrack = (clip.trackType || clip.trackName || '').toUpperCase();
      if (upperTrack.includes('V2') || upperTrack.includes('OVERLAY')) {
        channel = 'V2   ';
      } else if (upperTrack.startsWith('VIDEO')) {
        channel = 'V    ';
      } else if (upperTrack.includes('A3') || upperTrack.includes('SFX')) {
        channel = 'A3   ';
      } else if (upperTrack.includes('A2') || upperTrack.includes('MUSIC')) {
        channel = 'A2   ';
      } else if (upperTrack.startsWith('AUDIO')) {
        channel = 'A    ';
      }

      const transition = 'C        '; // Cut
      const srcIn = this.secondsToTimecode(clip.trimInSec || 0, fps);
      const clipDuration = Math.max(0.01, clip.endSec - clip.startSec);
      const srcOut = this.secondsToTimecode((clip.trimInSec || 0) + clipDuration, fps);

      const dstIn = this.secondsToTimecode(clip.startSec, fps);
      const dstOut = this.secondsToTimecode(clip.endSec, fps);

      lines.push(`${editNumber}  ${reel} ${channel} ${transition} ${srcIn} ${srcOut} ${dstIn} ${dstOut}`);
      lines.push(`* FROM CLIP NAME: ${clip.clipName}`);
      if (clip.trackName) {
        lines.push(`* TRACK: ${clip.trackName}`);
      }
      lines.push('');
    }

    return lines.join('\r\n');
  }

  /**
   * Generates FCPXML / XMEML version 4 using a structured XML DOM builder (xml2js.Builder),
   * preserving every individual timeline track (V1, V2..., A1, A2, A3...) as distinct <track> nodes.
   */
  generateFcpxml(project: InterchangeProject): string {
    const fps = project.fps || 24;
    const totalFrames = Math.round(project.durationSec * fps);

    // Group clips by distinct track identifier
    const videoTracksMap = new Map<string, InterchangeClip[]>();
    const audioTracksMap = new Map<string, InterchangeClip[]>();

    for (const clip of project.clips) {
      const key = clip.trackName || clip.trackType;
      if (clip.trackType.startsWith('VIDEO')) {
        if (!videoTracksMap.has(key)) videoTracksMap.set(key, []);
        videoTracksMap.get(key)!.push(clip);
      } else {
        if (!audioTracksMap.has(key)) audioTracksMap.set(key, []);
        audioTracksMap.get(key)!.push(clip);
      }
    }

    // Default at least one track if empty
    if (videoTracksMap.size === 0) videoTracksMap.set('V1', []);
    if (audioTracksMap.size === 0) audioTracksMap.set('A1', []);

    let globalClipIdx = 1;

    const buildTrackNode = (trackName: string, clips: InterchangeClip[]) => {
      const clipItems = clips.map((clip) => {
        const inFrames = Math.round((clip.trimInSec || 0) * fps);
        const durationFrames = Math.max(1, Math.round((clip.endSec - clip.startSec) * fps));
        const startFrames = Math.round(clip.startSec * fps);
        const endFrames = startFrames + durationFrames;
        const currentIdx = globalClipIdx++;

        return {
          $: { id: `clipitem-${currentIdx}` },
          name: clip.clipName,
          duration: durationFrames,
          rate: {
            timebase: fps,
            ntsc: 'FALSE',
          },
          start: startFrames,
          end: endFrames,
          in: inFrames,
          out: inFrames + durationFrames,
        };
      });

      const trackNode: { $: { name: string }; clipitem?: unknown[] } = {
        $: { name: trackName },
      };
      if (clipItems.length > 0) {
        trackNode.clipitem = clipItems;
      }
      return trackNode;
    };

    const videoTrackNodes = Array.from(videoTracksMap.entries()).map(([name, clips]) =>
      buildTrackNode(name, clips),
    );

    const audioTrackNodes = Array.from(audioTracksMap.entries()).map(([name, clips]) =>
      buildTrackNode(name, clips),
    );

    const xmlStructure = {
      xmeml: {
        $: { version: '4' },
        sequence: {
          $: { id: 'sequence-1' },
          name: project.title,
          duration: totalFrames,
          rate: {
            timebase: fps,
            ntsc: 'FALSE',
          },
          media: {
            video: {
              track: videoTrackNodes,
            },
            audio: {
              track: audioTrackNodes,
            },
          },
        },
      },
    };

    const builtXml = this.xmlBuilder.buildObject(xmlStructure);
    // Include standard Apple FCPXML <!DOCTYPE xmeml> DTD declaration
    return builtXml.replace(/(<\?xml[^>]*\?>\r?\n)/, '$1<!DOCTYPE xmeml>\r\n');
  }

  private secondsToTimecode(seconds: number, fps: number = 24): string {
    const totalFrames = Math.round(seconds * fps);
    const ff = totalFrames % fps;
    const totalSecs = Math.floor(totalFrames / fps);
    const ss = totalSecs % 60;
    const mm = Math.floor(totalSecs / 60) % 60;
    const hh = Math.floor(totalSecs / 3600);

    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
  }
}
