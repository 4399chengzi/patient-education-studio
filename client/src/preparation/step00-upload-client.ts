import { requestJson } from "@/lib/http";
import { blobToBase64 } from "@/lib/base64";
import {
  STEP00_UPLOAD_CHUNK_BYTES,
  type CreateStep00UploadInput,
  type Step00UploadPurpose,
  type Step00UploadSessionView,
} from "@shared/step00-upload";

export interface Step00UploadResult {
  purpose: Step00UploadPurpose;
  sources?: unknown[];
  ingestion?: unknown;
}

export interface Step00ChunkProgress {
  uploadedChunks: number;
  totalChunks: number;
  uploadedBytes: number;
  percent: number;
}

const CHUNK_CONCURRENCY = 3;
const CHUNK_RETRY_DELAY_MS = 600;

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });

const rawMessage = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
};

const withStagePrefix = (message: string, stage: "upload" | "parse"): string => {
  if (/^(?:上传失败|解析失败|校验失败)/u.test(message)) return message;
  return stage === "parse" ? `解析失败：${message}` : `上传失败：${message}`;
};

const looksLikeParseError = (message: string): boolean =>
  /解析|未能从文件|内容格式|无法读取/iu.test(message);

const uploadChunkOnce = async (
  projectId: string,
  uploadId: string,
  index: number,
  blob: Blob,
): Promise<void> => {
  const data = await blobToBase64(blob);
  await requestJson<Step00UploadSessionView>(
    `/api/projects/${projectId}/preparation/uploads/${uploadId}/chunks/${index}`,
    { method: "POST", data: { data } },
    "分块上传失败，请重试",
  );
};

const uploadChunkWithRetry = async (
  projectId: string,
  uploadId: string,
  index: number,
  blob: Blob,
): Promise<void> => {
  try {
    await uploadChunkOnce(projectId, uploadId, index, blob);
  } catch {
    await wait(CHUNK_RETRY_DELAY_MS);
    await uploadChunkOnce(projectId, uploadId, index, blob);
  }
};

/** STEP 00 资料准备的 JSON 分片上传（参考文件 / 补充原文），支持续传与并发控制。 */
export async function uploadStep00File(
  projectId: string,
  file: File,
  options: {
    purpose: Step00UploadPurpose;
    referenceId?: string;
    onProgress?: (progress: Step00ChunkProgress) => void;
  },
): Promise<Step00UploadResult> {
  let session: Step00UploadSessionView;
  try {
    const payload: CreateStep00UploadInput = {
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || undefined,
      purpose: options.purpose,
      ...(options.referenceId ? { referenceId: options.referenceId } : {}),
    };
    session = await requestJson<Step00UploadSessionView>(
      `/api/projects/${projectId}/preparation/uploads`,
      { method: "POST", data: payload },
      "上传初始化失败，请稍后重试",
    );
  } catch (error: unknown) {
    throw new Error(withStagePrefix(rawMessage(error, "上传初始化失败，请稍后重试"), "upload"));
  }
  const chunkSize = session.chunkSize > 0 ? session.chunkSize : STEP00_UPLOAD_CHUNK_BYTES;
  const totalChunks =
    session.totalChunks > 0
      ? session.totalChunks
      : Math.max(1, Math.ceil(file.size / chunkSize));
  const uploaded = new Set<number>(session.uploadedChunks || []);
  const bytesOf = (index: number): number =>
    Math.max(0, Math.min(chunkSize, file.size - index * chunkSize));
  let uploadedBytes = 0;
  uploaded.forEach((index: number) => {
    uploadedBytes += bytesOf(index);
  });
  const emitProgress = (): void => {
    options.onProgress?.({
      uploadedChunks: uploaded.size,
      totalChunks,
      uploadedBytes,
      percent: file.size > 0 ? Math.min(100, Math.round((uploadedBytes / file.size) * 100)) : 0,
    });
  };
  emitProgress();
  const queue: number[] = [];
  for (let index = 0; index < totalChunks; index += 1) {
    if (!uploaded.has(index)) queue.push(index);
  }
  let cursor = 0;
  let failedMessage = "";
  const worker = async (): Promise<void> => {
    while (!failedMessage) {
      const position = cursor;
      cursor += 1;
      if (position >= queue.length) return;
      const index = queue[position];
      const blob = file.slice(index * chunkSize, (index + 1) * chunkSize);
      try {
        await uploadChunkWithRetry(projectId, session.uploadId, index, blob);
      } catch (error: unknown) {
        if (!failedMessage) failedMessage = rawMessage(error, "上传中断，请检查网络后重试");
        return;
      }
      if (uploaded.has(index)) continue;
      uploaded.add(index);
      uploadedBytes += blob.size;
      emitProgress();
    }
  };
  const workerCount = Math.min(CHUNK_CONCURRENCY, Math.max(1, queue.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (failedMessage) {
    throw new Error(withStagePrefix(failedMessage, "upload"));
  }
  try {
    return await requestJson<Step00UploadResult>(
      `/api/projects/${projectId}/preparation/uploads/${session.uploadId}/complete`,
      { method: "POST", data: {} },
      "上传完成校验失败，请稍后重试",
    );
  } catch (error: unknown) {
    const message = rawMessage(error, "上传完成校验失败，请稍后重试");
    throw new Error(withStagePrefix(message, looksLikeParseError(message) ? "parse" : "upload"));
  }
}
