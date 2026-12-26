import { requestJson } from "@/lib/http";
import { blobToBase64 } from "@/lib/base64";
import type {
  KnowledgeBaseCompleteResponse,
  KnowledgeBaseListResponse,
  KnowledgeBaseUploadSessionView,
  ProductKnowledgeBase,
} from "@shared/knowledge-base";
import type { Project } from "@/types/workshop";

export interface CreateKnowledgeBaseUploadInput {
  productId: string;
  productName: string;
  diseaseArea?: string;
  fileName: string;
  fileSize: number;
  transport: "json";
}

export const createKnowledgeBaseUpload = (
  payload: CreateKnowledgeBaseUploadInput,
): Promise<KnowledgeBaseUploadSessionView> =>
  requestJson<KnowledgeBaseUploadSessionView>("/api/preparation/knowledge-bases/uploads", {
    method: "POST",
    data: payload,
  }, "产品知识库上传初始化失败，请稍后重试");

export const uploadKnowledgeBaseChunk = async (
  uploadId: string,
  index: number,
  chunk: Blob,
): Promise<KnowledgeBaseUploadSessionView> => {
  const data = await blobToBase64(chunk);
  return requestJson<KnowledgeBaseUploadSessionView>(
    `/api/preparation/knowledge-bases/uploads/${uploadId}/chunks/${index}/base64`,
    { method: "POST", data: { data } },
    "产品知识库分块上传失败，请稍后重试",
  );
};

export const completeKnowledgeBaseUpload = (
  uploadId: string,
): Promise<KnowledgeBaseCompleteResponse> =>
  requestJson<KnowledgeBaseCompleteResponse>(
    `/api/preparation/knowledge-bases/uploads/${uploadId}/complete`,
    { method: "POST", data: {} },
    "产品知识库上传校验失败，请稍后重试",
  );

export const listKnowledgeBases = (): Promise<KnowledgeBaseListResponse> =>
  requestJson<KnowledgeBaseListResponse>(
    "/api/preparation/knowledge-bases",
    {},
    "产品知识库列表暂时无法加载",
  );

export const getKnowledgeBase = (kbId: string): Promise<ProductKnowledgeBase> =>
  requestJson<ProductKnowledgeBase>(
    `/api/preparation/knowledge-bases/${kbId}`,
    {},
    "产品知识库详情暂时无法加载",
  );

export const retryKnowledgeBase = (kbId: string): Promise<ProductKnowledgeBase> =>
  requestJson<ProductKnowledgeBase>(
    `/api/preparation/knowledge-bases/${kbId}/retry`,
    { method: "POST", data: {} },
    "重新解析产品知识库失败，请稍后重试",
  );

export const attachKnowledgeBase = (projectId: string, kbId: string): Promise<Project> =>
  requestJson<Project>(
    `/api/projects/${projectId}/preparation/knowledge-bases/${kbId}/attach`,
    { method: "POST", data: {} },
    "知识库接入失败，请稍后重试",
  );

export const knowledgeBaseApi = {
  createUpload: createKnowledgeBaseUpload,
  uploadChunk: uploadKnowledgeBaseChunk,
  complete: completeKnowledgeBaseUpload,
  list: listKnowledgeBases,
  get: getKnowledgeBase,
  retry: retryKnowledgeBase,
  attach: attachKnowledgeBase,
};
