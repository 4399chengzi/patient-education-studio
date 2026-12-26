import { Inject, Injectable, Logger } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { AuthNPaasService } from '@lark-apaas/nestjs-authnpaas';
import { eq } from 'drizzle-orm';
import { callLarkJson } from '@server/common/lark-openapi';
import { projectTable } from '@server/database/schema';
import type { Artifact, EditItem, EditPlan } from './workshop.types';

const KIND_LABELS: Record<string, string> = {
  strategy: '患教策略',
  script: '科普剧本',
  storyboard: '分镜',
  content: '内容生成',
  chat: '内容生成',
  images: '分镜配图',
  videos: '有声视频',
  compose: '成片合成',
  all: '全流程',
  image: '图片',
  video: '视频',
};

const MAX_ERROR_LENGTH = 200;

export interface TaskNotice {
  userId: string;
  projectId: string;
  taskId: string;
  kind: string;
  ok: boolean;
  error?: string;
}

/** 任务终态通知：发给任务归属人，失败只记日志，不影响任务本身。 */
@Injectable()
export class WorkshopNotifyService {
  private readonly logger = new Logger(WorkshopNotifyService.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly authn: AuthNPaasService,
  ) {}

  async taskFinished(notice: TaskNotice): Promise<void> {
    try {
      const label = KIND_LABELS[notice.kind] ?? '任务';
      const project = await this.projectBrief(notice.projectId);
      const text = notice.ok
        ? this.successText(notice.kind, project, label)
        : `【患教工坊】《${project.title}》的${label}没有完成：${this.shortError(notice.error)}`;
      const stage = notice.ok ? 'ok' : 'fail';
      const sent = await this.sendText(
        notice.userId,
        text,
        `wstask-${notice.taskId}-${stage}`,
      );
      if (sent) {
        this.logger.log(
          `已发送${label}${notice.ok ? '完成' : '失败'}飞书提醒：task=${notice.taskId} user=${notice.userId}`,
        );
      }
    } catch (error) {
      this.logger.warn(`发送任务通知失败：${this.describe(error)}`);
    }
  }

  /** 成片合成成功单独成文：带版本、时长与下一步，便于收到后直接行动。 */
  private successText(
    kind: string,
    project: { title: string; artifact: Artifact | null },
    label: string,
  ): string {
    if (kind !== 'compose' || !project.artifact) {
      return `【患教工坊】《${project.title}》的${label}已完成，可以回到应用查看结果。`;
    }
    const duration = this.formatDuration(project.artifact.editPlan);
    const span = duration ? `（时长 ${duration}）` : '';
    return `【患教工坊】《${project.title}》v${project.artifact.version} 成片已生成${span}，回到应用即可预览，确认后提交医学审核。`;
  }

  private formatDuration(plan: EditPlan | null): string {
    const items: EditItem[] = Array.isArray(plan?.items) ? plan.items : [];
    if (!items.length) return '';
    const seconds = items.reduce((sum: number, item: EditItem) => {
      const span = Number(item.trimEnd) - Number(item.trimStart);
      const speed = Number(item.speed) || 1;
      return sum + Math.max(0, span) / speed;
    }, 0);
    const total = Math.round(seconds);
    if (total <= 0) return '';
    if (total < 60) return `${total} 秒`;
    const rest = total % 60;
    return rest ? `${Math.floor(total / 60)} 分 ${rest} 秒` : `${Math.floor(total / 60)} 分`;
  }

  /** 返回是否发送成功；调用方需要反馈结果时使用。 */
  async sendText(userId: string, text: string, uuid?: string): Promise<boolean> {
    const feishuClientId = process.env.LARK_APP_ID;
    if (!feishuClientId) {
      this.logger.warn('未配置飞书应用绑定，跳过任务通知');
      return false;
    }
    const openIds = await this.authn.getBatchOpenIds([userId], {
      feishuClientId,
    });
    const openId = openIds.length ? openIds[0] : null;
    if (!openId) {
      this.logger.warn(`归属人 ${userId} 未转换为飞书 open_id，跳过任务通知`);
      return false;
    }
    const result = await callLarkJson(
      { operation: 'im.message.create' },
      (client) =>
        client.im.message.create({
          params: { receive_id_type: 'open_id' },
          data: {
            receive_id: openId,
            msg_type: 'text',
            content: JSON.stringify({ text }),
            ...(uuid ? { uuid: uuid.slice(0, 50) } : {}),
          },
        }),
    );
    if (!result.data?.message_id) {
      this.logger.warn('飞书通知响应缺少 message_id');
      return false;
    }
    return true;
  }

  private async projectBrief(
    projectId: string,
  ): Promise<{ title: string; artifact: Artifact | null }> {
    const rows = await this.db
      .select({ title: projectTable.title, body: projectTable.body })
      .from(projectTable)
      .where(eq(projectTable.id, projectId))
      .limit(1);
    const row = rows.length ? rows[0] : null;
    const raw = (row?.title || '未命名项目').trim();
    const title = raw.length > 40 ? `${raw.slice(0, 40)}…` : raw;
    const body = row?.body;
    const artifact: Artifact | null =
      body && typeof body === 'object' && 'artifact' in body
        ? ((body as { artifact?: Artifact | null }).artifact ?? null)
        : null;
    return { title, artifact };
  }

  private shortError(error: string | undefined): string {
    const text = (error || '未返回原因').replace(/\s+/g, ' ').trim();
    return text.length > MAX_ERROR_LENGTH
      ? `${text.slice(0, MAX_ERROR_LENGTH)}…`
      : text;
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
