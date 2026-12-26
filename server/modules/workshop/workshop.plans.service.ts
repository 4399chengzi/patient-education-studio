import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { WorkshopStore, invalidate, recordEvent } from './workshop.store';
import { isReviewBound } from '../../../shared/approved-version';
import type {
  ScriptScene,
  StrategyOption,
  StoryboardPlan,
  StoryboardShot,
  WorkshopProjectBody,
} from './workshop.types';

type PlanKind = 'strategy' | 'script' | 'storyboard';

const LABEL: Record<PlanKind, string> = {
  strategy: '患教策略',
  script: '科普剧本',
  storyboard: '分镜脚本',
};

const nowIso = (): string => new Date().toISOString();

const text = (value: unknown, limit: number): string => String(value ?? '').slice(0, limit);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const isPlanKind = (value: string): value is PlanKind =>
  value === 'strategy' || value === 'script' || value === 'storyboard';

const objectLine = (item: unknown): string => {
  if (typeof item === 'string') return item;
  const row = asRecord(item);
  if (!row) return '';
  const who = row.speaker ?? row.role ?? row.name ?? row.character ?? '';
  const says = row.line ?? row.text ?? row.content ?? row.dialogue ?? row.claim ?? '';
  return [who, says]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join('：');
};

const normalizeDialogue = (value: unknown, limit = 4000): string => {
  const joined = Array.isArray(value)
    ? value.map((item: unknown) => objectLine(item)).filter(Boolean).join('\n')
    : asRecord(value)
      ? objectLine(value)
      : String(value ?? '');
  return joined.trim().slice(0, limit);
};

const textList = (value: unknown, limit: number, fallback: string[]): string[] =>
  Array.isArray(value)
    ? value
        .map((item: unknown) => text(item, limit))
        .filter((item: string) => Boolean(item))
    : fallback;

@Injectable()
export class WorkshopPlansService {
  private readonly logger = new Logger(WorkshopPlansService.name);

  constructor(private readonly store: WorkshopStore) {}

  async savePlan(
    userId: string,
    projectId: string,
    kind: string,
    data: unknown,
  ): Promise<WorkshopProjectBody> {
    if (!isPlanKind(kind)) throw new BadRequestException('不支持的内容类型');
    const payload = asRecord(data);
    if (!payload) throw new BadRequestException('提交内容无效');

    const access = await this.store.access(projectId);
    const { body } = await this.store.update(userId, projectId, (current) => {
      const before = JSON.stringify([
        current.strategyPlan,
        current.scriptPlan,
        current.storyboardPlan,
      ]);
      if (kind === 'strategy') {
        this.applyStrategy(current, payload);
      } else if (kind === 'script') {
        this.applyScript(current, payload);
      } else {
        this.applyStoryboard(current, payload);
      }
      const changed =
        before !==
        JSON.stringify([
          current.strategyPlan,
          current.scriptPlan,
          current.storyboardPlan,
        ]);
      if (changed && isReviewBound(current, access?.submittedVersion ?? null)) {
        // 已获批/已送审版本：改内容必须进入新版本，旧成片与审核记录归档保留。
        const keptVersion = current.artifact?.version ?? current.contentVersion ?? 1;
        invalidate(current);
        recordEvent(
          current,
          `${LABEL[kind]}修改已生效，成片 v${keptVersion} 已归档保留，新版本 v${current.contentVersion} 需重新提交医学审核`,
          'warning',
        );
      } else {
        recordEvent(current, `${LABEL[kind]}已人工修改`);
      }
      this.logger.log(`项目 ${projectId} 人工修改 ${LABEL[kind]}`);
      return null;
    });
    return body;
  }

  private applyStrategy(body: WorkshopProjectBody, data: Record<string, unknown>): void {
    const plan = body.strategyPlan;
    if (!plan) throw new BadRequestException('还没有生成患教策略');
    const rows: Record<string, unknown>[] = Array.isArray(data.options)
      ? data.options.map((row: unknown) => asRecord(row) ?? {})
      : [];
    const options: StrategyOption[] = rows.length
      ? plan.options.map((option: StrategyOption, index: number) => {
          const next = rows.find((row) => row.id === option.id) ?? rows[index];
          if (!next) return option;
          return {
            ...option,
            name: text(next.name ?? option.name, 120),
            tagline: text(next.tagline ?? option.tagline, 200),
            objective: text(next.objective ?? option.objective, 2000),
            coreMessage: text(next.coreMessage ?? option.coreMessage, 2000),
            insight: text(next.insight ?? option.insight, 2000),
            bestFor: text(next.bestFor ?? option.bestFor, 2000),
            facts: textList(next.facts, 800, option.facts),
            boundaries: textList(next.boundaries, 800, option.boundaries),
          };
        })
      : plan.options;
    body.strategyPlan = {
      ...plan,
      options,
      sourceSummary: text(data.sourceSummary ?? plan.sourceSummary, 4000),
      editedAt: nowIso(),
    };
  }

  private applyScript(body: WorkshopProjectBody, data: Record<string, unknown>): void {
    const plan = body.scriptPlan;
    if (!plan) throw new BadRequestException('还没有生成科普剧本');
    const rows: Record<string, unknown>[] = Array.isArray(data.scenes)
      ? data.scenes.map((row: unknown) => asRecord(row) ?? {})
      : [];
    const scenes: ScriptScene[] = rows.length
      ? plan.scenes.map((scene: ScriptScene, index: number) => {
          const next = rows[index];
          if (!next) return scene;
          const dialogue = Array.isArray(next.dialogue)
            ? next.dialogue.map((line: unknown) => {
                const row = asRecord(line) ?? {};
                return {
                  speaker: text(row.speaker ?? '', 80),
                  line: text(row.line ?? '', 1000),
                  emotion: text(row.emotion ?? '', 200),
                };
              })
            : scene.dialogue;
          return {
            ...scene,
            title: text(next.title ?? scene.title, 200),
            setting: text(next.setting ?? scene.setting, 2000),
            action: text(next.action ?? scene.action, 4000),
            narration: text(next.narration ?? scene.narration, 2000),
            dialogue,
          };
        })
      : plan.scenes;
    const verificationItems = Array.isArray(plan.verificationItems) ? plan.verificationItems : [];
    const existingConfirmed = Array.isArray(plan.verificationConfirmed)
      ? plan.verificationConfirmed
      : [];
    const verificationConfirmed = Array.isArray(data.verificationConfirmed)
      ? verificationItems.map((_: string, index: number) => (data.verificationConfirmed as unknown[])[index] === true)
      : existingConfirmed.length
        ? verificationItems.map((_: string, index: number) => existingConfirmed[index] === true)
        : undefined;
    body.scriptPlan = {
      ...plan,
      title: text(data.title ?? plan.title, 200),
      logline: text(data.logline ?? plan.logline, 2000),
      synopsis: text(data.synopsis ?? plan.synopsis, 6000),
      scenes,
      ...(verificationConfirmed ? { verificationConfirmed } : {}),
      editedAt: nowIso(),
    };
  }

  private applyStoryboard(body: WorkshopProjectBody, data: Record<string, unknown>): void {
    const plan = body.storyboardPlan;
    if (!plan) throw new BadRequestException('还没有生成分镜脚本');
    const rows: Record<string, unknown>[] = Array.isArray(data.shots)
      ? data.shots.map((row: unknown) => asRecord(row) ?? {})
      : [];
    const shots: StoryboardShot[] = rows.length
      ? plan.shots.map((shot: StoryboardShot, index: number) => {
          const next = rows[index];
          if (!next) return shot;
          return {
            ...shot,
            title: text(next.title ?? shot.title, 200),
            visual: text(next.visual ?? shot.visual, 8000),
            imagePrompt: text(next.imagePrompt ?? shot.imagePrompt, 12000),
            videoPrompt: text(next.videoPrompt ?? shot.videoPrompt, 12000),
            dialogue: normalizeDialogue(next.dialogue ?? shot.dialogue),
            evidence: normalizeDialogue(next.evidence ?? shot.evidence, 6000),
          };
        })
      : plan.shots;
    const nextPlan: StoryboardPlan & { editedAt: string } = {
      ...plan,
      shots,
      editedAt: nowIso(),
    };
    body.storyboardPlan = nextPlan;
    // 已生成的分镜片段同步文案，避免面板与素材对不上。
    if (body.clips.length) {
      body.clips = body.clips.map((clip, index) => {
        const shot = shots[index];
        if (!shot) return clip;
        return {
          ...clip,
          title: shot.title || clip.title,
          dialogue: shot.dialogue || clip.dialogue,
          visual: shot.visual || clip.visual,
        };
      });
    }
  }
}
