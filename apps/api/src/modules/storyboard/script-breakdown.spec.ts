import { Test, TestingModule } from '@nestjs/testing';
import { StoryboardController } from './storyboard.controller';
import { StoryboardService } from './storyboard.service';
import { ScriptBreakdownDto } from './dto/script-breakdown.dto';
import { ProviderType } from '@prisma/client';

describe('Storyboard Breakdown Controller & Service', () => {
  let controller: StoryboardController;
  let service: StoryboardService;

  const mockBreakdownResponse = {
    scenesCreated: 1,
    charactersDetected: ['ELENA'],
    locationsDetected: ['NEON ALLEYWAY'],
    lookBible: {
      visualStyle: 'Photorealistic 35mm Anamorphic Film',
      colorPalette: ['#111827', '#f59e0b'],
      lightingDirectives: 'Chiaroscuro amber and cyan',
      opticsDirectives: '50mm Anamorphic Prime',
      textureDirectives: 'Fine 35mm grain',
    },
  };

  const mockStoryboardService = {
    scriptBreakdown: jest.fn().mockResolvedValue(mockBreakdownResponse),
    findShotTakes: jest.fn().mockResolvedValue([
      { id: 'take-1', shotId: 'shot-1', takeNumber: 1, isSelected: true },
    ]),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [StoryboardController],
      providers: [
        {
          provide: StoryboardService,
          useValue: mockStoryboardService,
        },
      ],
    }).compile();

    controller = module.get<StoryboardController>(StoryboardController);
    service = module.get<StoryboardService>(StoryboardService);
  });

  it('should route and execute scriptBreakdown with valid DTO', async () => {
    const dto: ScriptBreakdownDto = {
      rawScriptText: 'EXT. NEON ALLEYWAY - NIGHT\n\nRain hammers down. ELENA (30s) emerges.\n\nELENA\nMove fast.',
      provider: ProviderType.GEMINI,
    };

    const result = await controller.scriptBreakdown('proj-123', 'user-1', dto);

    expect(result).toBeDefined();
    expect(result.scenesCreated).toBe(1);
    expect(result.charactersDetected).toContain('ELENA');
    expect(result.locationsDetected).toContain('NEON ALLEYWAY');
    expect(service.scriptBreakdown).toHaveBeenCalledWith('proj-123', 'user-1', dto);
  });

  it('should retrieve shot takes list', async () => {
    const takes = await controller.findShotTakes('shot-1', 'user-1');
    expect(takes).toHaveLength(1);
    expect(takes[0].id).toBe('take-1');
    expect(service.findShotTakes).toHaveBeenCalledWith('shot-1', 'user-1');
  });
});
