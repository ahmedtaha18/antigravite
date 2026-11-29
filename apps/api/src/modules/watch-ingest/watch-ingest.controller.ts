import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UpdateWatchConfigDto } from './dto/watch-ingest.dto';
import { WatchIngestService } from './watch-ingest.service';

@ApiTags('Hybrid Watch-Folder Auto-Ingest')
@ApiBearerAuth()
@Controller('ingest')
export class WatchIngestController {
  constructor(private readonly watchIngestService: WatchIngestService) {}

  @Get('status')
  @ApiOperation({ summary: 'Get watch-folder configuration, armed target, and recent ingested assets' })
  @ApiResponse({ status: 200, description: 'Watch-folder status returned' })
  getStatus() {
    return this.watchIngestService.getStatus();
  }

  @Post('config')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update watch-folder enablement, path, or armed target entity' })
  @ApiResponse({ status: 200, description: 'Watch-folder configuration updated' })
  updateConfig(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateWatchConfigDto,
  ) {
    return this.watchIngestService.updateConfig(userId, dto);
  }

  @Post('scan')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Trigger an immediate deterministic scan of the watch-folder' })
  @ApiResponse({ status: 200, description: 'Watch-folder scan completed' })
  scanNow(@CurrentUser('id') userId: string) {
    return this.watchIngestService.scanNow(userId);
  }
}
