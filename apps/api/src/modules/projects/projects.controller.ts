import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ProjectsService } from './projects.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { AddMemberDto } from './dto/add-member.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import { CreateVersionDto } from './dto/create-version.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';

@ApiTags('Projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new cinematic production project' })
  @ApiResponse({ status: 201, description: 'Project created and initialized with tracks' })
  async create(@CurrentUser('id') userId: string, @Body() dto: CreateProjectDto) {
    return this.projectsService.create(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List all projects accessible to the current user' })
  @ApiResponse({ status: 200, description: 'Projects returned successfully' })
  async findAll(@CurrentUser('id') userId: string) {
    return this.projectsService.findAllForUser(userId);
  }

  @Public()
  @Get('presets')
  @ApiOperation({ summary: 'List built-in Studio Production Presets with audio/engine defaults' })
  @ApiResponse({ status: 200, description: 'Presets returned' })
  async getPresets() {
    return this.projectsService.getPresets();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get full project workspace graph by ID' })
  @ApiResponse({ status: 200, description: 'Project graph returned successfully' })
  @ApiResponse({ status: 403, description: 'Forbidden - User is not a project member' })
  @ApiResponse({ status: 404, description: 'Project not found' })
  async findOne(@Param('id') projectId: string, @CurrentUser('id') userId: string) {
    return this.projectsService.findOne(projectId, userId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update project settings and metadata' })
  @ApiResponse({ status: 200, description: 'Project updated successfully' })
  @ApiResponse({ status: 403, description: 'Forbidden - Requires Director role' })
  async update(
    @Param('id') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.update(projectId, userId, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete project and cascade associated entities' })
  @ApiResponse({ status: 200, description: 'Project deleted successfully' })
  @ApiResponse({ status: 403, description: 'Forbidden - Requires Director role' })
  async remove(@Param('id') projectId: string, @CurrentUser('id') userId: string) {
    return this.projectsService.remove(projectId, userId);
  }

  // -------------------------------------------------------------
  // COLLABORATORS / MEMBERS
  // -------------------------------------------------------------

  @Get(':id/members')
  @ApiOperation({ summary: 'List all collaborators on the project' })
  @ApiResponse({ status: 200, description: 'List of project members' })
  async getMembers(
    @Param('id') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.projectsService.getMembers(projectId, userId);
  }

  @Post(':id/members')
  @ApiOperation({ summary: 'Invite a collaborator to the project with an assigned role' })
  @ApiResponse({ status: 201, description: 'Member added to project' })
  @ApiResponse({ status: 404, description: 'User email not found' })
  @ApiResponse({ status: 409, description: 'User already a member' })
  async addMember(
    @Param('id') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: AddMemberDto,
  ) {
    return this.projectsService.addMember(projectId, userId, dto);
  }

  @Patch(':id/members/:memberId')
  @ApiOperation({ summary: 'Update a collaborator project role' })
  @ApiResponse({ status: 200, description: 'Member role updated' })
  async updateMemberRole(
    @Param('id') projectId: string,
    @Param('memberId') memberId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.projectsService.updateMemberRole(projectId, userId, memberId, dto);
  }

  @Delete(':id/members/:memberId')
  @ApiOperation({ summary: 'Remove a collaborator from the project' })
  @ApiResponse({ status: 200, description: 'Member removed from project' })
  async removeMember(
    @Param('id') projectId: string,
    @Param('memberId') memberId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.projectsService.removeMember(projectId, userId, memberId);
  }

  // -------------------------------------------------------------
  // IMMUTABLE VERSION SNAPSHOTS
  // -------------------------------------------------------------

  @Post(':id/versions')
  @ApiOperation({ summary: 'Capture an immutable deterministic snapshot of the project' })
  @ApiResponse({ status: 201, description: 'Immutable snapshot version created' })
  @ApiResponse({ status: 409, description: 'Version tag already exists' })
  async createVersion(
    @Param('id') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateVersionDto,
  ) {
    return this.projectsService.createVersion(projectId, userId, dto);
  }

  @Get(':id/versions')
  @ApiOperation({ summary: 'List version history for the project' })
  @ApiResponse({ status: 200, description: 'Version history returned' })
  async getVersions(@Param('id') projectId: string, @CurrentUser('id') userId: string) {
    return this.projectsService.getVersions(projectId, userId);
  }

  @Get(':id/versions/:versionId')
  @ApiOperation({ summary: 'Inspect a specific immutable snapshot version by ID' })
  @ApiResponse({ status: 200, description: 'Full snapshot data returned' })
  @ApiResponse({ status: 404, description: 'Version not found' })
  async getVersionById(
    @Param('id') projectId: string,
    @Param('versionId') versionId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.projectsService.getVersionById(projectId, versionId, userId);
  }

  @Post(':id/versions/:versionId/restore')
  @ApiOperation({ summary: 'Restore a project to an immutable snapshot version' })
  @ApiResponse({ status: 200, description: 'Version restored' })
  @ApiResponse({ status: 404, description: 'Version not found' })
  async restoreVersion(
    @Param('id') projectId: string,
    @Param('versionId') versionId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.projectsService.restoreVersion(projectId, versionId, userId);
  }
}
