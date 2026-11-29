import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { UserRole } from '@prisma/client';

@Injectable()
export class UsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
  ) {}

  async getProjectUsage(projectId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.VIEWER,
      UserRole.ADMIN,
    ]);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        title: true,
        budgetCapUSD: true,
        currentSpendUSD: true,
      },
    });

    if (!project) {
      throw new NotFoundException(`Project with ID ${projectId} not found`);
    }

    const costLogs = await this.prisma.costLog.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      include: {
        credential: {
          select: {
            id: true,
            provider: true,
            label: true,
            maskedKeyHint: true,
          },
        },
      },
    });

    // Aggregations
    const providerBreakdown: Record<string, { totalUSD: number; count: number }> = {};
    const stemCategoryBreakdown: Record<string, { totalUSD: number; count: number }> = {};
    const operationBreakdown: Record<string, { totalUSD: number; count: number }> = {};

    let totalCalculatedSpendUSD = 0;

    for (const log of costLogs) {
      const cost = Number(log.totalCostUSD);
      totalCalculatedSpendUSD += cost;

      // Provider
      if (!providerBreakdown[log.providerName]) {
        providerBreakdown[log.providerName] = { totalUSD: 0, count: 0 };
      }
      providerBreakdown[log.providerName].totalUSD += cost;
      providerBreakdown[log.providerName].count += 1;

      // Stem Category
      const stem = log.stemCategory || 'UNSPECIFIED';
      if (!stemCategoryBreakdown[stem]) {
        stemCategoryBreakdown[stem] = { totalUSD: 0, count: 0 };
      }
      stemCategoryBreakdown[stem].totalUSD += cost;
      stemCategoryBreakdown[stem].count += 1;

      // Operation
      if (!operationBreakdown[log.operation]) {
        operationBreakdown[log.operation] = { totalUSD: 0, count: 0 };
      }
      operationBreakdown[log.operation].totalUSD += cost;
      operationBreakdown[log.operation].count += 1;
    }

    const budgetCapUSD = Number(project.budgetCapUSD);
    const currentSpendUSD = Number(project.currentSpendUSD);
    const utilizationPct = budgetCapUSD > 0 ? (currentSpendUSD / budgetCapUSD) * 100 : 0;

    let alertStatus: 'NORMAL' | 'WARNING' | 'EXCEEDED' = 'NORMAL';
    if (utilizationPct >= 100) {
      alertStatus = 'EXCEEDED';
    } else if (utilizationPct >= 80) {
      alertStatus = 'WARNING';
    }

    return {
      projectId: project.id,
      projectTitle: project.title,
      budget: {
        budgetCapUSD,
        currentSpendUSD,
        calculatedSpendUSD: Math.round(totalCalculatedSpendUSD * 10000) / 10000,
        utilizationPercentage: Math.round(utilizationPct * 100) / 100,
        alertStatus,
      },
      breakdowns: {
        byProvider: providerBreakdown,
        byStemCategory: stemCategoryBreakdown,
        byOperation: operationBreakdown,
      },
      recentLogs: costLogs.slice(0, 50).map((log) => ({
        id: log.id,
        providerName: log.providerName,
        operation: log.operation,
        stemCategory: log.stemCategory,
        unitsUsed: Number(log.unitsUsed),
        totalCostUSD: Number(log.totalCostUSD),
        credentialHint: log.credential?.maskedKeyHint || null,
        createdAt: log.createdAt,
      })),
    };
  }

  async getGlobalOverview(userId: string) {
    const projects = await this.prisma.project.findMany({
      where: {
        members: {
          some: { userId },
        },
      },
      select: {
        id: true,
        title: true,
        budgetCapUSD: true,
        currentSpendUSD: true,
      },
    });

    const credentials = await this.prisma.userCredential.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        provider: true,
        label: true,
        maskedKeyHint: true,
        monthlyBudgetUsd: true,
        currentSpendUsd: true,
        liveRemainingBalanceUsd: true,
        lowBalanceAlertUsd: true,
        isActive: true,
        lastVerifiedAt: true,
        lastBalanceSyncAt: true,
      },
    });

    const totalProjectSpendUSD = projects.reduce(
      (sum, p) => sum + Number(p.currentSpendUSD),
      0,
    );
    const totalProjectBudgetsUSD = projects.reduce(
      (sum, p) => sum + Number(p.budgetCapUSD),
      0,
    );

    const credentialSummaries = credentials.map((cred) => {
      const remaining = cred.liveRemainingBalanceUsd !== null ? Number(cred.liveRemainingBalanceUsd) : null;
      const lowAlertThreshold = cred.lowBalanceAlertUsd !== null ? Number(cred.lowBalanceAlertUsd) : null;
      const isLowBalance = remaining !== null && lowAlertThreshold !== null && remaining <= lowAlertThreshold;

      return {
        id: cred.id,
        provider: cred.provider,
        label: cred.label,
        maskedKeyHint: cred.maskedKeyHint,
        monthlyBudgetUSD: cred.monthlyBudgetUsd !== null ? Number(cred.monthlyBudgetUsd) : null,
        currentSpendUSD: Number(cred.currentSpendUsd),
        liveRemainingBalanceUSD: remaining,
        lowBalanceAlertThresholdUSD: lowAlertThreshold,
        isLowBalanceAlert: isLowBalance,
        isActive: cred.isActive,
        lastVerifiedAt: cred.lastVerifiedAt,
        lastBalanceSyncAt: cred.lastBalanceSyncAt,
      };
    });

    return {
      totalProjects: projects.length,
      totalProjectSpendUSD: Math.round(totalProjectSpendUSD * 100) / 100,
      totalProjectBudgetsUSD: Math.round(totalProjectBudgetsUSD * 100) / 100,
      credentials: credentialSummaries,
      projects: projects.map((p) => ({
        id: p.id,
        title: p.title,
        budgetCapUSD: Number(p.budgetCapUSD),
        currentSpendUSD: Number(p.currentSpendUSD),
      })),
    };
  }
}
