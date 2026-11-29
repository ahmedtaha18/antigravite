import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { JobsService, ProcessJobPayload } from './jobs.service';

@Processor('jobs')
export class JobsProcessor extends WorkerHost {
  private readonly logger = new Logger(JobsProcessor.name);

  constructor(private readonly jobsService: JobsService) {
    super();
  }

  async process(job: Job<ProcessJobPayload>): Promise<unknown> {
    const jobId = job.data?.jobId || job.id;
    this.logger.log(`[BULLMQ_WORKER_PID=${process.pid}] Processing AI job ${jobId} (name: ${job.name})`);
    return this.jobsService.executeJobPayload(job.data);
  }
}
