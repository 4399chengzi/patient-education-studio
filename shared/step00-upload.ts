/**
 * STEP 00 资料准备 JSON 分片上传契约：用 base64 小分片替代 multipart，
 * 避开部分预览环境网关不支持/截断 multipart 请求体的问题。
 */

/** 每片原始字节数（base64 后约 683KB，低于平台默认 1MB JSON 请求体上限）。 */
export const STEP00_UPLOAD_CHUNK_BYTES = 512 * 1024;
/** 参考资料单文件上限与现有后台上传一致。 */
export const STEP00_REFERENCE_MAX_BYTES = 120 * 1024 * 1024;
/** 补充原文单文件上限与现有后台上传一致。 */
export const STEP00_SUPPLEMENT_MAX_BYTES = 20 * 1024 * 1024;

export type Step00UploadPurpose = 'reference' | 'supplement';

export interface Step00UploadSessionView {
  uploadId: string;
  fileName: string;
  fileSize: number;
  chunkSize: number;
  totalChunks: number;
  uploadedChunks: number[];
  purpose: Step00UploadPurpose;
  referenceId?: string;
  createdAt: string;
  updatedAt: string;
  resumed?: boolean;
}

export interface CreateStep00UploadInput {
  fileName: string;
  fileSize: number;
  mimeType?: string;
  purpose: Step00UploadPurpose;
  referenceId?: string;
}

export interface Step00UploadChunkPayload {
  data: string;
}

export interface Step00UploadProgress {
  fileName: string;
  fileIndex: number;
  fileCount: number;
  uploadedChunks: number;
  totalChunks: number;
  percent: number;
}

export function step00UploadPercent(session: Pick<Step00UploadSessionView, 'totalChunks' | 'uploadedChunks'>): number {
  if (!session.totalChunks) return 0;
  return Math.min(100, Math.round((session.uploadedChunks.length / session.totalChunks) * 100));
}

export function step00UploadMaxBytes(purpose: Step00UploadPurpose): number {
  return purpose === 'supplement' ? STEP00_SUPPLEMENT_MAX_BYTES : STEP00_REFERENCE_MAX_BYTES;
}

export function step00UploadFileLimitLabel(purpose: Step00UploadPurpose): string {
  const mb = Math.round(step00UploadMaxBytes(purpose) / (1024 * 1024));
  return `${mb}MB`;
}
