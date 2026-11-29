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
}
