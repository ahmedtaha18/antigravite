import {
  Controller,
  Get,
  Post,
  Body,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AiRegistryService } from './ai-registry.service';
import { EstimateCostDto } from './dto/estimate-cost.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ProductionMedium, ProviderCategory } from '@prisma/client';

@ApiTags('AI Engine Registry & Pre-Flight FinOps Estimator')
@ApiBearerAuth()
@Controller('ai-engine')
export class AiEngineController {
  constructor(private readonly aiRegistryService: AiRegistryService) {}

  @Public()
  @Get('providers')
  @ApiOperation({ summary: 'List supported AI model adapters, pricing, and capability descriptors' })
  @ApiQuery({ name: 'category', enum: ProviderCategory, required: false })
  @ApiQuery({ name: 'medium', enum: ProductionMedium, required: false })
  async getProviders(
    @Query('category') category?: ProviderCategory,
    @Query('medium') medium?: ProductionMedium,
  ) {
    return this.aiRegistryService.getProviders(category, medium);
  }

  @Post('estimate')
  @ApiOperation({ summary: 'Pre-Flight Cost Estimator: verify USD pricing & check project/credential budget headroom' })
  @ApiResponse({ status: 200, description: 'Cost estimate & budget headroom check result' })
  async estimateCost(
    @CurrentUser('id') userId: string,
    @Body() dto: EstimateCostDto,
  ) {
    return this.aiRegistryService.estimateCost(userId, dto);
  }
}
