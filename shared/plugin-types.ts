// ---- plugin:patient_education_video_subtitle_speech_to_text_1 ----
// ============================================================
// 插件 patient_education_video_subtitle_speech_to_text_1 (患教短视频分镜语音转文字) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type PatientEducationVideoSubtitleSpeechToTextOneInput = {
  /** 分镜片段音频文件（mp3/wav 格式） */
  audio_file: string[];
};

/**
 * const input: PatientEducationVideoSubtitleSpeechToTextOneInput = { audio_file };
 * capabilityClient.load('patient_education_video_subtitle_speech_to_text_1').call<PatientEducationVideoSubtitleSpeechToTextOneOutput>('speechToText', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { text } = result;
 * 返回值形如：
 *   {"text":"示例文本"}
 */
export type PatientEducationVideoSubtitleSpeechToTextOneOutput = {
  text: string;
};
// ---- end:patient_education_video_subtitle_speech_to_text_1 ----

// ---- plugin:main_chat_multimodal_image_analysis_1 ----
// ============================================================
// 插件 main_chat_multimodal_image_analysis_1 (主聊天多模态图片分析) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type MainChatMultimodalImageAnalysisOneInput = {
  /** 用户上传的待分析图片（支持单图与多图） */
  images: string[];
  /** 运行时动态传入的提示词，包含用户本轮问题与上传资料的正文内容 */
  prompt: string;
};

/**
 * const input: MainChatMultimodalImageAnalysisOneInput = { images, prompt };
 * capabilityClient.load('main_chat_multimodal_image_analysis_1').callStream<MainChatMultimodalImageAnalysisOneOutput>('imageUnderstanding', input)
 * 每个 chunk 就是下面这个扁平对象，字段名与 MainChatMultimodalImageAnalysisOneOutput 一致，外面没有 data / choices / message 包装：
 *   {"content":"示例文本","reasoningContent":"","response":"示例文本"}
 * 返回值可能是 AsyncIterable<chunk>，也可能是 { output: AsyncIterable<chunk> }，取流前先归一化。
 * 逐段累加：
 *   for await (const chunk of stream) { result += chunk.content ?? ''; }
 */
export type MainChatMultimodalImageAnalysisOneOutput = {
  content: string;
  reasoningContent?: string;
  response?: string;
};
// ---- end:main_chat_multimodal_image_analysis_1 ----

// ---- plugin:feishu_doubao_patient_insight ----
// ============================================================
// 插件 feishu_doubao_patient_insight (飞书豆包患者需求分析) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type FeishuDoubaoPatientInsightInput = {
  /** 完整系统提示词与待分析的 JSON 数据 */
  text: string;
};

/**
 * const input: FeishuDoubaoPatientInsightInput = { text };
 * capabilityClient.load('feishu_doubao_patient_insight').call<FeishuDoubaoPatientInsightOutput>('textToJson', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { recommendedQuestions, duplicateGroups, unmatchedCoreMessages, ... } = result;
 * 返回值形如：
 *   {"recommendedQuestions":[],"duplicateGroups":[],"unmatchedCoreMessages":[],"summary":"示例文本"}
 */
export type FeishuDoubaoPatientInsightOutput = {
  /** 推荐问题列表，items schema: {questionId: string(问题唯一标识), originalQuestion: string(原始问题文本), patientIntent: string(患者意图分类), knowledgeGap: string(患者知识缺口), decisionStage: string(决策阶段), relatedMessageIds: Array<string>(关联消息ID列表), recommendationReason: string(推荐理由), suggestedAngle: string(建议回复角度), requiresAdditionalEvidence: string(是否需要额外证据，原文未给出时写「未知」)} */
  recommendedQuestions: unknown[];
  /** 重复问题分组列表，items schema: {questionIds: Array<string>(重复问题ID列表), reason: string(判定重复的原因)} */
  duplicateGroups: unknown[];
  /** 未匹配到核心问题的消息内容列表，items schema: string(消息文本) */
  unmatchedCoreMessages: unknown[];
  /** 患者需求分析整体摘要 */
  summary: string;
};
// ---- end:feishu_doubao_patient_insight ----

// ---- plugin:feishu_doubao_prefill ----
// ============================================================
// 插件 feishu_doubao_prefill (飞书豆包创作准备提取) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type FeishuDoubaoPrefillInput = {
  /** 完整系统提示词与待分析数据 */
  text: string;
};

/**
 * const input: FeishuDoubaoPrefillInput = { text };
 * capabilityClient.load('feishu_doubao_prefill').call<FeishuDoubaoPrefillOutput>('textToJson', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { creationType, diseaseArea, targetAudienceDetail, ... } = result;
 * 返回值形如：
 *   {"creationType":"示例文本","diseaseArea":"示例文本","targetAudienceDetail":"示例文本","patientAction":"示例文本","prohibitedContents":[],"productName":"示例文本","internalCommunicationGoal":"示例文本","patientEducationMessage":"示例文本","targetAudiences":[],"suggestedQuestions":[],"educationPurposes":[],"educationPurposeOther":"示例文本","coreMessagePoints":[],"channels":[],"applicableScenarios":[]}
 */
export type FeishuDoubaoPrefillOutput = {
  /** 创作类型，取值为 product、disease 或空字符串 */
  creationType: string;
  /** 疾病领域 */
  diseaseArea: string;
  /** 目标受众详细描述 */
  targetAudienceDetail: string;
  /** 患者行动建议 */
  patientAction: string;
  /** 禁止内容列表，items schema: {string(禁止内容)} */
  prohibitedContents: unknown[];
  /** 产品名称 */
  productName: string;
  /** 内部沟通目标 */
  internalCommunicationGoal: string;
  /** 患者教育核心信息 */
  patientEducationMessage: string;
  /** 目标受众列表，items schema: {string(受众名称)} */
  targetAudiences: unknown[];
  /** 建议问题列表，items schema: {string(问题内容)} */
  suggestedQuestions: unknown[];
  /** 教育目的列表，items schema: {string(教育目的)} */
  educationPurposes: unknown[];
  /** 其他教育目的说明 */
  educationPurposeOther: string;
  /** 核心信息点列表，items schema: {content: string(信息点内容), priority: string(优先级，取值 must/key/suggest)} */
  coreMessagePoints: unknown[];
  /** 传播渠道列表，items schema: {string(渠道名称)} */
  channels: unknown[];
  /** 适用场景列表，items schema: {string(场景描述)} */
  applicableScenarios: unknown[];
};
// ---- end:feishu_doubao_prefill ----

// ---- plugin:feishu_doubao_suggest_questions ----
// ============================================================
// 插件 feishu_doubao_suggest_questions (飞书豆包患者问题建议) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type FeishuDoubaoSuggestQuestionsInput = {
  /** 完整系统提示词与待分析 JSON */
  text: string;
};

/**
 * const input: FeishuDoubaoSuggestQuestionsInput = { text };
 * capabilityClient.load('feishu_doubao_suggest_questions').call<FeishuDoubaoSuggestQuestionsOutput>('textToJson', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { questions } = result;
 * 返回值形如：
 *   {"questions":[]}
 */
export type FeishuDoubaoSuggestQuestionsOutput = {
  /** 患者可能关心的问题列表，包含3～5条字符串形式的问题 */
  questions: unknown[];
};
// ---- end:feishu_doubao_suggest_questions ----

// ---- plugin:feishu_doubao_material_compliance ----
// ============================================================
// 插件 feishu_doubao_material_compliance (飞书豆包资料合规预审智能体) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type FeishuDoubaoMaterialComplianceInput = {
  /** 完整系统提示词与待审核JSON内容 */
  text: string;
};

/**
 * const input: FeishuDoubaoMaterialComplianceInput = { text };
 * capabilityClient.load('feishu_doubao_material_compliance').call<FeishuDoubaoMaterialComplianceOutput>('textToJson', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { summary, evidence, issues, ... } = result;
 * 返回值形如：
 *   {"summary":"示例文本","evidence":[],"issues":[],"excludedMaterialIds":[],"requiresHumanReview":false,"assessmentId":"示例文本","status":"示例文本","materials":[]}
 */
export type FeishuDoubaoMaterialComplianceOutput = {
  /** 审核结果摘要说明 */
  summary: string;
  /** 证据列表，items schema: {evidenceId: string(证据唯一标识), materialId: string(关联资料ID), materialVersion: string(资料版本), claim: string(主张内容), originalQuote: string(原文引用), pageNumber: Number(页码), section: string(章节), status: string(证据状态), relatedMessageIds: Array<string>(关联消息ID列表)} */
  evidence: unknown[];
  /** 问题列表，items schema: {issueId: string(问题唯一标识), severity: string(严重程度), category: string(问题分类), targetId: string(目标对象ID), originalText: string(原文内容), reason: string(问题原因), suggestion: string(修改建议), suggestedText: string(建议修改后的文本), resolved: Boolean(是否已解决)} */
  issues: unknown[];
  /** 被排除的资料ID列表，items为string类型 */
  excludedMaterialIds: unknown[];
  /** 是否需要人工审核 */
  requiresHumanReview: boolean;
  /** 审核任务唯一标识ID */
  assessmentId: string;
  /** 审核状态，取值范围：PASS/REVIEW_REQUIRED/BLOCKED/UNVERIFIED/ERROR */
  status: string;
  /** 资料列表，items schema: {materialId: string(资料唯一标识), sourceVerification: string(来源验证结果), usagePermission: string(使用权限状态), medicalReview: string(医学审核状态)} */
  materials: unknown[];
};
// ---- end:feishu_doubao_material_compliance ----

// ---- plugin:feishu_doubao_precheck_semantic ----
// ============================================================
// 插件 feishu_doubao_precheck_semantic (飞书豆包医学语义复核) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type FeishuDoubaoPrecheckSemanticInput = {
  /** 完整系统提示词与待复核 JSON 内容，运行时传入 */
  text: string;
};

/**
 * const input: FeishuDoubaoPrecheckSemanticInput = { text };
 * capabilityClient.load('feishu_doubao_precheck_semantic').call<FeishuDoubaoPrecheckSemanticOutput>('textToJson', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { findings } = result;
 * 返回值形如：
 *   {"findings":[]}
 */
export type FeishuDoubaoPrecheckSemanticOutput = {
  /** 医学合规复核发现的风险项列表；没有新增风险时返回空数组。items schema: {segmentId: string(片段ID), original: string(原文逐字子串), level: string(风险等级，取值为 high 或 medium), category: string(风险分类，取值为 absolute/verification/disclaimer/medication), reason: string(风险原因说明), suggestion: string(合规改写建议)} */
  findings: unknown[];
};
// ---- end:feishu_doubao_precheck_semantic ----