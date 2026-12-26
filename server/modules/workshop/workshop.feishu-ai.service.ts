import { Inject, Injectable, Logger } from '@nestjs/common';
import { CapabilityService } from '@lark-apaas/fullstack-nestjs-core';
import type { FeishuDoubaoPatientInsightInput } from '../../../shared/plugin-types';
import type { ChatTurn } from './workshop.providers.service';

const JSON_ACTION_KEY = 'textToJson';

export const FEISHU_DOUBAO_JSON_INSTANCES = {
  patientInsight: 'feishu_doubao_patient_insight',
  prefill: 'feishu_doubao_prefill',
  suggestQuestions: 'feishu_doubao_suggest_questions',
  materialCompliance: 'feishu_doubao_material_compliance',
  precheckSemantic: 'feishu_doubao_precheck_semantic',
} as const;

export type FeishuDoubaoJsonTask = keyof typeof FEISHU_DOUBAO_JSON_INSTANCES;

interface FeishuAiCallOptions {
  timeoutMs?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function promptFromTurns(turns: ChatTurn[]): string {
  return turns
    .map((turn: ChatTurn) => {
      const label = turn.role === 'system' ? '系统指令' : turn.role === 'user' ? '用户输入' : '助手';
      return `【${label}】\n${turn.content}`;
    })
    .join('\n\n');
}

function timeoutError(ms: number): Error {
  return new Error(`飞书内置豆包模型调用超时（${ms}ms）`);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(timeoutError(timeoutMs)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

@Injectable()
export class WorkshopFeishuAiService {
  private readonly logger = new Logger(WorkshopFeishuAiService.name);

  constructor(
    @Inject(CapabilityService) private readonly capabilityService: CapabilityService,
  ) {}

  isAvailable(): boolean {
    return Object.values(FEISHU_DOUBAO_JSON_INSTANCES).some((instanceId: string) => {
      try {
        this.capabilityService.load(instanceId);
        return true;
      } catch {
        return false;
      }
    });
  }

  async json(
    task: FeishuDoubaoJsonTask,
    turns: ChatTurn[],
    options: FeishuAiCallOptions = {},
  ): Promise<Record<string, unknown>> {
    const instanceId = FEISHU_DOUBAO_JSON_INSTANCES[task];
    const input: FeishuDoubaoPatientInsightInput = { text: promptFromTurns(turns) };
    const timeoutMs = options.timeoutMs ?? 60000;
    let output: unknown;
    try {
      output = await withTimeout(
        this.capabilityService.load(instanceId).call(JSON_ACTION_KEY, input),
        timeoutMs,
      );
    } catch (error) {
      this.logFailure({
        pluginInstanceId: instanceId,
        actionKey: JSON_ACTION_KEY,
        outputMode: 'unary',
        inputKeys: Object.keys(input),
        resultType: 'undefined',
        resultKeys: [],
        error,
      });
      throw error;
    }
    if (!isRecord(output)) {
      const error = new Error('飞书内置豆包模型返回格式无效');
      this.logFailure({
        pluginInstanceId: instanceId,
        actionKey: JSON_ACTION_KEY,
        outputMode: 'unary',
        inputKeys: Object.keys(input),
        resultType: typeof output,
        resultKeys: [],
        error,
      });
      throw error;
    }
    return output;
  }

  private logFailure(details: {
    pluginInstanceId: string;
    actionKey: string;
    outputMode: 'unary' | 'stream';
    inputKeys: string[];
    resultType: string;
    resultKeys: string[];
    firstChunkKeys?: string[];
    error: unknown;
  }): void {
    const message = details.error instanceof Error ? details.error.message : String(details.error);
    this.logger.warn(
      `飞书内置豆包模型调用失败 ${JSON.stringify({
        pluginInstanceId: details.pluginInstanceId,
        actionKey: details.actionKey,
        outputMode: details.outputMode,
        inputKeys: details.inputKeys,
        resultType: details.resultType,
        resultKeys: details.resultKeys,
        ...(details.firstChunkKeys ? { firstChunkKeys: details.firstChunkKeys } : {}),
        error: message.slice(0, 300),
      })}`,
    );
  }
}
