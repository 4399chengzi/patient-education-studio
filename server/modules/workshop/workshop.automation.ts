import { Logger } from '@nestjs/common';
import { Automation, BindTrigger } from '@lark-apaas/fullstack-nestjs-core';
import { WorkshopAccessService } from './workshop.access.service';
import { WorkshopChatService } from './workshop.chat.service';
import { WorkshopWorkflowService } from './workshop.workflow.service';

/** 定时巡检：接管租约过期的工作流与聊天生成任务，保证关掉页面也能继续跑。 */
@Automation()
export class WorkshopAutomationTasksService {
  private readonly logger = new Logger(WorkshopAutomationTasksService.name);

  constructor(
    private readonly workflow: WorkshopWorkflowService,
    private readonly chat: WorkshopChatService,
    private readonly access: WorkshopAccessService,
  ) {}

  @BindTrigger('workshop_task_sweep')
  async sweepStaleTasks(): Promise<void> {
    const workflowResumed = await this.workflow.resumeAllStale();
    const chatResumed = await this.chat.resumeAllStale();
    this.logger.log(
      `任务巡检完成：续跑工作流 ${workflowResumed} 个、聊天生成 ${chatResumed} 个`,
    );
  }

  @BindTrigger('workshop_access_daily_rollup')
  async rollupAccessReport(): Promise<void> {
    const result = await this.access.rollupRecent(7);
    this.logger.log(
      `访问报告自动汇总完成：固化 ${result.processed} 天，最新日期 ${result.latestDate}`,
    );
  }
}
