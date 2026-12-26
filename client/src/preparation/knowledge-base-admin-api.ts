import { requestJson } from "@/lib/http";
import { blobToBase64 } from "@/lib/base64";
import type {
  KnowledgeBaseCompleteResponse,
  KnowledgeBaseListResponse,
  KnowledgeBaseUploadSessionView,
} from "@shared/knowledge-base";

export interface CreateKbJsonImportInput {
  fileName: string;
  fileSize: number;
  productId?: string;
  productName?: string;
}

export interface DeleteKnowledgeBaseResponse {
  deleted: boolean;
  id: string;
}

export const createKbJsonImport = (
  payload: CreateKbJsonImportInput,
): Promise<KnowledgeBaseUploadSessionView> =>
  requestJson<KnowledgeBaseUploadSessionView>(
    "/api/admin/knowledge-bases/imports",
    { method: "POST", data: payload },
    "产品知识库导入初始化失败，请稍后重试",
  );

export const uploadKbJsonImportChunk = async (
  uploadId: string,
  index: number,
  chunk: Blob,
): Promise<KnowledgeBaseUploadSessionView> => {
  const data = await blobToBase64(chunk);
  return requestJson<KnowledgeBaseUploadSessionView>(
    `/api/admin/knowledge-bases/imports/${uploadId}/chunks/${index}`,
    { method: "POST", data: { data } },
    "产品知识库分块上传失败，请稍后重试",
  );
};

export const completeKbJsonImport = (
  uploadId: string,
): Promise<KnowledgeBaseCompleteResponse> =>
  requestJson<KnowledgeBaseCompleteResponse>(
    `/api/admin/knowledge-bases/imports/${uploadId}/complete`,
    { method: "POST", data: {} },
    "产品知识库导入校验失败，请稍后重试",
  );

export const listSystemKnowledgeBases = (): Promise<KnowledgeBaseListResponse> =>
  requestJson<KnowledgeBaseListResponse>(
    "/api/admin/knowledge-bases",
    {},
    "系统产品知识库列表暂时无法加载",
  );

export const deleteSystemKnowledgeBase = (
  kbId: string,
): Promise<DeleteKnowledgeBaseResponse> =>
  requestJson<DeleteKnowledgeBaseResponse>(
    `/api/admin/knowledge-bases/${kbId}`,
    { method: "DELETE" },
    "删除系统产品知识库失败，请稍后重试",
  );

export const knowledgeBaseAdminApi = {
  createImport: createKbJsonImport,
  uploadChunk: uploadKbJsonImportChunk,
  complete: completeKbJsonImport,
  list: listSystemKnowledgeBases,
  remove: deleteSystemKnowledgeBase,
};
