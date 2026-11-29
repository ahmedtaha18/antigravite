import { NleInterchangeService, InterchangeProject } from './nle-interchange.service';

describe('NleInterchangeService (Multi-Track FCPXML & CMX 3600 EDL)', () => {
  let service: NleInterchangeService;

  beforeEach(() => {
    service = new NleInterchangeService();
  });

  const mockProject: InterchangeProject = {
    title: 'Oppenheimer_Interchange_Test',
    fps: 24,
    durationSec: 15.0,
    clips: [
      {
        clipOrder: 1,
        clipName: 'Main_Dialogue_V1.mp4',
        trackType: 'VIDEO_TRACK',
        trackName: 'V1',
        startSec: 0.0,
        endSec: 5.0,
        trimInSec: 1.0,
      },
      {
        clipOrder: 2,
        clipName: 'B_Roll_Overlay_V2.mp4',
        trackType: 'VIDEO_OVERLAY',
        trackName: 'V2',
        startSec: 2.0,
        endSec: 7.0,
        trimInSec: 0.0,
      },
      {
        clipOrder: 3,
        clipName: 'Dialogue_Voiceover_A1.wav',
        trackType: 'AUDIO_TRACK',
        trackName: 'A1',
        startSec: 0.0,
        endSec: 5.0,
        trimInSec: 0.5,
      },
      {
        clipOrder: 4,
        clipName: 'Tension_Music_Score_A2.wav',
        trackType: 'AUDIO_MUSIC',
        trackName: 'A2_MUSIC',
        startSec: 0.0,
        endSec: 15.0,
        trimInSec: 0.0,
      },
      {
        clipOrder: 5,
        clipName: 'Explosion_SFX_A3.wav',
        trackType: 'AUDIO_SFX',
        trackName: 'A3_SFX',
        startSec: 5.0,
        endSec: 8.0,
        trimInSec: 0.0,
      },
    ],
  };

  it('should generate valid FCPXML with distinct <track> elements for each video and audio track', () => {
    const xml = service.generateFcpxml(mockProject);

    expect(xml).toBeDefined();
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<!DOCTYPE xmeml>');
    expect(xml).toContain('<xmeml version="4">');
    expect(xml).toContain('<name>Oppenheimer_Interchange_Test</name>');
    expect(xml).toContain('<duration>360</duration>'); // 15s * 24fps = 360

    // Video tracks: V1 and V2
    expect(xml).toContain('<track name="V1">');
    expect(xml).toContain('<track name="V2">');
    expect(xml).toContain('Main_Dialogue_V1.mp4');
    expect(xml).toContain('B_Roll_Overlay_V2.mp4');

    // Audio tracks: A1, A2_MUSIC, A3_SFX
    expect(xml).toContain('<track name="A1">');
    expect(xml).toContain('<track name="A2_MUSIC">');
    expect(xml).toContain('<track name="A3_SFX">');
    expect(xml).toContain('Dialogue_Voiceover_A1.wav');
    expect(xml).toContain('Tension_Music_Score_A2.wav');
    expect(xml).toContain('Explosion_SFX_A3.wav');
  });

  it('should generate CMX 3600 EDL with discrete track channels (V, V2, A, A2, A3)', () => {
    const edl = service.generateCmx3600Edl(mockProject);

    expect(edl).toBeDefined();
    expect(edl).toContain('TITLE: OPPENHEIMER_INTERCHANGE_TEST');
    expect(edl).toContain('FCM: NON-DROP FRAME');

    // Discrete channels in EDL events
    expect(edl).toMatch(/001\s+AX\s+V\s+C/);
    expect(edl).toMatch(/002\s+AX\s+V2\s+C/);
    expect(edl).toMatch(/003\s+AX\s+A\s+C/);
    expect(edl).toMatch(/004\s+AX\s+A2\s+C/);
    expect(edl).toMatch(/005\s+AX\s+A3\s+C/);

    // Comments preserving clip names and track metadata
    expect(edl).toContain('* FROM CLIP NAME: Main_Dialogue_V1.mp4');
    expect(edl).toContain('* TRACK: V1');
    expect(edl).toContain('* FROM CLIP NAME: B_Roll_Overlay_V2.mp4');
    expect(edl).toContain('* TRACK: V2');
    expect(edl).toContain('* FROM CLIP NAME: Tension_Music_Score_A2.wav');
    expect(edl).toContain('* TRACK: A2_MUSIC');
  });

  it('should fallback cleanly when project has no clips', () => {
    const emptyProject: InterchangeProject = {
      title: 'Empty_Project',
      fps: 30,
      durationSec: 0,
      clips: [],
    };

    const xml = service.generateFcpxml(emptyProject);
    expect(xml).toContain('<track name="V1"');
    expect(xml).toContain('<track name="A1"');

    const edl = service.generateCmx3600Edl(emptyProject);
    expect(edl).toContain('TITLE: EMPTY_PROJECT');
  });
});
