import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseIntPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { StoryboardService } from './storyboard.service';
import { CreateSceneDto } from './dto/create-scene.dto';
import { UpdateSceneDto } from './dto/update-scene.dto';
import { CreateShotDto } from './dto/create-shot.dto';
import { UpdateShotDto } from './dto/update-shot.dto';
import { GenerateAnglesDto } from './dto/generate-angles.dto';
import { ExtendTakeDto } from './dto/extend-take.dto';
import { RetrySegmentDto } from './dto/retry-segment.dto';
import { ScriptBreakdownDto } from './dto/script-breakdown.dto';
import { GenerateScreenplayDto } from './dto/generate-screenplay.dto';
import { ExtractBibleBreakdownDto } from './dto/extract-bible-breakdown.dto';
import { RefineScriptDto } from './dto/refine-script.dto';
import { AuditionVoiceDto, SynthesizeTtsDto } from './dto/synthesize-tts.dto';
import {
  CraftCharacterPromptDto,
  CraftVisualAssetPromptDto,
  DiagnosticImageDto,
  FrontCandidatesDto,
  GenerateLocationConceptArtDto,
  GenerateLocationConceptCandidatesDto,
  GeneratePropConceptCandidatesDto,
  SingleFrontCandidateDto,
  SyncCastMediumDto,
  TurnaroundFromHeroDto,
  TurnaroundPreviewDto,
} from './dto/turnaround-preview.dto';
import { CreateTakeDto } from './dto/create-take.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Storyboard, Style-Adaptive Compiler & Multi-Take Engine')
@ApiBearerAuth()
@Controller()
export class StoryboardController {
  constructor(private readonly storyboardService: StoryboardService) {}

  // -------------------------------------------------------------
  // AUTONOMOUS AI SHOWRUNNER & SCRIPT BREAKDOWN
  // -------------------------------------------------------------

  @Post('projects/:projectId/script/generate')
  @ApiOperation({ summary: 'Generate a formatted cinematic screenplay from a concept using active Vault TEXT LLM' })
  @ApiResponse({ status: 201, description: 'Screenplay generated and persisted on project' })
  async generateScreenplay(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: GenerateScreenplayDto,
  ) {
    return this.storyboardService.generateScreenplay(projectId, userId, dto);
  }

  @Post('projects/:projectId/script/refine')
  @ApiOperation({ summary: 'Refine screenplay in Tool 1 -> Tool 2 multi-pass chaining while preserving headings and cast names' })
  @ApiResponse({ status: 201, description: 'Screenplay refined and persisted on project' })
  async refineScreenplay(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: RefineScriptDto,
  ) {
    return this.storyboardService.refineScreenplay(projectId, userId, dto);
  }

  @Post(['projects/:projectId/scripts/breakdown', 'projects/:projectId/storyboard/breakdown'])
  @ApiOperation({ summary: 'Parse screenplay into full Production Bible (Characters, Locations, Props, Voices) and pre-bound Shots' })
  @ApiResponse({ status: 201, description: 'Production Bible extracted and pre-bound storyboard created' })
  async scriptBreakdown(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ExtractBibleBreakdownDto,
  ) {
    return this.storyboardService.scriptBreakdown(projectId, userId, dto);
  }

  // -------------------------------------------------------------
  // SCENES
  // -------------------------------------------------------------

  @Post('projects/:projectId/scenes')
  @ApiOperation({ summary: 'Create a new Scene with sound cues and production medium' })
  @ApiResponse({ status: 201, description: 'Scene created' })
  async createScene(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateSceneDto,
  ) {
    return this.storyboardService.createScene(projectId, userId, dto);
  }

  @Get('projects/:projectId/scenes')
  @ApiOperation({ summary: 'List all Scenes and Shot Takes for a project' })
  async findScenes(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.findScenes(projectId, userId);
  }

  @Get('scenes/:sceneId')
  @ApiOperation({ summary: 'Get Scene details with linked Character and Location' })
  async findScene(
    @Param('sceneId') sceneId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.findScene(sceneId, userId);
  }

  @Patch('scenes/:sceneId')
  @ApiOperation({ summary: 'Update Scene heading, description, or sound cues' })
  async updateScene(
    @Param('sceneId') sceneId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateSceneDto,
  ) {
    return this.storyboardService.updateScene(sceneId, userId, dto);
  }

  @Delete('scenes/:sceneId')
  @ApiOperation({ summary: 'Delete Scene and associated Shots' })
  async deleteScene(
    @Param('sceneId') sceneId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.deleteScene(sceneId, userId);
  }

  // -------------------------------------------------------------
  // SHOTS
  // -------------------------------------------------------------

  @Post('scenes/:sceneId/shots')
  @ApiOperation({ summary: 'Create a new Shot with 180-degree spatial blocking attributes' })
  @ApiResponse({ status: 201, description: 'Shot created' })
  async createShot(
    @Param('sceneId') sceneId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateShotDto,
  ) {
    return this.storyboardService.createShot(sceneId, userId, dto);
  }

  @Get('shots/:shotId')
  @ApiOperation({ summary: 'Get Shot details and Takes' })
  async findShot(
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.findShot(shotId, userId);
  }

  @Patch('shots/:shotId')
  @ApiOperation({ summary: 'Update Shot spatial positioning, Vault bindings, angle, or duration' })
  async updateShot(
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateShotDto,
  ) {
    return this.storyboardService.updateShot(shotId, userId, dto);
  }

  @Post('shots/:shotId/sync-scene')
  @ApiOperation({ summary: 'Sync active Shot locationId and characterIds across all shots in the parent Scene' })
  async syncShotBindingsToScene(
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.syncShotBindingsToScene(shotId, userId);
  }

  @Delete('shots/:shotId')
  @ApiOperation({ summary: 'Delete Shot' })
  async deleteShot(
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.deleteShot(shotId, userId);
  }

  // -------------------------------------------------------------
  // STYLE-ADAPTIVE CONSISTENCY COMPILER
  // -------------------------------------------------------------

  @Get('shots/:shotId/compile-prompt')
  @ApiOperation({ summary: 'Compile master prompt fusing ProductionMedium, Character turnaround, Location & 180-rule blocking' })
  @ApiResponse({ status: 200, description: 'Compiled rendering directives with zero cross-contamination' })
  async compileShotPrompt(
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.compileShotPrompt(shotId, userId);
  }

  // -------------------------------------------------------------
  // MULTI-TAKE ACTIVATION & LISTING
  // -------------------------------------------------------------

  @Get('shots/:shotId/takes')
  @ApiOperation({ summary: 'List all ShotTakes for a shot' })
  @ApiResponse({ status: 200, description: 'List of takes' })
  async findShotTakes(
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.findShotTakes(shotId, userId);
  }

  @Post('shots/:shotId/takes')
  @ApiOperation({ summary: 'Bind a local or uploaded MediaAsset to a Shot as a ShotTake' })
  @ApiResponse({ status: 201, description: 'MediaAsset bound as ShotTake' })
  async bindMediaTake(
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateTakeDto,
  ) {
    return this.storyboardService.bindMediaTake(shotId, userId, dto);
  }

  @Patch('shots/:shotId/takes/:takeId/activate')
  @ApiOperation({ summary: 'Activate a ShotTake for timeline auditioning and NLE mastering' })
  @ApiResponse({ status: 200, description: 'Take activated' })
  async activateTake(
    @Param('shotId') shotId: string,
    @Param('takeId') takeId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.activateTake(shotId, takeId, userId);
  }

  // -------------------------------------------------------------
  // ALTERNATE CAMERA ANGLES
  // -------------------------------------------------------------

  @Post('shots/:shotId/angles')
  @ApiOperation({ summary: 'Generate alternate camera coverage shots adhering strictly to the 180-degree rule' })
  @ApiResponse({ status: 201, description: 'Alternate angle shots created' })
  async generateAngles(
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: GenerateAnglesDto,
  ) {
    return this.storyboardService.generateAlternateAngles(shotId, userId, dto);
  }

  // -------------------------------------------------------------
  // CONTINUOUS LONG-TAKE VIDEO CHAINING & SURGICAL SEGMENT RETRY
  // -------------------------------------------------------------

  @Post('shots/:shotId/takes/:takeId/extend')
  @ApiOperation({ summary: 'Extend a video take with continuous multi-segment last-frame chaining' })
  @ApiResponse({ status: 201, description: 'Extension segment created' })
  async extendTake(
    @Param('shotId') shotId: string,
    @Param('takeId') takeId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ExtendTakeDto,
  ) {
    return this.storyboardService.extendTake(shotId, takeId, userId, dto);
  }

  @Post('shots/:shotId/takes/:takeId/segments/:segmentIndex/retry')
  @ApiOperation({ summary: 'Surgically re-generate an individual video segment without touching other segments' })
  @ApiResponse({ status: 200, description: 'Segment retried' })
  async retrySegment(
    @Param('shotId') shotId: string,
    @Param('takeId') takeId: string,
    @Param('segmentIndex', ParseIntPipe) segmentIndex: number,
    @CurrentUser('id') userId: string,
    @Body() dto: RetrySegmentDto,
  ) {
    return this.storyboardService.retrySegment(shotId, takeId, segmentIndex, userId, dto);
  }

  @Get('projects/:projectId/vault/tts-catalog')
  @ApiOperation({ summary: 'Get complete 30-voice Gemini casting roster, dialect presets, emotions, and pacing options' })
  async getTtsCatalog(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.getTtsCatalog(projectId, userId);
  }

  @Post('projects/:projectId/shots/:shotId/tts')
  @ApiOperation({ summary: 'Generate dialogue TTS .wav for a single shot using ElevenLabs or Gemini Native TTS fallback' })
  async generateShotTts(
    @Param('projectId') projectId: string,
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
    @Body() dto?: SynthesizeTtsDto,
  ) {
    return this.storyboardService.generateShotTts(projectId, shotId, userId, dto);
  }

  @Post('projects/:projectId/vault/voices/:voiceId/audition')
  @ApiOperation({ summary: 'Generate in-studio Voice Profile audition .wav using ElevenLabs or Gemini Native TTS fallback' })
  async generateVoiceAudition(
    @Param('projectId') projectId: string,
    @Param('voiceId') voiceId: string,
    @CurrentUser('id') userId: string,
    @Body() dto?: AuditionVoiceDto,
  ) {
    return this.storyboardService.generateVoiceAudition(projectId, voiceId, userId, dto);
  }

  @Delete('projects/:projectId/vault/voices/:voiceId/audition/:takeId')
  @ApiOperation({ summary: 'Delete an individual audition take from a Voice Profile history' })
  async deleteVoiceAuditionTake(
    @Param('projectId') projectId: string,
    @Param('voiceId') voiceId: string,
    @Param('takeId') takeId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.deleteVoiceAuditionTake(projectId, voiceId, takeId, userId);
  }

  @Post('projects/:projectId/vault/voices/:voiceId/sync-shots')
  @ApiOperation({ summary: 'Retroactively re-synthesize all character dialogue shots using locked casting settings with timeline ripple safety' })
  async syncCharacterShots(
    @Param('projectId') projectId: string,
    @Param('voiceId') voiceId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.syncCharacterShots(projectId, voiceId, userId);
  }

  @Post('projects/:projectId/vault/characters/craft-prompt')
  @ApiOperation({ summary: 'Cached bilingual character visual prompt crafter' })
  async craftCharacterPrompt(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CraftCharacterPromptDto,
  ) {
    return this.storyboardService.craftCharacterPrompt(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/characters/sync-medium')
  @ApiOperation({ summary: 'Sync visual medium across all characters in a project' })
  async syncCastMedium(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: SyncCastMediumDto,
  ) {
    return this.storyboardService.syncCastMedium(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/characters/front-candidates')
  @ApiOperation({ summary: 'Stage 1 Hero Casting: generate 3 distinct FRONT portrait options with spaced LCG seeds' })
  async generateCharacterFrontCandidates(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: FrontCandidatesDto,
  ) {
    return this.storyboardService.generateCharacterFrontCandidates(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/characters/front-candidate-single')
  @ApiOperation({ summary: 'Regenerate a single Stage 1 Hero Casting candidate take (0, 1, or 2) backed by S3' })
  async regenerateSingleFrontCandidate(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: SingleFrontCandidateDto,
  ) {
    return this.storyboardService.regenerateSingleFrontCandidate(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/characters/turnaround-from-hero')
  @ApiOperation({ summary: 'Stage 2 Hero Casting: extract Vision anchor from hero front and generate Side 90 / Back 180' })
  async generateTurnaroundFromHero(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: TurnaroundFromHeroDto,
  ) {
    return this.storyboardService.generateTurnaroundFromHero(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/locations/concept-art')
  @ApiOperation({ summary: 'Generate 16:9 location concept art via Google Flow Autopilot or AiRegistry' })
  async generateLocationConceptArt(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: GenerateLocationConceptArtDto,
  ) {
    return this.storyboardService.generateLocationConceptArt(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/locations/concept-candidates')
  @ApiOperation({ summary: 'Generate 3 distinct 16:9 location concept candidates via Flow Autopilot or AiRegistry' })
  async generateLocationConceptCandidates(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: GenerateLocationConceptCandidatesDto,
  ) {
    return this.storyboardService.generateLocationConceptCandidates(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/locations/concept-candidate-single')
  @ApiOperation({ summary: 'Regenerate a single location concept candidate take (0, 1, or 2)' })
  async generateSingleLocationConceptCandidate(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: GenerateLocationConceptCandidatesDto,
  ) {
    return this.storyboardService.generateSingleLocationConceptCandidate(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/props/concept-candidates')
  @ApiOperation({ summary: 'Generate 3 distinct 16:9 prop concept candidates via Flow Autopilot or AiRegistry' })
  async generatePropConceptCandidates(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: GeneratePropConceptCandidatesDto,
  ) {
    return this.storyboardService.generatePropConceptCandidates(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/props/concept-candidate-single')
  @ApiOperation({ summary: 'Regenerate a single prop concept candidate take (0, 1, or 2)' })
  async generateSinglePropConceptCandidate(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: GeneratePropConceptCandidatesDto,
  ) {
    return this.storyboardService.generateSinglePropConceptCandidate(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/assets/craft-prompt')
  @ApiOperation({ summary: 'Governed Visual Prompt Architect for Location and Prop concept art' })
  async craftVisualAssetPrompt(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CraftVisualAssetPromptDto,
  ) {
    return this.storyboardService.craftVisualAssetPrompt(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/characters/turnaround-preview')
  @ApiOperation({ summary: 'Stateless 3-angle character turnaround generator for unsaved character creation modals' })
  async generateCharacterTurnaroundPreview(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: TurnaroundPreviewDto,
  ) {
    return this.storyboardService.generateCharacterTurnaroundPreview(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/characters/:characterId/turnaround')
  @ApiOperation({ summary: 'Generate and persist 3-angle turnaround (Front/Side/Back) with deterministic seed lock' })
  async generateSavedCharacterTurnaround(
    @Param('projectId') projectId: string,
    @Param('characterId') characterId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.generateSavedCharacterTurnaround(projectId, characterId, userId);
  }

  @Post('projects/:projectId/vault/test-image-pipeline')
  @ApiOperation({ summary: 'Diagnostic probe for the 4-tier Immortal Image Waterfall' })
  async testImagePipeline(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto?: DiagnosticImageDto,
  ) {
    return this.storyboardService.testImagePipeline(projectId, userId, dto);
  }

  @Post('projects/:projectId/vault/test-all-engines')
  @ApiOperation({ summary: 'Unified 3-engine diagnostic probe (TEXT LLM + 4-Tier IMAGE + 30-Voice TTS)' })
  async testAllEngines(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.storyboardService.testAllEngines(projectId, userId);
  }
}
