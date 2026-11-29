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
import { VaultsService } from './vaults.service';
import { CreateCharacterDto } from './dto/create-character.dto';
import { UpdateCharacterDto } from './dto/update-character.dto';
import { CreateLocationDto } from './dto/create-location.dto';
import { UpdateLocationDto } from './dto/update-location.dto';
import { CreatePropDto } from './dto/create-prop.dto';
import { UpdatePropDto } from './dto/update-prop.dto';
import { PresignedUploadDto } from './dto/presigned-upload.dto';
import { GenerateVaultImageDto } from './dto/generate-vault-image.dto';
import { CreateVoiceProfileDto } from './dto/create-voice-profile.dto';
import { UpdateVoiceProfileDto } from './dto/update-voice-profile.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Production Bible Vaults')
@ApiBearerAuth()
@Controller('vaults')
export class VaultsController {
  constructor(private readonly vaultsService: VaultsService) {}

  // -------------------------------------------------------------
  // VOICE & CREATURE CASTING LIBRARY
  // -------------------------------------------------------------

  @Post('voices')
  @ApiOperation({ summary: 'Create a reusable Voice Profile in the Casting Vault' })
  @ApiResponse({ status: 201, description: 'Voice profile created' })
  async createVoiceProfile(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateVoiceProfileDto,
  ) {
    return this.vaultsService.createVoiceProfile(userId, dto);
  }

  @Get('voices')
  @ApiOperation({ summary: 'List all Voice Profiles in the user Casting Vault' })
  @ApiResponse({ status: 200, description: 'Voice profiles returned' })
  async findVoiceProfiles(@CurrentUser('id') userId: string) {
    return this.vaultsService.findVoiceProfiles(userId);
  }

  @Get('voices/:id')
  @ApiOperation({ summary: 'Get Voice Profile details by ID' })
  @ApiResponse({ status: 200, description: 'Voice profile found' })
  async findVoiceProfile(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.findVoiceProfile(userId, id);
  }

  @Patch('voices/:id')
  @ApiOperation({ summary: 'Update Voice Profile characteristics and mappings' })
  @ApiResponse({ status: 200, description: 'Voice profile updated' })
  async updateVoiceProfile(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateVoiceProfileDto,
  ) {
    return this.vaultsService.updateVoiceProfile(userId, id, dto);
  }

  @Delete('voices/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete Voice Profile from Casting Vault' })
  @ApiResponse({ status: 200, description: 'Voice profile deleted' })
  async deleteVoiceProfile(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.deleteVoiceProfile(userId, id);
  }

  // -------------------------------------------------------------
  // PRESIGNED S3 UPLOAD URL
  // -------------------------------------------------------------

  @Post('presign-upload')
  @ApiOperation({ summary: 'Generate a presigned S3/MinIO upload URL for vault media references' })
  @ApiResponse({ status: 201, description: 'Presigned upload URL and public CDN URL generated' })
  async generatePresignedUpload(
    @CurrentUser('id') userId: string,
    @Body() dto: PresignedUploadDto,
  ) {
    return this.vaultsService.generatePresignedUpload(userId, dto);
  }

  @Post('generate-image')
  @ApiOperation({ summary: 'Generate AI portrait or concept art for a Vault asset using active IMAGE provider' })
  @ApiResponse({ status: 201, description: 'AI image generated and uploaded to MinIO' })
  async generateVaultImage(
    @CurrentUser('id') userId: string,
    @Body() dto: GenerateVaultImageDto,
  ) {
    return this.vaultsService.generateVaultImage(userId, dto);
  }

  // -------------------------------------------------------------
  // CHARACTERS
  // -------------------------------------------------------------

  @Post('characters')
  @ApiOperation({ summary: 'Create a reusable, user-owned Character in the Production Bible' })
  @ApiResponse({ status: 201, description: 'Character created in Vault' })
  async createCharacter(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateCharacterDto,
  ) {
    return this.vaultsService.createCharacter(userId, dto);
  }

  @Get('characters')
  @ApiOperation({ summary: 'List all Characters owned by current user' })
  @ApiResponse({ status: 200, description: 'Characters returned' })
  async findCharacters(@CurrentUser('id') userId: string) {
    return this.vaultsService.findCharacters(userId);
  }

  @Get('characters/:id')
  @ApiOperation({ summary: 'Get Character details by ID' })
  @ApiResponse({ status: 200, description: 'Character found' })
  @ApiResponse({ status: 404, description: 'Character not found' })
  async findCharacter(
    @Param('id') characterId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.findCharacter(userId, characterId);
  }

  @Patch('characters/:id')
  @ApiOperation({ summary: 'Update Character profile and consistency tags' })
  @ApiResponse({ status: 200, description: 'Character updated' })
  async updateCharacter(
    @Param('id') characterId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateCharacterDto,
  ) {
    return this.vaultsService.updateCharacter(userId, characterId, dto);
  }

  @Delete('characters/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete Character from global Vault' })
  @ApiResponse({ status: 200, description: 'Character deleted' })
  async deleteCharacter(
    @Param('id') characterId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.deleteCharacter(userId, characterId);
  }

  // -------------------------------------------------------------
  // LOCATIONS
  // -------------------------------------------------------------

  @Post('locations')
  @ApiOperation({ summary: 'Create a reusable, user-owned Location in the Production Bible' })
  @ApiResponse({ status: 201, description: 'Location created in Vault' })
  async createLocation(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateLocationDto,
  ) {
    return this.vaultsService.createLocation(userId, dto);
  }

  @Get('locations')
  @ApiOperation({ summary: 'List all Locations owned by current user' })
  @ApiResponse({ status: 200, description: 'Locations returned' })
  async findLocations(@CurrentUser('id') userId: string) {
    return this.vaultsService.findLocations(userId);
  }

  @Get('locations/:id')
  @ApiOperation({ summary: 'Get Location details by ID' })
  @ApiResponse({ status: 200, description: 'Location found' })
  @ApiResponse({ status: 404, description: 'Location not found' })
  async findLocation(
    @Param('id') locationId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.findLocation(userId, locationId);
  }

  @Patch('locations/:id')
  @ApiOperation({ summary: 'Update Location atmospheric settings and prompts' })
  @ApiResponse({ status: 200, description: 'Location updated' })
  async updateLocation(
    @Param('id') locationId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateLocationDto,
  ) {
    return this.vaultsService.updateLocation(userId, locationId, dto);
  }

  @Delete('locations/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete Location from global Vault' })
  @ApiResponse({ status: 200, description: 'Location deleted' })
  async deleteLocation(
    @Param('id') locationId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.vaultsService.deleteLocation(userId, locationId);
  }

  // -------------------------------------------------------------
  // PROPS
  // -------------------------------------------------------------

  @Post('props')
  @ApiOperation({ summary: 'Create a reusable, user-owned Prop in the Production Bible' })
  @ApiResponse({ status: 201, description: 'Prop created in Vault' })
  async createProp(@CurrentUser('id') userId: string, @Body() dto: CreatePropDto) {
    return this.vaultsService.createProp(userId, dto);
  }

  @Get('props')
  @ApiOperation({ summary: 'List all Props owned by current user' })
  @ApiResponse({ status: 200, description: 'Props returned' })
  async findProps(@CurrentUser('id') userId: string) {
    return this.vaultsService.findProps(userId);
  }

  @Get('props/:id')
  @ApiOperation({ summary: 'Get Prop details by ID' })
  @ApiResponse({ status: 200, description: 'Prop found' })
  @ApiResponse({ status: 404, description: 'Prop not found' })
  async findProp(@Param('id') propId: string, @CurrentUser('id') userId: string) {
    return this.vaultsService.findProp(userId, propId);
  }

  @Patch('props/:id')
  @ApiOperation({ summary: 'Update Prop details and prompt tags' })
  @ApiResponse({ status: 200, description: 'Prop updated' })
  async updateProp(
    @Param('id') propId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdatePropDto,
  ) {
    return this.vaultsService.updateProp(userId, propId, dto);
  }

  @Delete('props/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete Prop from global Vault' })
  @ApiResponse({ status: 200, description: 'Prop deleted' })
  async deleteProp(@Param('id') propId: string, @CurrentUser('id') userId: string) {
    return this.vaultsService.deleteProp(userId, propId);
  }
}
