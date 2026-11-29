import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { ExportService, ProcessExportPayload } from './export.service';

@Processor('export')
export class ExportProcessor extends WorkerHost {
  private readonly logger = new Logger(ExportProcessor.name);

  constructor(private readonly exportService: ExportService) {
    super();
  }

  async process(job: Job<ProcessExportPayload>): Promise<unknown> {
    const jobId = job.data?.jobId || job.id;
    this.logger.log(`[BULLMQ_WORKER_PID=${process.pid}] Processing export job ${jobId} (name: ${job.name})`);
    return this.exportService.executeExportPipelinePayload(job.data);
  }
}
