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
import { CredentialsService } from './credentials.service';
import { CreateCredentialDto } from './dto/create-credential.dto';
import { UpdateCredentialDto } from './dto/update-credential.dto';
import { ProbeCredentialDto } from './dto/probe-credential.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Provider Credentials Vault & FinOps')
@ApiBearerAuth()
@Controller('credentials')
export class CredentialsController {
  constructor(private readonly credentialsService: CredentialsService) {}

  @Post()
  @ApiOperation({ summary: 'Store an encrypted AI Provider API key in the Vault' })
  @ApiResponse({ status: 201, description: 'Credential stored with masked key hint' })
  async create(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateCredentialDto,
  ) {
    return this.credentialsService.create(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List all stored credentials with budget/balance status' })
  @ApiResponse({ status: 200, description: 'Credentials returned' })
  async findAll(@CurrentUser('id') userId: string) {
    return this.credentialsService.findAll(userId);
  }

  @Post('auto-heal-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Probe all active credentials and auto-heal deprecated/gated/retired models in PostgreSQL' })
  @ApiResponse({ status: 200, description: 'Auto-heal report returned' })
  async autoHealAll(@CurrentUser('id') userId: string) {
    return this.credentialsService.autoHealAll(userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a specific credential status and quota' })
  @ApiResponse({ status: 200, description: 'Credential returned' })
  async findOne(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.credentialsService.findOne(userId, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update credential label, budget limits, or rotate key' })
  @ApiResponse({ status: 200, description: 'Credential updated' })
  async update(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateCredentialDto,
  ) {
    return this.credentialsService.update(userId, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke and delete credential from Vault' })
  @ApiResponse({ status: 200, description: 'Credential deleted' })
  async remove(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.credentialsService.remove(userId, id);
  }

  @Post(':id/verify')
  @ApiOperation({ summary: 'Perform a live connectivity verification probe with the provider' })
  @ApiResponse({ status: 200, description: 'Verification test result' })
  async verify(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.credentialsService.verify(userId, id);
  }

  @Post(':id/probe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pre-flight readiness & capability probe reporting Working vs. Failing routes and cooldowns' })
  @ApiResponse({ status: 200, description: 'Structured pre-flight readiness report returned' })
  async probe(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @Body() dto?: ProbeCredentialDto,
  ) {
    return this.credentialsService.probe(userId, id, dto);
  }

  @Get(':id/models')
  @ApiOperation({ summary: 'Discover live available models for this credential' })
  @ApiResponse({ status: 200, description: 'Discovered model IDs returned' })
  async discoverModels(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.credentialsService.discoverModels(userId, id);
  }

  @Post(':id/sync-balance')
  @ApiOperation({ summary: 'Sync live remaining balance and compute budget headroom alert' })
  @ApiResponse({ status: 200, description: 'Balance synced' })
  async syncBalance(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.credentialsService.syncBalance(userId, id);
  }
}

@ApiTags('Provider Credentials Vault & FinOps')
@ApiBearerAuth()
@Controller('providers')
export class ProvidersHealAliasController {
  constructor(private readonly credentialsService: CredentialsService) {}

  @Post('auto-heal-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'One-click Vault Healer: probe all credentials and auto-heal broken models' })
  @ApiResponse({ status: 200, description: 'Auto-heal report returned' })
  async autoHealAll(@CurrentUser('id') userId: string) {
    return this.credentialsService.autoHealAll(userId);
  }
}
