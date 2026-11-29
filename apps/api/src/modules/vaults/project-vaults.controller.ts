import { Controller, Post, Delete, Param, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { VaultsService } from './vaults.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Project Vault Linking')
@ApiBearerAuth()
@Controller()
export class ProjectVaultsController {
  constructor(private readonly vaultsService: VaultsService) {}

  // -------------------------------------------------------------
  // CROSS-PROJECT CHARACTER LINKING
  // -------------------------------------------------------------

  @Post([
    'projects/:projectId/vaults/characters/:characterId',
    'projects/:projectId/characters/:characterId',
  ])
  @ApiOperation({ summary: 'Attach a reusable Character from the Vault to this project' })
  @ApiResponse({ status: 200, description: 'Character linked to project' })
  async linkCharacter(
    @Param('projectId') projectId: string,
    @Param('characterId') characterId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.linkCharacterToProject(projectId, characterId, userId);
  }

  @Delete([
    'projects/:projectId/vaults/characters/:characterId',
    'projects/:projectId/characters/:characterId',
  ])
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Detach a Character from this project (remains in global Vault)' })
  @ApiResponse({ status: 200, description: 'Character unlinked from project' })
  async unlinkCharacter(
    @Param('projectId') projectId: string,
    @Param('characterId') characterId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.unlinkCharacterFromProject(projectId, characterId, userId);
  }

  // -------------------------------------------------------------
  // CROSS-PROJECT LOCATION LINKING
  // -------------------------------------------------------------

  @Post([
    'projects/:projectId/vaults/locations/:locationId',
    'projects/:projectId/locations/:locationId',
  ])
  @ApiOperation({ summary: 'Attach a reusable Location from the Vault to this project' })
  @ApiResponse({ status: 200, description: 'Location linked to project' })
  async linkLocation(
    @Param('projectId') projectId: string,
    @Param('locationId') locationId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.linkLocationToProject(projectId, locationId, userId);
  }

  @Delete([
    'projects/:projectId/vaults/locations/:locationId',
    'projects/:projectId/locations/:locationId',
  ])
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Detach a Location from this project (remains in global Vault)' })
  @ApiResponse({ status: 200, description: 'Location unlinked from project' })
  async unlinkLocation(
    @Param('projectId') projectId: string,
    @Param('locationId') locationId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.unlinkLocationFromProject(projectId, locationId, userId);
  }

  // -------------------------------------------------------------
  // CROSS-PROJECT PROP LINKING
  // -------------------------------------------------------------

  @Post([
    'projects/:projectId/vaults/props/:propId',
    'projects/:projectId/props/:propId',
  ])
  @ApiOperation({ summary: 'Attach a reusable Prop from the Vault to this project' })
  @ApiResponse({ status: 200, description: 'Prop linked to project' })
  async linkProp(
    @Param('projectId') projectId: string,
    @Param('propId') propId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.linkPropToProject(projectId, propId, userId);
  }

  @Delete([
    'projects/:projectId/vaults/props/:propId',
    'projects/:projectId/props/:propId',
  ])
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Detach a Prop from this project (remains in global Vault)' })
  @ApiResponse({ status: 200, description: 'Prop unlinked from project' })
  async unlinkProp(
    @Param('projectId') projectId: string,
    @Param('propId') propId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.unlinkPropFromProject(projectId, propId, userId);
  }
}
