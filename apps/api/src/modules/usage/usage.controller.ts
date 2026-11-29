import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { UsageService } from './usage.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard)
@Controller()
export class UsageController {
  constructor(private readonly usageService: UsageService) {}

  @Get('projects/:projectId/usage')
  getProjectUsage(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.usageService.getProjectUsage(projectId, userId);
  }

  @Get('usage/overview')
  getGlobalOverview(@CurrentUser('id') userId: string) {
    return this.usageService.getGlobalOverview(userId);
  }
}
