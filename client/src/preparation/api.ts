import { requestJson, uploadFiles } from "@/lib/http";
import type { Step00UploadProgress } from "@shared/step00-upload";
import { uploadStep00File } from "./step00-upload-client";
import type { Project } from "@/types/workshop";
import type {
  GeoConnectionState,
  GeoQuestionReconfirm,
} from "@shared/geo";
import type { PatientInsightResult } from "@shared/patient-insight";
import type { EducationMaterialItem } from "@shared/reference-governance";
import type { MaterialIssueResolutionAction } from "@shared/material-compliance";
import type {
  InternalMaterial,
  PreparationAutoGenerationGate,
  PreparationExtractionResult,
  PreparationMergeSuggestion,
  PreparationMessageOptimization,
  PreparationPatientExpressionResult,
  PreparationProduct,
  PreparationProductCatalog,
  PreparationProductStatus,
  PreparationSuggestedQuestionsResult,
} from "@shared/preparation";

export { knowledgeBaseApi } from "./knowledge-base-api";

export interface PreparationGeoMeta {
  connected: boolean;
  provider: string;
  message: string;
  env: { url: string; apiKey: string };
  status?: GeoConnectionState;
  configured?: boolean;
  updatedAt?: string;
  stale?: boolean;
  cacheTtlSeconds?: number;
}

export interface PreparationMeta {
  geo: PreparationGeoMeta;
  textConfigured: boolean;
  internalMaterialCategories: string[];
  mandatoryProhibitions: string[];
  products: PreparationProductStatus;
}

export interface AnalyzePreparationResponse {
  project: Project;
  extraction: PreparationExtractionResult;
}

export interface ProductContextResponse {
  project: Project;
  message: string;
  materialsAdded: number;
  geoConnected: boolean;
  geoMessage?: string;
  questionCount?: number;
  questionReconfirm?: GeoQuestionReconfirm;
}

export interface MergeSuggestionsResponse {
  suggestions: PreparationMergeSuggestion[];
}

export interface GeoQuestionsResponse {
  connected: boolean;
  message: string;
  project: Project;
  questionCount?: number;
  updatedAt?: string;
  stale?: boolean;
  status?: GeoConnectionState;
  questionReconfirm?: GeoQuestionReconfirm;
}

export interface InternalMaterialInput {
  title: string;
  category: string;
  department?: string;
  summary?: string;
  content: string;
  licenseStatus: string;
  licenseScope?: string;
  licenseExpiresAt?: string;
  licenseNote?: string;
  productId?: string;
  productName?: string;
  diseaseArea?: string;
  productIds?: string[];
  diseaseAreas?: string[];
  documentCode?: string;
  sourceType?: string;
  usageScope?: string;
  allowedChannels?: string[];
  targetAudiences?: string[];
  effectiveDate?: string;
  expirationDate?: string;
  allowAIProcessing?: boolean;
  allowExternalModel?: boolean;
  allowPatientEducation?: boolean;
}

export interface PublicArticleInspectionResult {
  url: string;
  ok: boolean;
  status: 'verified' | 'pending';
  message: string;
  method: 'url_fetch' | 'identifier' | 'none';
  title?: string;
  publisher?: string;
  author?: string;
  publishedAt?: string;
  content?: string;
  siteName?: string;
  doi?: string;
  pmid?: string;
  citationReferences: string[];
  needsSupplement?: boolean;
  blockedReason?: string;
}

export interface AutoOrganizeResponse {
  project: Project;
  readiness: {
    ready: boolean;
    blockers: string[];
    warnings: string[];
  };
  systemQuestionsAdded: number;
  notice: string;
  needsEvidenceSupplement: boolean;
  autoGate?: PreparationAutoGenerationGate;
}

export interface TextCheckResult {
  requiresEvidence: boolean;
  flags: Array<{ category: string; label: string; excerpt: string }>;
  notice: string;
}

export interface MaterialReviewQueueItem {
  taskId: string;
  taskType: "material";
  projectId: string;
  projectTitle: string;
  displayTitle: string;
  ownerId: string | null;
  ownerName: string | null;
  issueId: string;
  materialId?: string;
  materialTitle: string;
  materialVersion: string;
  issue: Record<string, unknown>;
  materialSnapshot?: Record<string, unknown>;
  evidence: unknown[];
  status: string;
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  assigneeId: string | null;
  assigneeName: string | null;
  authorizationLocked: boolean;
}

export interface EducationMaterialsResponse {
  items: EducationMaterialItem[];
  total: number;
  facets: {
    products: string[];
    diseaseAreas: string[];
    departments: string[];
    usageScopes: string[];
    reviewStatuses: string[];
    sourceTypes: string[];
  };
}

export const preparationApi = {
  meta: (): Promise<PreparationMeta> => requestJson<PreparationMeta>("/api/preparation/meta"),

  update: (
    projectId: string,
    patch: {
      coreInfo?: unknown;
      questions?: unknown;
      demandNote?: unknown;
      fieldMeta?: unknown;
      currentStep?: number;
      coreInput?: string;
    },
  ): Promise<Project> =>
    requestJson<Project>(`/api/projects/${projectId}/preparation`, {
      method: "PATCH",
      data: patch,
    }),

  analyze: (projectId: string, text?: string): Promise<AnalyzePreparationResponse> =>
    requestJson<AnalyzePreparationResponse>(`/api/projects/${projectId}/preparation/analyze`, {
      method: "POST",
      ...(typeof text === "string" ? { data: { text } } : {}),
    }),

  updateProject: (
    projectId: string,
    patch: { style?: string; ratio?: string; duration?: number; title?: string; brief?: string },
  ): Promise<Project> =>
    requestJson<Project>(`/api/projects/${projectId}`, {
      method: "PATCH",
      data: patch,
    }),

  listProducts: (q = ""): Promise<PreparationProductCatalog> =>
    requestJson<PreparationProductCatalog>(
      `/api/preparation/products${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
    ),

  createProduct: (input: {
    name: string;
    diseaseArea: string;
    productId?: string;
    identifier?: string;
  }): Promise<PreparationProduct> =>
    requestJson<PreparationProduct>("/api/preparation/products", {
      method: "POST",
      data: input,
    }),

  productContext: (projectId: string): Promise<ProductContextResponse> =>
    requestJson<ProductContextResponse>(
      `/api/projects/${projectId}/preparation/product-context`,
      { method: "POST" },
    ),

  optimizeMessage: (
    projectId: string,
    payload: { content: string; priority?: string },
  ): Promise<PreparationMessageOptimization> =>
    requestJson<PreparationMessageOptimization>(
      `/api/projects/${projectId}/preparation/optimize-message`,
      { method: "POST", data: payload },
    ),

  mergeSuggestions: (
    projectId: string,
    points: Array<{ id: string; content: string }>,
  ): Promise<MergeSuggestionsResponse> =>
    requestJson<MergeSuggestionsResponse>(
      `/api/projects/${projectId}/preparation/merge-suggestions`,
      { method: "POST", data: { points } },
    ),

  patientExpression: (projectId: string): Promise<PreparationPatientExpressionResult> =>
    requestJson<PreparationPatientExpressionResult>(
      `/api/projects/${projectId}/preparation/patient-expression`,
      { method: "POST" },
    ),

  fetchGeoQuestions: (
    projectId: string,
    options?: { refresh?: boolean },
  ): Promise<GeoQuestionsResponse> =>
    requestJson<GeoQuestionsResponse>(`/api/projects/${projectId}/preparation/geo-questions`, {
      method: "POST",
      data: { refresh: options?.refresh === true },
    }),

  recommendQuestions: (projectId: string): Promise<PatientInsightResult> =>
    requestJson<PatientInsightResult>(
      `/api/projects/${projectId}/preparation/recommend-questions`,
      { method: "POST" },
    ),

  suggestQuestions: (projectId: string): Promise<PreparationSuggestedQuestionsResult> =>
    requestJson<PreparationSuggestedQuestionsResult>(
      `/api/projects/${projectId}/preparation/suggest-questions`,
      { method: "POST" },
    ),

  addReference: (projectId: string, payload: Record<string, unknown>): Promise<Project> =>
    requestJson<Project>(`/api/projects/${projectId}/preparation/references`, {
      method: "POST",
      data: payload,
    }),

  updateReference: (
    projectId: string,
    referenceId: string,
    patch: Record<string, unknown>,
  ): Promise<Project> =>
    requestJson<Project>(`/api/projects/${projectId}/preparation/references/${referenceId}`, {
      method: "PATCH",
      data: patch,
    }),

  removeReference: (projectId: string, referenceId: string): Promise<Project> =>
    requestJson<Project>(`/api/projects/${projectId}/preparation/references/${referenceId}`, {
      method: "DELETE",
    }),

  inspectPublicArticle: (
    projectId: string,
    payload: { url?: string; doi?: string; pmid?: string },
  ): Promise<PublicArticleInspectionResult> =>
    requestJson<PublicArticleInspectionResult>(
      `/api/projects/${projectId}/preparation/public-article/inspect`,
      { method: "POST", data: payload },
    ),

  checkReferenceText: (projectId: string, content: string): Promise<TextCheckResult> =>
    requestJson<TextCheckResult>(`/api/projects/${projectId}/preparation/text-check`, {
      method: "POST",
      data: { content },
    }),

  confirmReferenceCompliance: (
    projectId: string,
    payload: {
      confirmedSourceAuthenticity: boolean;
      confirmedUsagePermission: boolean;
      confirmedInternalScenario?: boolean;
      referenceIds: string[];
      expectedScopeSignature?: string;
    },
  ): Promise<Project> =>
    requestJson<Project>(`/api/projects/${projectId}/preparation/compliance-confirm`, {
      method: "POST",
      data: payload,
    }),

  revalidateReference: (projectId: string, referenceId: string): Promise<Project> =>
    requestJson<Project>(
      `/api/projects/${projectId}/preparation/references/${referenceId}/revalidate`,
      { method: "POST" },
    ),

  verifyReferenceSource: (projectId: string, referenceId: string): Promise<Project> =>
    requestJson<Project>(
      `/api/projects/${projectId}/preparation/references/${referenceId}/verify-source`,
      { method: "POST" },
    ),

  runPrecheck: (projectId: string): Promise<Project> =>
    requestJson<Project>(`/api/projects/${projectId}/preparation/precheck`, {
      method: "POST",
    }),

  resolveComplianceIssue: (
    projectId: string,
    issueId: string,
    action: MaterialIssueResolutionAction,
    note?: string,
  ): Promise<Project> =>
    requestJson<Project>(
      `/api/projects/${projectId}/preparation/compliance/issues/${issueId}/resolve`,
      { method: "POST", data: { action, ...(note ? { note } : {}) } },
    ),

  applyComplianceSuggestion: (projectId: string, issueId: string): Promise<Project> =>
    requestJson<Project>(
      `/api/projects/${projectId}/preparation/compliance/issues/${issueId}/apply-suggestion`,
      { method: "POST" },
    ),

  applyComplianceSuggestions: (projectId: string, issueIds: string[]): Promise<Project> =>
    requestJson<Project>(
      `/api/projects/${projectId}/preparation/compliance/apply-suggestions`,
      { method: "POST", data: { issueIds } },
    ),

  confirm: (projectId: string): Promise<Project> =>
    requestJson<Project>(`/api/projects/${projectId}/preparation/confirm`, {
      method: "POST",
    }),

  autoOrganize: (
    projectId: string,
    options?: { confirm?: boolean },
  ): Promise<AutoOrganizeResponse> =>
    requestJson<AutoOrganizeResponse>(`/api/projects/${projectId}/preparation/auto-organize`, {
      method: "POST",
      ...(options ? { data: options } : {}),
    }),

  reparseReference: (projectId: string, referenceId: string): Promise<Project> =>
    requestJson<Project>(
      `/api/projects/${projectId}/preparation/references/${referenceId}/reparse`,
      { method: "POST" },
    ),

  supplementReferenceFile: async (
    projectId: string,
    referenceId: string,
    file: File,
  ): Promise<Project> => {
    await uploadStep00File(projectId, file, {
      purpose: "supplement",
      referenceId,
    });
    return requestJson<Project>(`/api/projects/${projectId}`);
  },

  fork: (
    projectId: string,
    mode: "new-version" | "legacy-draft",
  ): Promise<{ project: Project }> =>
    requestJson<{ project: Project }>(`/api/projects/${projectId}/preparation/fork`, {
      method: "POST",
      data: { mode },
    }),

  uploadMaterials: async (
    projectId: string,
    files: File[],
    onProgress?: (progress: Step00UploadProgress) => void,
  ): Promise<{
    sources: unknown[];
    ingestion: { status?: string; message?: string; parsedCount?: number; fileCount?: number } | null;
  }> => {
    const sources: unknown[] = [];
    let ingestion: {
      status?: string;
      message?: string;
      parsedCount?: number;
      fileCount?: number;
    } | null = null;
    for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
      const file = files[fileIndex];
      const result = await uploadStep00File(projectId, file, {
        purpose: "reference",
        onProgress: (chunk) => {
          onProgress?.({
            fileName: file.name,
            fileIndex,
            fileCount: files.length,
            uploadedChunks: chunk.uploadedChunks,
            totalChunks: chunk.totalChunks,
            percent: chunk.percent,
          });
        },
      });
      if (Array.isArray(result.sources)) sources.push(...result.sources);
      if (result.ingestion) ingestion = result.ingestion;
    }
    return { sources, ingestion };
  },

  uploadAttachment: (
    projectId: string,
    file: File,
  ): Promise<{ sources: Array<{ id: string; name: string }>; ingestion: unknown }> => {
    const payload = new FormData();
    payload.append('files', file, file.name);
    return uploadFiles(
      `/api/projects/${projectId}/materials?purpose=attachment`,
      payload,
      '附件上传失败',
    );
  },

  listInternalMaterials: (): Promise<{ items: InternalMaterial[] }> =>
    requestJson<{ items: InternalMaterial[] }>("/api/internal-materials"),

  getInternalMaterial: (id: string): Promise<InternalMaterial> =>
    requestJson<InternalMaterial>(`/api/internal-materials/${id}`),

  listInternalMaterialVersions: (
    id: string,
  ): Promise<{ items: InternalMaterial['versions'] }> =>
    requestJson<{ items: InternalMaterial['versions'] }>(`/api/internal-materials/${id}/versions`),

  createInternalMaterial: (input: InternalMaterialInput): Promise<InternalMaterial> =>
    requestJson<InternalMaterial>("/api/internal-materials", {
      method: "POST",
      data: input,
    }),

  uploadInternalMaterial: (
    file: File,
    fields: Record<string, string>,
  ): Promise<InternalMaterial> => {
    const payload = new FormData();
    payload.append('file', file, file.name);
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== '') payload.append(key, value);
    }
    return uploadFiles<InternalMaterial>('/api/internal-materials/upload', payload, '内部资料上传失败');
  },

  uploadInternalMaterialVersion: (
    id: string,
    file: File,
    fields: Record<string, string>,
  ): Promise<InternalMaterial> => {
    const payload = new FormData();
    payload.append('file', file, file.name);
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== '') payload.append(key, value);
    }
    return uploadFiles<InternalMaterial>(
      `/api/internal-materials/${id}/upload-version`,
      payload,
      '内部资料新版本上传失败',
    );
  },

  updateInternalMaterial: (
    id: string,
    input: Partial<InternalMaterialInput>,
  ): Promise<InternalMaterial> =>
    requestJson<InternalMaterial>(`/api/internal-materials/${id}`, {
      method: "PATCH",
      data: input,
    }),

  requestInternalMaterialReview: (id: string): Promise<InternalMaterial> =>
    requestJson<InternalMaterial>(`/api/internal-materials/${id}/request-review`, {
      method: "POST",
    }),

  reviewInternalMaterial: (
    id: string,
    decision: 'approve' | 'reject',
    note = '',
  ): Promise<InternalMaterial> =>
    requestJson<InternalMaterial>(`/api/internal-materials/${id}/review`, {
      method: "POST",
      data: { decision, note },
    }),

  disableInternalMaterial: (id: string): Promise<InternalMaterial> =>
    requestJson<InternalMaterial>(`/api/internal-materials/${id}/disable`, {
      method: "POST",
    }),

  archiveInternalMaterial: (id: string): Promise<InternalMaterial> =>
    requestJson<InternalMaterial>(`/api/internal-materials/${id}/archive`, {
      method: "POST",
    }),

  removeInternalMaterial: (id: string): Promise<{ deleted: true; id: string }> =>
    requestJson<{ deleted: true; id: string }>(`/api/internal-materials/${id}`, {
      method: "DELETE",
    }),

  educationMaterials: (query: Record<string, string> = {}): Promise<EducationMaterialsResponse> => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value && value !== 'all') params.set(key, value);
    });
    const qs = params.toString();
    return requestJson<EducationMaterialsResponse>(
      `/api/library/education-materials${qs ? `?${qs}` : ''}`,
    );
  },
};
