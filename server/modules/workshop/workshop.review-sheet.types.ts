import type {
  ReviewSheetExportOptions,
  ReviewSheetSummaryItem,
} from '../../../shared/review-sheet';

export interface ReviewSheetBullet {
  label?: string;
  text: string;
}

export interface ReviewSheetStrategySection {
  name: string;
  tagline: string;
  bullets: ReviewSheetBullet[];
}

export interface ReviewSheetScene {
  index: number;
  title: string;
  duration: string;
  setting: string;
  characters: string[];
  dialogue: string[];
  narration: string;
  visualHint: string;
  factRefs: string[];
}

export interface ReviewSheetScriptSection {
  title: string;
  logline: string;
  synopsis: string;
  style: string;
  takeaway: string;
  scenes: ReviewSheetScene[];
}

export interface ReviewSheetEngineeringNote {
  label: string;
  value: string;
}

export interface ReviewSheetStoryboardRow {
  index: number;
  title: string;
  duration: string;
  visual: string;
  engineering: ReviewSheetEngineeringNote[];
  narration: string;
  evidence: string;
}

export interface ReviewSheetStoryboardSection {
  title: string;
  visualStyle: string;
  rows: ReviewSheetStoryboardRow[];
  productionNotes: ReviewSheetEngineeringNote[];
}

export interface ReviewSheetEvidenceSection {
  sources: string[];
  strategySummary: string;
  strategyEvidence: Array<{ claim: string; source: string; quote: string }>;
  sceneRefs: Array<{ location: string; refs: string[] }>;
  shotRefs: Array<{ location: string; evidence: string }>;
  boundaries: string[];
  verification: Array<{ item: string; confirmed: boolean }>;
  gaps: string[];
}

export interface ReviewSheetPreparationSection {
  historical: boolean;
  preparationVersion: string;
  strategyVersion: string;
  coreMessages: Array<{
    code: string;
    content: string;
    priority: string;
    coverage: string;
    expression?: string;
    reason?: string;
    evidenceIds: string[];
  }>;
  targetPatients: string;
  channels: string[];
  patientQuestions: Array<{
    text: string;
    source: string;
    geoQuestionId?: string;
    category?: string;
    patientIntent?: string;
    knowledgeGap?: string;
  }>;
  references: Array<{
    title: string;
    sourceType: string;
    kind: string;
    materialVersion: string;
    usageScope?: string;
    sourceVerification?: string;
    usagePermission?: string;
    restricted: boolean;
    note?: string;
  }>;
  evidence: Array<{
    evidenceId: string;
    claim: string;
    sourceTitle: string;
    sourceType: string;
    location: string;
    materialVersion: string;
    status: string;
    sourceVerification?: string;
    usagePermission?: string;
    restricted: boolean;
    quote?: string;
    relatedMessages: string[];
  }>;
  mapping: Array<{
    messageCode: string;
    content: string;
    expression: string;
    evidenceIds: string[];
  }>;
  precheck: {
    status: string;
    assessmentId: string;
    ruleVersion: string;
    engine: string;
    summary: string;
    issues: Array<{
      severity: string;
      category: string;
      reason: string;
      resolution: string;
      manualReview: string;
    }>;
  };
  manualReviews: Array<{
    materialTitle: string;
    materialVersion: string;
    decision: string;
    scope: string;
    note: string;
    reviewer: string;
    reviewedAt: string;
  }>;
  materialVersions: string[];
  restrictedNotice: string;
}

export interface ReviewSheetThumbnail {
  index: number;
  title: string;
  image: Buffer | null;
  imageType?: 'png' | 'jpeg';
  width: number;
  height: number;
  note: string;
}

export interface ReviewSheetDocumentModel {
  format: ReviewSheetExportOptions['format'];
  options: ReviewSheetExportOptions;
  exportedAt: string;
  fileName: string;
  title: string;
  summary: ReviewSheetSummaryItem[];
  toc: string[];
  leanNotice: string;
  preparation: ReviewSheetPreparationSection | null;
  strategy: ReviewSheetStrategySection | null;
  script: ReviewSheetScriptSection | null;
  storyboard: ReviewSheetStoryboardSection | null;
  evidence: ReviewSheetEvidenceSection | null;
  thumbnails: ReviewSheetThumbnail[] | null;
}
