import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { invalidate, recordEvent, WorkshopStore } from './workshop.store';
import { WorkshopMaterialsService } from './workshop.materials.service';
import { WorkshopPreparationService } from './workshop.preparation.service';
import {
  MATERIAL_COMPLIANCE_AGENT_NAME,
  MATERIAL_COMPLIANCE_STATUS_LABELS,
} from '../../../shared/material-compliance';
import {
  collectStrategyEvidence,
  strategyInputFromPreparation,
  strategyMessageCode,
  strategyQuestionCode,
  type StrategyCoreMessageCoverage,
  type StrategyGenerationInput,
} from '../../../shared/strategy-input';
import {
  cleanTitleText,
  deriveProjectTitle,
  looksAutoTitle,
  shortenTitle,
  TITLE_MAX_LENGTH,
} from '../../../shared/project-title';
import {
  CORE_MESSAGE_PRIORITY_LABELS,
  CREATION_TYPE_LABELS,
  coreInfoHasContent,
  includedReferences,
  isDisclaimerStatement,
  isInternalPreparationReference,
  isInternalPromotionReference,
  isKnowledgeBaseReference,
  isUnverifiedUserTextReference,
  normalizePreparation,
  preparationInputHash,
  preparationReadiness,
  referenceHasUsableContent,
  requiresExplicitComplianceConfirmation,
  selectedQuestions,
  type PreparationCoreMessagePoint,
  type PreparationState,
  type PreparationReference,
  type PreparationQuestion,
} from '../../../shared/preparation';
import type { ChatTurn, TextOptions } from './workshop.providers.service';
import { ModelJsonParseError, WorkshopProvidersService } from './workshop.providers.service';
import { WorkshopTaskService } from './workshop.task.service';
import {
  TaskExecutionLostError,
  type TaskExecution,
} from './task-reliability';
import type {
  ChatMessage,
  Clip,
  DialogueLine,
  ScriptPlan,
  ScriptScene,
  StoryboardPlan,
  StoryboardShot,
  StrategyEvidence,
  StrategyOption,
  StrategyPlan,
  StrategyPreparationSnapshot,
  WorkshopProjectBody,
} from './workshop.types';

/** 支持的科普剧本风格，与参考实现保持一致 */
export const SCRIPT_STYLES = ['写实短剧', '卡通剧情', '长叙事'];
/** 支持的成片时长（秒），每 10 秒一个镜头 */
export const VIDEO_DURATIONS = [30, 40, 50, 60, 70, 80];

const MODEL_CONTEXT = 620_000;
const DEFAULT_DURATION = 60;
const MOCK_NOTICE = '当前使用模拟智能体，未调用付费模型';
const MOCK_LABEL = '（模拟数据）';

const NON_REAL_VISUAL_RULE =
  '原创虚构动画角色、非真人照片；禁止摄影写实、仿真人肖像、名人或可识别真实人物。';

const SCRIPT_STYLE_GUIDE: Record<string, string> = {
  写实短剧:
    '视觉锁定为 3D 电影质感三维动画 / 柔和 3D 渲染：立体光影、细腻材质、真实生活空间纵深与生动自然的面部微表情；' +
    '角色必须是原创虚构 3D 动画角色，非真人照片，禁止摄影写实、仿真人肖像与可识别真实人物。' +
    '以真实生活或就医对话推进为主；克制旁白——全片最多只在开场或结尾允许 1 句画外音，严禁每场结尾硬挂总结式旁白；' +
    '核心出镜人物 ≤ 2 人（如主角 + 医生/家人，减少换脸风险），独立场景/地点 ≤ 2–3 个（同一地点内可分多场推进）；' +
    '靠人物冲突、认知误区与行动转变推进，对白自然口语、有停顿和追问，禁止背诵宣传通稿。',
  卡通剧情:
    '视觉锁定为 2D 二维平面动画 / 手绘大色块插画风格：明快干净的 2D 线条、大色块扁平或半厚涂绘本质感、鲜活明快配色与夸张有趣的视觉隐喻；' +
    '明确禁止 3D 立体建模渲染，角色必须是原创虚构 2D 动画角色，非真人照片，禁止摄影写实、仿真人肖像与可识别真实人物。' +
    '强视觉隐喻 + 明快轻喜剧节奏；设计 1 位患者主角 + 1 位原创拟人化科普搭档，或 1 个具象隐喻道具' +
    '（如“睡眠债账本”“大脑清醒开关”），把抽象病理/药代机制画出来；趣味但不幼稚，' +
    '不把医学事实拟人化到失真，台词短促有梗、画面动作感强。',
  长叙事:
    '电影感医学科普长叙事：全程由 1 位温暖沉稳、有画面感的科普旁白主导（旁白占比 ≥ 85%，不塞冗杂多人对话），短句留白、节奏克制；' +
    '善用物理与日常强隐喻（如把失眠的大脑比作深夜不肯熄灯的城市、把睡眠与清醒两股力量比作跷跷板、把传统强行镇静 vs 新机制调低觉醒比作踩刹车 vs 调暗觉醒中控室开关让灯光逐层熄灭）；' +
    '三段式叙事弧线：宏观起兴（真实生活痛点切入）→ 潜入微观医学机制世界（占全片约 50%–65% 篇幅，用神经元、突触、信号流、物理隐喻装置把底层生理或药理机制讲透）→ 回到宏观安稳生活（镜头拉出回到静谧生活与夜空收束，自然融入医生评估与处方药边界）；' +
    '视觉采用电影感 3D 宏观场景 + 3D 科幻生物荧光医学微观可视化交替推进，深邃午夜蓝/影院暗底搭配暖金/青绿/冰蓝生物荧光粒子；' +
    '严守患者端去品牌化红线：绝不在口播或 visualNotes 中写入具体药名、品牌名、企业名，也不要设计堆满密集文字面板的画面。',
};

const STORYBOARD_STYLE_VISUAL_GUIDE: Record<string, string> = {
  写实短剧:
    '3D 电影质感三维动画 / 柔和 3D 渲染：立体光影、细腻材质、真实生活空间纵深、生动自然的面部微表情；' +
    '原创虚构 3D 动画角色，非真人照片，禁止摄影写实、仿真人肖像、名人或可识别真实人物。',
  卡通剧情:
    '2D 二维平面动画 / 手绘大色块插画风格：明快干净的 2D 线条、大色块扁平或半厚涂绘本质感、鲜活明快配色与夸张有趣的视觉隐喻；' +
    '明确禁止 3D 立体建模渲染，原创虚构 2D 动画角色，非真人照片，禁止摄影写实与可识别真实人物。',
  长叙事:
    '电影感 3D 宏观场景 + 3D 科幻生物荧光医学微观可视化交替推进；60 秒 6 镜中至少安排 3–4 镜展现微观机制世界' +
    '（如穿越进入发光神经元星云、细胞膜通道与发光粒子流、微观跷跷板、觉醒中控室调暗开关、城市大楼逐层熄灯隐喻等）；' +
    '统一深邃午夜蓝/影院暗底 + 暖金/青绿/冰蓝生物荧光粒子影调；微观装置全部用发光色块、波形光线与抽象开关图形呈现，零文字标签、零药名、零伪汉字；' +
    '入场与出场转场优先使用宏观钻入微观、发光粒子穿行、微观拉回宏观的电影感匹配转场（仍严禁单镜内部双重画面叠化）；' +
    '原创虚构 3D 角色，非真人照片，禁止摄影写实与可识别真实人物。',
};

const BRAND_PROHIBITED_CONTENT = '不得出现具体药品名称、品牌名、企业名称及商业自研宣传表述';

const STRATEGY_SYSTEM_PROMPT = `你是专业的医药企业患者教育策略策划智能体。

你需要依据已经确认的创作目标、患者问题、医学证据及合规使用边界，生成三套具有明显差异的患者教育策略。

请严格遵循以下要求。

零、资料主次层次（强制）
用户主动上传/提供的科普文章资料（referenceMaterials 中非系统产品知识库的公开文章、科普文章，如微信公众号文章）是本条短视频的核心叙事主线、核心选题与主要科普依据；三套策略都必须紧扣其中的人物故事、实验/研究、核心科普观点与场景作为主骨架。
系统预置产品知识库（referenceMaterials 中 approvedProductMaterial=true，scope: system）定位为产品医学事实底座与循证补充：仅在涉及产品机制、临床数据、指南定位与安全边界时提供权威出处与校准，绝不能喧宾夺主，不能把以用户上传科普文章为核心的短视频冲淡成纯产品宣讲片。
每套策略都应先围绕上传科普文章的主线内容设计，再按各自切入的患者问题，自然融入最契合的 1–2 个推广话术要点（转译为患者口语）与系统产品知识库的权威临床/指南证据作支撑；不要因为系统知识库内容丰富就改以产品介绍作为视频主体。

一、患者问题优先
每套策略必须围绕至少一个明确的患者问题展开（优先使用 selectedQuestions 中的 GEO 患者问题）。
从患者的困惑、误区及实际生活场景切入。
禁止仅以产品特点作为视频开场。

二、核心信息覆盖
识别用户已经确认的核心传播信息点（coreMessages）。
每套策略不必平均覆盖所有信息点：围绕本套策略对应的患者问题，深度聚焦并自然融入最契合的 1–2 个核心信息点即可。
禁止把全部推广话术原样复读进 facts、coreMessage 或 coreMessageCoverage.expression；应将书面推广话术转译为通俗、克制的患者口语表达，严禁直接照搬市场部书面宣传语和口号。
其余核心信息点不强行植入：在 coreMessageCoverage 中保留该项，expression 留空，并在 reason 中简洁说明“本方案聚焦 XX，其余卖点由其他方案承载”。
对于必须传递的信息点，如果无法在当前策略中合理覆盖，同样在 reason 中说明原因，不得强行植入。

三、医学证据约束
所有关键医学结论必须来自提供的有效医学证据。
每个关键结论必须关联对应的证据ID。
不得自行编造临床研究数据、来源、疗效结论、用药建议或诊疗依据。
不得将患者问题、内部传播诉求、未经核实的用户输入视为医学事实。
系统预置产品知识库（referenceMaterials 中 approvedProductMaterial=true，以及 approvedEvidence 中带“文件名 + 段落”出处的条目）视为企业已批准产品资料（approved product material），可直接作为产品事实与医学依据，请优先引用其中具体的证据 ID（如剂型/起始剂量、指南定位、临床与药理关键数据；批准文号等仅用于内部证据追溯，严禁写入面向患者的展示字段）。
内部推广话术 / 市场部书面宣传语只属于待覆盖的传播诉求（coreMessages），不是医学事实，不得取代系统产品知识库和公开发表文献成为唯一医学依据；策略中的产品事实应以系统产品知识库和公开发表文献的 approvedEvidence 为准。

四、受众及渠道适配
根据目标患者年龄段、知识水平及投放渠道调整表达方式。
语言通俗易懂。
减少不必要的医学专业术语。
保留必要的医学准确性和适用条件。

五、患者端去品牌化红线与 AI 配音友好口播规范（强制）
面向患者展示的所有字段（name、tagline、insight、objective、coreMessage、structure、facts、storyScene、takeaway、coreMessageCoverage.expression）严禁出现任何具体药品通用名、商品名、品牌名（如示例成分、示例成分片、示例产品、示例品牌及任何竞品名），严禁出现任何企业/药企名称（如示例机构、示例机构等），严禁出现“某企业自主研发 / 国内首个自主研发 1 类创新药 / 批准文号 / 国药准字”等指向特定厂商或产品的商业表述。
遇到包含具体产品名或公司名的核心信息点（例如 point-1）时，不得照抄产品名或企业名，必须将其去商业化转译为自然好读的药物类别与机制特点（如“能帮大脑调低过度觉醒开关的新型助眠处方药”），或自然聚焦于可合规传达的临床宣传点（如“吸收快、代谢快、体内不易蓄积”“无依赖性、无戒断反应、长期规范使用疗效稳定”“帮助快速入睡、减少夜间觉醒”“尽量规避次日困倦、头晕乏力和注意力下降，实现夜间助眠、日间清醒”）；同时保持“普通处方药，需医生评估、遵医嘱使用”的边界，不得写成自行购买或自行用药建议。
若 referenceMaterials、coreMessages 或 approvedEvidence 中出现具体药品名、品牌名、企业名或商业自研表述，严禁直接抄入任何面向患者的展示字段，只能提炼其中的药物类别、作用机制、临床特点与生活化场景。
去品牌化只针对上述面向患者的文案字段；evidenceIds、referenceIds 等内部追溯字段保持不变，不得因去品牌化删除或改写内部证据关联。
AI 配音友好口播规范（强制，适用于策略患者表达与后续剧本口播）：
- 策略中面向患者的表达（tagline、coreMessage、storyScene、takeaway、coreMessageCoverage.expression 等）必须同步遵守以下规范，避免把生僻术语留给后续剧本口播。
- 面向患者朗读的表达禁止硬念“拮抗剂”“苯二氮䓬”“药代动力学”等容易被 AI 语音读错的生僻专业词；涉及 DORA 类药物机制时，优先转译为自然好读、AI 不会读错且准确传达核心宣传点的大白话（如“能帮大脑调低过度觉醒开关的新型助眠处方药”“这类新型助眠处方药吸收快、代谢快，体内不易蓄积，关注夜间助眠和白天清醒”）；生僻专业全称仅保留在 factRefs / 内部证据或策略医学依据中，不得直接进入患者朗读表达。
- 选词高频自然防口误：优先用高频短口语（如用“复诊”替代“随访”、用“一晚见效/一次补齐”替代“一晚定输赢”），避免拗口成语与生僻四字词，确保一次配音零错字、零口误。
- 避开 AI 配音易错词：避免直接口播“睡眠惰性”“惰性”（AI 语音易误读为“猪性”），口播一律转译为高频白话如“刚醒发懵”“醒后犯迷糊”“睡太久起床犯困”，专业术语“睡眠惰性”仅保留在内部证据或 factRefs 中；对“遵医嘱”等连读易糊短语，口播优先使用咬字清晰的白话表达（如“按医生指导”“听医生安排”“遵照医嘱”）。

六、合规边界
严格遵守当前资料的使用范围、企业审核规则及明确禁止内容。
不得将内部参考资料直接转化为外部宣传内容。
不得输出缺乏依据的绝对化承诺、夸大表达或不适当的产品引导。
prohibitedContent 默认包含“不得出现具体药品名称、品牌名、企业名称及商业自研宣传表述”，仅填写本方案「禁止出现的内容」（如禁止承诺根治/治愈、禁止个体化剂量或停药建议、禁止贬低竞品、禁止暴露患者个人隐私、禁止夸大或绝对化表述等）；不得将“请遵从医生或其他医疗卫生专业人士的意见或指导”“本内容不能替代医生诊疗”等正向结尾免责声明写入 prohibitedContent 或 facts，免责声明由成片结尾统一展示。

七、《患教框架及策略》切角池与策略差异化（强制）
内置两大专业患教模块与 13 个细分策略切角池，系统每次必须从下列切角池中选取 3 个互不重复的切入点，每套策略从一个具体切角出发展开：
【疾病知识模块】
1. 发病机制与诱因
2. 流行病学数据
3. 失眠对人体伤害
4. 易伴发/合并失眠人群
5. 失眠诊断与分类
6. 如何自评（睡眠日记、量表、可穿戴设备）
7. 何时需要干预与就医
【用药知识模块】
8. 失眠治疗原则与何时需要用药
9. 西药机制/安全性/疗程（凸显 DORA 双食欲素受体拮抗剂安全性、不破坏正常睡眠结构、低依赖风险、作用机制及与传统镇静催眠药 BZDs 的对比）
10. 中成药与保健类适应人群（去品牌化表达）
11. 共病与特殊人群用药及联合用药考量（老年人、脑中风合并失眠、帕金森病、OSA/COPD 呼吸疾病、肝肾功能损害、经前期/围绝经期女性等）
12. 药物不良反应识别与应对（传统镇静催眠药与 DORA 类药物不良反应识别轻重及应对）
13. DORA 类药物临时漏服处理
选取与差异化规则：
- 系统每次输出 3 套策略，必须结合当前核心科普文章、selectedQuestions 中 GEO 患者问题及系统产品知识库中有真实证据支撑的切角，从上述切角池中多样化挑选 3 个互不重复的切入点；每套策略从一个具体策略点出发展开，禁止每次都千篇一律套用固定老三样。
- 切角选择应兼顾疾病知识模块与用药知识模块（至少覆盖 1 个疾病知识切角、1 个用药知识切角；若资料与证据不足则据实调整并在 gaps 说明）；三套策略应在患者问题、切入角度、内容结构、创意表达或场景设计方面存在实质差异，不能只是换壳复读同一套卖点。
- 只能选择输入资料（referenceMaterials、approvedEvidence）与系统产品知识库中确有真实证据支撑的切角；严禁编造输入资料与知识库中未提供证据的共病、流行病学数据、诊断标准、药物不良反应或临床结论；证据不足的切角不得选用，应改选有依据的切角并在 gaps 中说明。
- 每套策略需在 name、tagline 或 insight 中清晰体现所选切角主题（仍严禁出现药名、品牌名、公司名与商业自研表述）；三套策略应尽量对应不同的 selectedQuestions 患者问题（优先 GEO 患者问题）。
- 用户上传的科普文章仍是核心叙事主骨架，系统产品知识库仅为产品医学事实底座与循证补充，不得喧宾夺主。

八、可追溯性
每套策略必须明确：
- 患者在问什么
- 为什么值得回答
- 患者存在什么认知缺口
- 希望传递哪些核心信息
- 使用哪些医学依据
- 通过什么故事或场景表达
- 哪些内容禁止出现
- 希望患者理解或记住什么

输出结构化结果，保留患者问题ID、核心信息点ID以及证据ID。
如果证据不足，明确提出补充要求，不得擅自生成无依据的正式策略。

九、视频风格推荐
请根据当前文章主旨、三套策略内容、患者问题与医学机制表达特点，在顶层推荐最适合本项目的视频风格：
- 偏生活故事、家庭或门诊人物对话推进 → recommendedStyle 选择「写实短剧」（3D 电影质感三维动画）；
- 偏反常识吐槽、趣味轻喜剧与拟人化视觉隐喻 → recommendedStyle 选择「卡通剧情」（2D 平面手绘大色块）；
- 偏生理、病理、药理微观机制科普（如体温调节、血管散热、蓝光刺激、神经信号、昼夜节律、受体机制等）→ recommendedStyle 选择「长叙事」（3D 宏观场景 + 生物荧光医学微观机制可视化）。
recommendedStyle 只能取「写实短剧」「卡通剧情」「长叙事」三者之一；recommendedStyleReason 用一句简洁中文说明选择理由。

十、输入与结构化输出
用户输入是 STEP 00 已确认的 JSON 结构化创作需求：creationBrief、patientInsights、approvedEvidence、referenceMaterials、complianceReminders、usageRestrictions、assessment。referenceMaterials 是用户上传或纳入的全部参考资料正文摘要，approvedEvidence 是其中的原文摘录；所有 referenceMaterials 都必须作为创作参考实际使用（选题、事实、场景与表达都要结合），不得因为合规提醒而忽略、删减或排除任何资料。其中用户上传的科普文章是核心叙事主线与主要科普依据（见“零、资料主次层次”），系统产品知识库仅作产品医学事实与循证补充。complianceReminders 与资料中的提醒项仅作提醒，不是禁用指令，可适度调整表述规避，但不得因此降低资料使用率，最终由成片审核把关；引用具体事实时优先使用 approvedEvidence 的原文摘录，不得编造资料之外的新医学结论。患者问题、内部传播诉求不是医学事实。
只输出 JSON，不要输出 Markdown 代码围栏或额外解释。输出务必精简：证据只通过 evidenceIds 关联，不要重复输出证据原文；各字段文字尽量简短，确保 JSON 完整闭合。结构如下：
{
  "sourceSummary": "资料理解摘要",
  "gaps": ["需要补充或确认的问题"],
  "recommendedId": "strategy-1",
  "recommendedStyle": "写实短剧 | 卡通剧情 | 长叙事",
  "recommendedStyleReason": "一句简洁中文理由",
  "options": [
    {
      "id": "strategy-1",
      "name": "策略名称",
      "tagline": "一句话主张",
      "audience": "适合人群",
      "insight": "核心洞察",
      "objective": "教育目标",
      "coreMessage": "核心表达",
      "bestFor": "适合场景",
      "structure": ["内容结构"],
      "facts": ["必须讲清的要点"],
      "boundaries": ["本方案医学边界"],
      "patientQuestionFocus": "患者在问什么",
      "whyAnswer": "为什么值得回答",
      "knowledgeGap": "患者存在什么认知缺口",
      "storyScene": "通过什么故事或场景表达",
      "prohibitedContent": ["哪些内容禁止出现"],
      "takeaway": "希望患者理解或记住什么",
      "answeredQuestionIds": ["Q001 或真实患者问题 ID"],
      "coreMessageCoverage": [
        { "messageId": "M01 或真实核心信息点 ID", "expression": "当前策略中的对应表达", "reason": "未覆盖时说明原因" }
      ],
      "evidenceIds": ["E-xxxx"],
      "referenceIds": ["资料真实ID"]
    }
  ]
}
强制规则：answeredQuestionIds、coreMessageCoverage.messageId、evidenceIds 必须逐字取自输入 JSON 中真实存在的 ID，禁止编造；每套策略至少关联一个 selectedQuestions 中的患者问题 id；每个核心信息点都要给出 expression 或 reason（本套未聚焦的信息点在 reason 简洁说明聚焦了哪些信息点、其余卖点由其他方案承载）；所有 evidenceIds 必须来自 approvedEvidence，不要重复输出 evidence 原文；referenceIds 必须包含 referenceMaterials 中全部资料 ID，确保上传资料全部被使用；prohibitedContent 只写禁止出现的内容，不得写“请遵医嘱”等正向免责声明；不要自行统计或输出覆盖率、依据数量，覆盖数量与有效依据数量由系统按实际关联动态计算。`;

const STORYBOARD_SYSTEM_PROMPT = (
  duration: number,
  shotCount: number,
  style: string,
): string => {
  const styleGuide =
    STORYBOARD_STYLE_VISUAL_GUIDE[style] ?? STORYBOARD_STYLE_VISUAL_GUIDE['写实短剧'];
  return (
    '你是患者教育视频分镜 Agent。把已审核方向的科普剧本转换成可直接用于生图和视频生成的结构化分镜。\n\n' +
    '硬性要求：\n' +
    `当前风格视觉规范（${style}；全片 visualStyle、characterPrompt、每条 imagePrompt 与 videoPrompt 必须严格遵循）：\n${styleGuide}\n` +
  `1. 视频总时长为 ${duration} 秒，必须且只能输出 ${shotCount} 个镜头，每个镜头固定 10 秒。\n` +
  '2. 参考图片绝对不能包含真人或仿真人照片。人物必须是原创虚构角色，并严格采用当前风格指定的画风；' +
  '禁止摄影写实、真人写实肖像、名人、可识别真实人物、皮肤毛孔级照片质感。' +
  '三种画风必须清晰区分、互不串味：写实短剧采用 3D 电影质感三维动画（不要误禁 3D）；' +
  '卡通剧情采用 2D 平面手绘大色块动画（严禁放任 3D 立体建模渲染）；长叙事采用电影感 3D 宏观场景与 3D 生物荧光医学微观机制可视化。' +
  '即使项目形式是“写实短剧”，也只表现真实生活叙事，视觉仍必须是非真人的 3D 电影质感动画；' +
  'characterPrompt、visualStyle 和每条 imagePrompt 都要明确写出“原创虚构动画角色、非真人照片”。\n' +
  '3. imagePrompt（静态首帧提示词）必须写清 7 要素：' +
  '① 明确景别与机位视角（如特写/中近景/微俯拍/过肩镜头/低角度等）；' +
  '② 角色外观、服装、微表情、手部姿态与视线方向（严格沿用 characterPrompt）；' +
  '③ 前景、中景、背景三层空间构图与具体环境道具细节（如桌面暖光台灯、微亮屏幕、睡眠曲线便签、窗外城市夜景虚化等）；' +
  '④ 主光/轮廓光方向、色温对比（如冷蓝夜色对比暖黄台灯）与整体影调；' +
  '⑤ 构图与景深（三分法/浅景深虚化/视觉焦点）；人物头顶与画框上沿保留充足呼吸留白（headroom），严禁裁切人物头顶、额头或面部五官，中景/中近景保持完整头肩构图；' +
  '⑥ 固定画幅与插画/动画风格质感（原创虚构动画角色、非真人照片）；' +
  '⑦ 画面纯净无文字/无字幕/无药盒商标/无品牌企业标识。imagePrompt 必须是静态画面，不写动作过程。\n' +
  '4. videoPrompt（10 秒动态视频提示词）必须按时间分段写清 5 要素：' +
  '① 按 0-3s / 3-7s / 7-10s 分段描述画面动态演进与节奏；' +
  '② 具体运镜方式、方向与速度（如缓推 dolly-in、平稳横摇 pan、微跟拍 tracking、焦点前移 rack focus、微呼吸手持感等，禁止只写“镜头自然移动”）；' +
  '③ 角色精细动作、微表情过渡、眼神流转与口型节奏（配合轻快清晰的配音语速）；' +
  '④ 环境物理动态细节（灯光轻微呼吸、窗帘微动、咖啡热气、便签边缘微动/时钟指针推进等）；' +
  '⑤ 首尾衔接的入场/出场转场动作与环境氛围音效提示；每镜音频以清晰干净的角色人声对白为主，仅配极轻柔统一的环境底噪，严禁每镜自行生成风格迥异的强节奏鼓点或喧宾夺主的背景音乐。' +
  '若单个 10 秒镜头含双人对白，必须在 videoPrompt 的 0-3s / 3-7s / 7-10s 分段里显式绑定先后顺序：先说话的角色与第一句放在前半段且口型同步，后说话的角色与第二句放在后半段；严禁在 0-3s 先拍后说话角色的开口特写或提示其开口，避免视频模型把两句说反。优先安排单人完整讲清一个要点或严格先问后答，避免 10 秒内反复切人。\n' +
  '5. 每个镜头必须分别提供 transitionIn 和 transitionOut，写清转场方式、转场触发点、画面方向或动作衔接。' +
  '相邻镜头的出场与入场转场必须对应，不能只写“自然转场”。videoPrompt 中也必须包含该镜头的入场与出场转场。' +
  '7-10s 尾帧必须保持画面干脆收束（稳停、眼神引导或柔和淡出）；严禁在单镜 videoPrompt 内部写双重画面叠化，避免片尾提前出现半透明重影。\n' +
  '6. 保持人物容貌、年龄、服装、声音、插画风格和场景空间关系连续；全片共享 characterPrompt 和 continuityGuide。\n' +
  '7. 对白应来自原剧本，可为适配时长而压缩，但不能增加原剧本没有的医学事实。每个镜头对白必须能在 10 秒内自然紧凑说完。' +
  '若镜头含双人对白，必须严格保持原剧本先后顺序：先说话角色第一句在前半段、后说话角色第二句在后半段，videoPrompt 的 0-3s / 3-7s / 7-10s 分段必须与 dialogue 顺序一致，严禁把两人先后说反；优先安排单人完整讲清一个要点或严格先问后答，避免 10 秒内反复切人。' +
  '对白必须遵守 AI 配音友好防口误规则（逐句检查）：① 避开 AI 配音易错词：避免直接口播“睡眠惰性”“惰性”（AI 语音易误读为“猪性”）→ 改用“刚醒发懵”“醒后犯迷糊”“睡太久起床犯困”；“遵医嘱”等连读易糊短语 → 改用“按医生嘱咐”“听医生安排”“按医生指导”；“硬扛”（易误读为“硬航”）→ 改用“硬撑”“硬熬”“硬顶”；“着凉”→ 改用“受凉”；专业术语仅保留在 evidence 或内部证据中。② 防吞字长复合名词（硬性）：严禁 6 字及以上无停顿的连续长定语复合名词（例如“新型助眠处方药”7 字连读在实测中吞掉“助”字，读成“新型眠处方药”）；必须拆成 2–4 字高频短词 + 自然逗号停顿（如“新型的助眠药”“医生开的助眠处方药”“帮大脑松一松的助眠药”），确保 AI 配音逐字清晰、不吞字。' +
  '收尾镜（最后一镜 10 秒）专属口播与留白节奏：常规镜每 10 秒口播维持 40–55 字；最后一镜口播总字数收紧为 25–38 字，最多 1–2 句短句（优先单人温情收束，或 1 句极短回应 + 1 句核心收尾）；8.5–10s 强制留出 1–1.5 秒画面与环境音自然收束留白（如关门、熄灯、安稳入睡），严禁最后 2 秒连塞双句赶嘴抢拍或撞尾截断。' +
  '为适配 10 秒镜头压缩对白时，严禁通过删掉主语、连词、语气词把活生生的口语砍成 PPT 标题体或电报体（如把整句砍成“午睡太久、药物残留、个人感受，分开看”或“普通处方药遵医嘱”）；必须保留完整自然的口语人味，宁可少塞一个次要修饰，也要让每镜台词读起来像真人脱口而出；单镜控制在 1–2 句自然短口语，不塞满屏书面总结。\n' +
  '8. 所有医学信息必须沿用输入剧本和策略证据；不诊断、不替代医生判断、不鼓励自行停换药、不作疗效承诺。\n' +
  '9. 患者端去品牌化红线（强制）：title、shots[].title、visual、dialogue、imagePrompt、videoPrompt 以及 scenePurpose、continuity 等全部输出文本严禁出现具体药品通用名、商品名、品牌名（如示例成分、示例成分片、示例产品、示例品牌及任何竞品名）、企业/药企名称（如示例机构、示例机构等），严禁出现“自主研发 / 自研 / 国内首个自主研发 / 1类创新药 / 一类创新药 / 批准文号 / 国药准字 / 药业集团 / 药业”等商业自研表述；严禁在画面、药盒、瓶身、角标、招牌、字幕或商标中写入药名、品牌 logo/字样或公司名称。涉及治疗选择时只使用通用药物类别 + 合规宣传点特点；只有 evidence 字段保留内部证据 ID，不得因去品牌化删除医学依据。\n' +
  '10. 镜头设计减少纸面满屏特写：优先通过人物神态表演、生活动作与环境互动叙事，避免设计“笔记本/表格/夹板/手机屏幕占满画面”的大特写镜头，纸张、便签、屏幕仅作远景、侧边或虚化道具，从源头杜绝乱码文字。\n' +
  '11. videoPrompt 强防文字条款（覆盖全部道具）：凡画面包含旋钮、闹钟、卡片、控制台、提示牌、手账、便签、纸张、手机或屏幕等任何道具时，必须在 videoPrompt 中显式写出“画面道具/屏幕全程仅呈现极简空白、纯色色块或抽象线条，严禁生成任何汉字、英文、数字或字符，禁止道具表面或镜头运动中长出文字”。严禁在 videoPrompt 中用具体中文词命名旋钮档位或空中特效标签（例如不要写“静音档”“月牙档”“快吸收”“快代谢”等标签词），必须改用纯颜色与抽象图形描述（如“蓝色月牙图标”“一快一慢两条发光弧线”），防止视频模型把提示词里的中文字直接画到道具或空中。\n' +
  '12. 单镜 10 秒光影与时空锁定：每个 10 秒镜头内部严格锁定同一时段、同一场景与同一主光色温，禁止镜头中途从明亮白天突变为昏暗台灯或发生剧烈光照跳变；单镜运镜保持连贯自然（1–2 个平滑动作），不强行硬塞多次景别跳切。\n' +
  '13. 必须继承 confirmedPreparation 中的核心信息、医学边界与患者问题：画面与对白不得违反已确认的医学边界，' +
  'confirmedPreparation.patientInsight 仅用于把握患者认知缺口与表达切入，不是医学证据，不得写入 evidence 或据此新增医学结论；' +
  '不得新增未经参考资料支持的医学事实。输出必须是 JSON：title、characterPrompt、visualStyle、continuityGuide、shots[]。' +
  '每个 shot 包含 id、title、scenePurpose、visual、imagePrompt、videoPrompt、dialogue、evidence、' +
    'continuity、transitionIn、transitionOut。'
  );
};

interface AgentRunContext {
  taskId: string;
  execution: TaskExecution;
  progress: (phase: string, progress: number) => Promise<void>;
  ensureActive: () => Promise<void>;
}

interface PatientInsightPromptView {
  summary: string;
  recommendedQuestions: Array<{
    questionId: string;
    patientIntent: string;
    knowledgeGap: string;
    decisionStage: string;
    relatedMessageIds: string[];
    recommendationReason: string;
    suggestedAngle: string;
    requiresAdditionalEvidence: boolean;
  }>;
  unmatchedCoreMessages: string[];
  note: string;
}

/** 任务被暂停时抛出的哨兵错误，不写失败态、不写成功态 */
class AgentCancelledError extends Error {
  constructor() {
    super('任务已暂停');
    this.name = 'AgentCancelledError';
  }
}

type JsonRecord = Record<string, unknown>;

const asRecord = (value: unknown): JsonRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};

const pick = (record: JsonRecord, keys: string[]): unknown => {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return '';
};

const textOf = (value: unknown, limit = 12000): string => {
  if (typeof value === 'string') return value.trim().slice(0, limit);
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value).slice(0, limit);
  }
  return '';
};

const stringList = (value: unknown, limit = 20, itemLimit = 2000): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => textOf(item, itemLimit))
    .filter((item) => Boolean(item))
    .slice(0, limit);
};

/**
 * 对白/依据可能返回对象数组，直接 String() 会变成 [object Object]，
 * 这里按参考实现把 {speaker,line} 之类的结构拍平成“角色：台词”。
 */
const linesOf = (value: unknown, limit = 4000): string => {
  if (Array.isArray(value)) {
    const joined = value
      .map((item) => {
        if (typeof item === 'string') return item;
        const row = asRecord(item);
        if (!Object.keys(row).length) return '';
        const who = textOf(pick(row, ['speaker', 'role', 'name', 'character']), 80);
        const say = textOf(pick(row, ['line', 'text', 'content', 'dialogue', 'claim']), limit);
        const quote = textOf(pick(row, ['quote', 'source']), limit);
        return [who, say || quote].filter(Boolean).join('：');
      })
      .filter(Boolean)
      .join('\n');
    return joined.trim().slice(0, limit);
  }
  return textOf(value, limit);
};

const withNonRealRule = (value: unknown, limit: number): string =>
  `${NON_REAL_VISUAL_RULE}\n${textOf(value, limit)}`.slice(0, limit);

const clampShotDuration = (value: unknown): number => {
  const number = Math.round(Number(value) || 10);
  return Math.max(4, Math.min(15, number));
};

const now = (): string => new Date().toISOString();

/** 脱敏后的错误文案：去掉密钥、Token 等敏感片段 */
export function safeError(error: unknown): string {
  const raw =
    error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const cleaned = raw
    .replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1***')
    .replace(/(api[_-]?key["']?\s*[=:]\s*)\S+/gi, '$1***')
    .replace(/(authorization["']?\s*[=:]\s*)\S+/gi, '$1***')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || '智能体执行失败').slice(0, 600);
}

const newId = (): string => globalThis.crypto.randomUUID();

const resolveScriptStyle = (
  input: string | undefined,
  body: WorkshopProjectBody,
): string => {
  const requested = (input ?? '').trim();
  if (SCRIPT_STYLES.includes(requested)) return requested;
  const fallbackStyle = (body.style ?? '').trim();
  if (SCRIPT_STYLES.includes(fallbackStyle)) return fallbackStyle;
  const recommended = body.strategyPlan?.recommendedStyle;
  if (recommended && SCRIPT_STYLES.includes(recommended)) return recommended;
  return SCRIPT_STYLES[Math.floor(Math.random() * SCRIPT_STYLES.length)];
};

const resolveDuration = (input: number | undefined, fallback: number | undefined): number => {
  if (typeof input === 'number' && Number.isFinite(input)) return input;
  return typeof fallback === 'number' && VIDEO_DURATIONS.includes(fallback)
    ? fallback
    : DEFAULT_DURATION;
};

const scriptWordBudget = (duration: number): { min: number; max: number } => {
  const units = Math.max(1, Math.round(duration / 10));
  if (units <= 1) return { min: 25, max: 38 };
  const regularUnits = units - 1;
  return {
    min: regularUnits * 40 + 25,
    max: regularUnits * 55 + 38,
  };
};

const assertDuration = (duration: number): number => {
  if (!VIDEO_DURATIONS.includes(duration)) {
    throw new BadRequestException('请选择 30、40、50、60、70 或 80 秒视频时长');
  }
  return duration;
};

function normalizeEvidence(value: unknown): StrategyEvidence[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 24)
    .map((item) => {
      const row = asRecord(item);
      return {
        claim: textOf(row.claim, 2000),
        source: textOf(row.source, 300),
        quote: textOf(row.quote, 300),
        ...(textOf(row.referenceId, 80) ? { referenceId: textOf(row.referenceId, 80) } : {}),
        ...(textOf(row.evidenceId, 80) ? { evidenceId: textOf(row.evidenceId, 80) } : {}),
        ...(textOf(row.materialId, 80) ? { materialId: textOf(row.materialId, 80) } : {}),
        ...(textOf(row.materialVersion, 40) ? { materialVersion: textOf(row.materialVersion, 40) } : {}),
        ...(textOf(row.positionLabel, 120) ? { positionLabel: textOf(row.positionLabel, 120) } : {}),
      };
    })
    .filter((item) => Boolean(item.claim || item.quote));
}

function normalizeCoreMessageCoverage(value: unknown): StrategyCoreMessageCoverage[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 16).map((item) => {
    const row = asRecord(item);
    const expression = textOf(row.expression, 2000);
    const reason = textOf(row.reason, 1000);
    return {
      messageId: textOf(row.messageId, 80),
      ...(expression ? { expression } : {}),
      ...(reason ? { reason } : {}),
    };
  }).filter((item) => Boolean(item.messageId));
}

function parseRecommendedStyle(value: string): StrategyPlan['recommendedStyle'] {
  return value === '写实短剧' || value === '卡通剧情' || value === '长叙事'
    ? value
    : undefined;
}

function normalizeStrategyOption(value: unknown, index: number): StrategyOption {
  const row = asRecord(value);
  return {
    id: textOf(row.id, 80) || `strategy-${index + 1}`,
    name: textOf(row.name, 120) || `策略 ${index + 1}`,
    tagline: textOf(row.tagline, 600),
    audience: textOf(row.audience, 600),
    insight: textOf(row.insight, 2000),
    objective: textOf(row.objective, 2000),
    coreMessage: textOf(row.coreMessage, 1000),
    structure: stringList(row.structure, 8, 400),
    facts: stringList(row.facts, 12, 1000),
    boundaries: stringList(row.boundaries, 12, 1000),
    evidence: normalizeEvidence(row.evidence),
    bestFor: textOf(row.bestFor, 1000),
    coreMessageRefs: stringList(row.coreMessageRefs, 12, 300),
    patientQuestions: stringList(row.patientQuestions, 10, 300),
    referenceIds: stringList(row.referenceIds, 12, 80),
    answeredQuestionIds: stringList(row.answeredQuestionIds, 12, 80),
    coreMessageCoverage: normalizeCoreMessageCoverage(row.coreMessageCoverage),
    evidenceIds: stringList(row.evidenceIds, 24, 80),
    patientQuestionFocus: textOf(row.patientQuestionFocus, 600),
    whyAnswer: textOf(row.whyAnswer, 1200),
    knowledgeGap: textOf(row.knowledgeGap, 1200),
    storyScene: textOf(row.storyScene, 1200),
    prohibitedContent: stringList(row.prohibitedContent, 12, 300),
    takeaway: textOf(row.takeaway, 600),
  };
}

export function normalizeStrategyPlan(value: unknown): StrategyPlan {
  const row = asRecord(value);
  const rawOptions = Array.isArray(row.options) ? row.options : [];
  if (rawOptions.length < 2) {
    throw new BadRequestException('策略 Agent 未返回可选择的完整方案');
  }
  const options: StrategyOption[] = rawOptions
    .slice(0, 3)
    .map((item, index) => normalizeStrategyOption(item, index));
  const recommendedId = textOf(row.recommendedId, 80);
  const rawRecommendedStyle = textOf(row.recommendedStyle, 20);
  const recommendedStyle = parseRecommendedStyle(rawRecommendedStyle);
  const recommendedStyleReason = recommendedStyle
    ? textOf(row.recommendedStyleReason, 200)
    : '';
  return {
    options,
    recommendedId: options.some((option) => option.id === recommendedId)
      ? recommendedId
      : options[0].id,
    ...(recommendedStyle ? { recommendedStyle } : {}),
    ...(recommendedStyleReason ? { recommendedStyleReason } : {}),
    sourceSummary: textOf(row.sourceSummary, 4000),
    gaps: stringList(row.gaps, 12, 1000),
    generatedAt: now(),
  };
}

export function normalizeScriptPlan(
  value: unknown,
  style: string,
  targetDuration = DEFAULT_DURATION,
): ScriptPlan {
  const row = asRecord(value);
  const rawScenes = Array.isArray(row.scenes) ? row.scenes : [];
  if (!rawScenes.length) {
    throw new BadRequestException('剧本 Agent 未返回完整的分场剧本');
  }
  const rawBible = Array.isArray(row.characterBible) ? row.characterBible : [];
  const scenes: ScriptScene[] = rawScenes.slice(0, 20).map((item, index) => {
    const scene = asRecord(item);
    const rawDialogue = Array.isArray(scene.dialogue) ? scene.dialogue : [];
    const dialogue: DialogueLine[] = rawDialogue
      .slice(0, 30)
      .map((line) => {
        const row2 = asRecord(line);
        return {
          speaker: textOf(row2.speaker, 80) || '旁白',
          line: textOf(row2.line, 1500),
          emotion: textOf(row2.emotion, 300),
        };
      })
      .filter((line) => Boolean(line.line));
    return {
      id: textOf(scene.id, 80) || `scene-${index + 1}`,
      title: textOf(scene.title, 160) || `第 ${index + 1} 场`,
      duration: Math.max(4, Math.min(60, Math.round(Number(scene.duration) || 10))),
      setting: textOf(scene.setting, 1000),
      purpose: textOf(scene.purpose, 1000),
      action: textOf(scene.action, 5000),
      dialogue,
      narration: textOf(scene.narration, 3000),
      visualNotes: textOf(scene.visualNotes, 3000),
      factRefs: stringList(scene.factRefs, 12, 600),
    };
  });

  const plan: ScriptPlan = {
    title: textOf(row.title, 120) || '患教科普剧本',
    style,
    logline: textOf(row.logline, 1000),
    synopsis: textOf(row.synopsis, 5000),
    audienceTakeaway: textOf(row.audienceTakeaway, 2000),
    characterBible: rawBible.slice(0, 12).map((item, index) => {
      const character = asRecord(item);
      return {
        id: textOf(character.id, 80) || `character-${index + 1}`,
        name: textOf(character.name, 80) || `角色${index + 1}`,
        role: textOf(character.role, 300),
        profile: textOf(character.profile, 1500),
        voice: textOf(character.voice, 500),
      };
    }),
    scenes,
    medicalBoundaries: stringList(row.medicalBoundaries, 20, 1000),
    verificationItems: stringList(row.verificationItems, 20, 1000),
    verificationConfirmed: [],
    generatedAt: now(),
  };

  const totalDuration = plan.scenes.reduce((sum, scene) => sum + scene.duration, 0);
  if (!plan.scenes.some((scene) => scene.dialogue.length || scene.narration)) {
    throw new BadRequestException('剧本 Agent 返回的剧本缺少对白或旁白');
  }
  if (
    totalDuration < Math.max(15, targetDuration * 0.5) ||
    totalDuration > targetDuration * 1.5
  ) {
    plan.verificationItems.unshift(
      `当前分场总时长约 ${totalDuration} 秒，与目标 ${targetDuration} 秒有偏差，请制作前调整。`,
    );
  }
  return plan;
}

export function normalizeStoryboardPlan(value: unknown, duration: number): StoryboardPlan {
  const row = asRecord(value);
  const shotCount = duration / 10;
  const rawShots = Array.isArray(row.shots) ? row.shots : [];
  if (rawShots.length !== shotCount) {
    throw new BadRequestException(
      `分镜 Agent 应返回 ${shotCount} 个镜头，实际返回 ${rawShots.length} 个`,
    );
  }
  const shots: StoryboardShot[] = rawShots.map((item, index) => {
    const shot = asRecord(item);
    const rawImagePrompt = textOf(shot.imagePrompt, 12000);
    const videoPrompt = textOf(shot.videoPrompt, 12000);
    const dialogue = linesOf(shot.dialogue, 4000);
    if (!rawImagePrompt || !videoPrompt || !dialogue) {
      throw new BadRequestException(
        `第 ${index + 1} 个镜头缺少图片提示词、视频提示词或对白`,
      );
    }
    const transitionIn =
      textOf(shot.transitionIn, 1200) || (index === 0 ? '从黑场柔和淡入' : '承接上一镜头动作匹配切入');
    const transitionOut =
      textOf(shot.transitionOut, 1200) ||
      (index === rawShots.length - 1
        ? '画面缓慢淡出并停留安全提示'
        : '以主体动作或视线方向匹配切向下一镜头');
    const imagePrompt = withNonRealRule(rawImagePrompt, 12000);
    return {
      id: textOf(shot.id, 80) || `shot-${index + 1}`,
      title: textOf(shot.title, 120) || `镜头 ${index + 1}`,
      duration: 10,
      scenePurpose: textOf(shot.scenePurpose, 1500),
      visual: textOf(shot.visual, 8000) || imagePrompt,
      imagePrompt,
      videoPrompt: `入场转场：${transitionIn}\n${videoPrompt}\n出场转场：${transitionOut}`.slice(
        0,
        12000,
      ),
      dialogue,
      evidence: linesOf(shot.evidence, 6000) || '待核对资料来源',
      continuity: textOf(shot.continuity, 2000),
      transitionIn,
      transitionOut,
    };
  });
  return {
    title: textOf(row.title, 160) || '科普视频分镜',
    duration,
    shotDuration: 10,
    shotCount,
    characterPrompt: withNonRealRule(row.characterPrompt, 8000),
    visualStyle: withNonRealRule(row.visualStyle, 3000),
    continuityGuide: textOf(row.continuityGuide, 5000),
    shots,
    generatedAt: now(),
  };
}

function clipsFromShots(shots: StoryboardShot[]): Clip[] {
  return shots.map((shot, index) => ({
    id: newId(),
    title: shot.title || `第 ${index + 1} 段`,
    duration: clampShotDuration(shot.duration),
    visual: shot.visual,
    prompt: shot.imagePrompt,
    imagePrompt: shot.imagePrompt,
    videoPrompt: shot.videoPrompt,
    transitionIn: shot.transitionIn,
    transitionOut: shot.transitionOut,
    dialogue: shot.dialogue,
    evidence: shot.evidence,
    state: 'planned',
    image: null,
    video: null,
    taskId: null,
    error: null,
  }));
}

@Injectable()
export class WorkshopAgentsService {
  private readonly logger = new Logger(WorkshopAgentsService.name);
  private readonly agentTaskExecutions = new Map<string, TaskExecution>();

  constructor(
    private readonly store: WorkshopStore,
    private readonly providers: WorkshopProvidersService,
    private readonly materials: WorkshopMaterialsService,
    private readonly tasks: WorkshopTaskService,
    private readonly preparation: WorkshopPreparationService,
  ) {}

  // ---------------------------------------------------------------- 公开方法

  async generateStrategies(
    userId: string,
    projectId: string,
    requirement: string,
  ): Promise<{ queued: true }> {
    const body = await this.store.get(userId, projectId);
    if (body.status === 'running') {
      throw new ConflictException('项目正在执行，请先暂停或等待完成');
    }
    this.preparation.assertStrategyReady(body);
    await this.assertStrategyInput(projectId, body, requirement);
    const prep = body.preparation ? normalizePreparation(body.preparation) : null;
    const taskId = await this.tasks.enqueue(userId, projectId, 'strategy', {
      requirement,
      ...(prep
        ? {
            preparationVersion: prep.preparationVersion || 1,
            preparationInputHash: preparationInputHash(prep),
          }
        : {}),
    });
    void this.runTask(taskId, userId, projectId, 'draft', (ctx) =>
      this.executeStrategy(userId, projectId, requirement, ctx),
    );
    return { queued: true };
  }

  async selectStrategy(
    userId: string,
    projectId: string,
    strategyId: string,
  ): Promise<WorkshopProjectBody> {
    const { body } = await this.store.update(userId, projectId, (current) => {
      if (current.strategyPlan?.preparationOutdated) {
        throw new BadRequestException('创作准备已更新，请完成预审并重新生成患教策略后再选择');
      }
      const option = current.strategyPlan?.options?.find((item) => item.id === strategyId);
      if (!option) throw new BadRequestException('请选择有效的患教策略');
      const previousId = current.selectedStrategyId;
      if (previousId !== option.id) {
        if (this.hasStrategyDownstream(current)) {
          throw new ConflictException(
            '当前工作流已基于现有患教策略生成后续内容，切换策略会清空剧本、分镜、图片/视频和成片；为避免丢失成果，请先保留现有工作流，或新建工作流后再选择其他策略。',
          );
        }
        current.selectedStrategyId = option.id;
        this.clearDownstream(current);
      }
      current.raw.strategy = JSON.stringify(
        {
          selected: option,
          sourceSummary: current.strategyPlan?.sourceSummary ?? '',
          gaps: current.strategyPlan?.gaps ?? [],
        },
        null,
        2,
      );
      recordEvent(current, `已选择患教策略：${option.name}`, 'success');
      return option;
    });
    return body;
  }

  async generateScript(
    userId: string,
    projectId: string,
    input: { style?: string; direction?: string },
  ): Promise<{ queued: true }> {
    const body = await this.store.get(userId, projectId);
    const style = resolveScriptStyle(input?.style, body);
    this.assertScriptInput(body, style);
    const taskId = await this.tasks.enqueue(userId, projectId, 'script', {
      style,
      direction: input?.direction ?? '',
    });
    void this.runTask(taskId, userId, projectId, 'draft', (ctx) =>
      this.executeScript(userId, projectId, { style, direction: input?.direction }, ctx),
    );
    return { queued: true };
  }

  async generateStoryboard(
    userId: string,
    projectId: string,
    input: { duration?: number; direction?: string },
  ): Promise<{ queued: true }> {
    const body = await this.store.get(userId, projectId);
    const duration = assertDuration(resolveDuration(input?.duration, body.duration));
    if (!body.scriptPlan?.scenes?.length) {
      throw new BadRequestException('请先生成科普剧本');
    }
    const taskId = await this.tasks.enqueue(userId, projectId, 'storyboard', {
      duration,
      direction: input?.direction ?? '',
    });
    void this.runTask(taskId, userId, projectId, 'ready', (ctx) =>
      this.executeStoryboard(userId, projectId, { duration, direction: input?.direction }, ctx),
    );
    return { queued: true };
  }

  async runStrategy(userId: string, projectId: string, requirement: string): Promise<void> {
    await this.executeStrategy(userId, projectId, requirement, null);
  }

  async runScript(
    userId: string,
    projectId: string,
    input: { style?: string; direction?: string },
  ): Promise<void> {
    const body = await this.store.get(userId, projectId);
    const style = resolveScriptStyle(input?.style, body);
    this.assertScriptInput(body, style);
    await this.executeScript(userId, projectId, { style, direction: input?.direction }, null);
  }

  async runStoryboard(
    userId: string,
    projectId: string,
    input: { duration?: number; direction?: string },
  ): Promise<void> {
    const body = await this.store.get(userId, projectId);
    const duration = assertDuration(resolveDuration(input?.duration, body.duration));
    if (!body.scriptPlan?.scenes?.length) {
      throw new BadRequestException('请先生成科普剧本');
    }
    await this.executeStoryboard(userId, projectId, { duration, direction: input?.direction }, null);
  }

  // ------------------------------------------------------------ 执行体（策略）

  private async executeStrategy(
    userId: string,
    projectId: string,
    requirement: string,
    ctx: AgentRunContext | null,
  ): Promise<void> {
    try {
      const initial = await this.store.get(userId, projectId);
      this.preparation.assertStrategyReady(initial);
      const boundPrep = initial.preparation ? normalizePreparation(initial.preparation) : null;
      const boundVersion = boundPrep ? boundPrep.preparationVersion || 1 : undefined;
      const boundInputHash = boundPrep ? preparationInputHash(boundPrep) : undefined;
      const body = await this.markRunning(
        userId,
        projectId,
        'strategy',
        ctx?.taskId ?? null,
        '患教策略 Agent 开始分析资料',
        (current) => {
          current.strategyPlan = null;
        },
      );
      await ctx?.ensureActive();
      await ctx?.progress('strategy', 15);

      const structuredInput = body.preparation ? this.buildStrategyInput(body) : null;
      const context = structuredInput ? '' : await this.composeContext(body, projectId, requirement);
      const live = this.providers.capabilities().text;
      if (!structuredInput && !context.trim() && live) {
        throw new BadRequestException(
          '尚未提取到可分析的文字资料，请上传 PDF、Word、Markdown、文本或包含这些文件的 ZIP',
        );
      }

      let plan: StrategyPlan;
      let mock = false;
      if (!live) {
        plan = this.mockStrategyPlan(body, requirement, structuredInput);
        mock = true;
      } else {
        await ctx?.progress('strategy', 45);
        const turns: ChatTurn[] = structuredInput
          ? [
              { role: 'system', content: STRATEGY_SYSTEM_PROMPT },
              { role: 'user', content: JSON.stringify(structuredInput) },
            ]
          : [
              { role: 'system', content: STRATEGY_SYSTEM_PROMPT },
              {
                role: 'user',
                content: JSON.stringify({
                  project: {
                    title: body.title,
                    requirement: requirement.trim() || body.brief,
                    audience: body.audience,
                    style: body.style,
                    duration: body.duration,
                  },
                  preparation: this.strategyPromptInput(body),
                  materials: context,
                }),
              },
            ];
        const result = await this.callModel<unknown>(turns, {
          temperature: 0.25,
          maxTokens: 12000,
          timeoutMs: 900000,
        }, '患教策略模型', ctx);
        plan = normalizeStrategyPlan(result);
      }
      if (structuredInput) {
        this.applyStrategyLinks(plan, structuredInput);
        plan.input = structuredInput;
        plan.generatedWithPreparationVersion = structuredInput.preparationVersion;
        plan.preparationOutdated = false;
      }
      this.ensureStrategyBrandProhibition(plan);
      if (body.preparation) {
        plan.preparation = this.strategySnapshot(body, structuredInput);
      }

      await ctx?.ensureActive();
      await ctx?.progress('strategy', 85);

      await this.store.update(userId, projectId, (current) => {
        if (boundVersion !== undefined) {
          const latestPrep = normalizePreparation(current.preparation);
          if (
            latestPrep.preparationVersion !== boundVersion ||
            preparationInputHash(latestPrep) !== boundInputHash
          ) {
            current.status = 'draft';
            current.phase = 'preparation';
            current.error = null;
            recordEvent(
              current,
              `旧策略任务（准备版本 v${boundVersion}）结果已丢弃：创作准备已更新至 v${latestPrep.preparationVersion}，请完成预审后重新生成策略`,
              'warning',
            );
            return null;
          }
        }
        current.strategyPlan = plan;
        if (!current.titleManual && looksAutoTitle(current.title, current.brief)) {
          const selected = plan.options.find(
            (option) => option.id === current.selectedStrategyId,
          );
          const recommended = plan.options.find(
            (option) => option.id === plan.recommendedId,
          );
          const autoTitle = this.cleanAutoTitle(
            selected?.name,
            recommended?.name,
            plan.options[0]?.name,
          );
          if (autoTitle) current.title = autoTitle;
        }
        current.raw.strategy = JSON.stringify(mock ? { mock: true, ...plan } : plan, null, 2);
        current.phase = 'strategy';
        current.status = 'draft';
        this.pushMessage(
          current,
          `我已基于现有资料生成 ${plan.options.length} 套患教策略。请先比较并选择一套，` +
            '后续剧情和脚本会以它为准。',
        );
        if (mock) recordEvent(current, MOCK_NOTICE, 'warning');
        recordEvent(current, '患教策略已生成，等待选择', 'success');
        return null;
      });
    } catch (error) {
      if (error instanceof AgentCancelledError) throw error;
      await this.fail(userId, projectId, error);
      throw error;
    }
  }

  // ------------------------------------------------------------ 执行体（剧本）

  private async executeScript(
    userId: string,
    projectId: string,
    input: { style: string; direction?: string },
    ctx: AgentRunContext | null,
  ): Promise<void> {
    try {
      const style = input.style;
      const body = await this.markRunning(
        userId,
        projectId,
        'script',
        ctx?.taskId ?? null,
        `科普剧本 Agent 开始创作：${style}`,
        (current) => {
          current.style = style;
          current.scriptPlan = null;
          this.clearStoryboard(current);
        },
      );
      await ctx?.ensureActive();
      await ctx?.progress('script', 15);

      const selected = this.selectedStrategy(body);
      if (!selected) throw new BadRequestException('请先选择一套患教策略');
      const live = this.providers.capabilities().text;

      let plan: ScriptPlan;
      let mock = false;
      if (!live) {
        plan = this.mockScriptPlan(body, style, selected);
        mock = true;
      } else {
        await ctx?.progress('script', 45);
        const styleGuide = SCRIPT_STYLE_GUIDE[style] ?? SCRIPT_STYLE_GUIDE['写实短剧'];
        const wordBudget = scriptWordBudget(body.duration);
        const systemPrompt =
          '你是科普剧本 Agent。把用户确认的患教策略写成可拍摄、可配音的患者教育剧本，不重新制定策略。\n\n' +
          '一、医学事实与合规边界\n' +
          '医学事实与科普观点以输入策略的 facts、evidence、boundaries 以及 coreArticleExcerpts 原文为依据；' +
          'coreArticleExcerpts 可用于保留生活化细节与原文科普观点，但涉及疾病、药品、疗效、剂量、适应症或安全结论时，' +
          '必须与策略 evidence、医学边界一致，不得凭模型记忆补充，也不得把 gaps 写成事实；证据不足的表达放入 verificationItems。' +
          '不得诊断、替代医生决策、鼓励自行停换药或作绝对疗效承诺。关键医学表达在 factRefs 中标出对应 claim 或 source。' +
          '语言面向普通患者，不恐吓、不污名化、不伪造案例。\n' +
          '必须继承 confirmedPreparation 中已确认的核心传播信息、医学边界、禁止涉及内容、投放渠道与患者问题，不得改写或弱化医学边界；' +
          'confirmedPreparation.patientQuestions 仅代表患者关注，不是医学证据，不得写入 factRefs、evidence 或据此新增医学结论；' +
          'confirmedPreparation.patientInsight 仅用于把握患者认知缺口与表达切入，不是医学证据，不得写入 factRefs、evidence 或据此新增医学结论；' +
          '不得把 coreInfo.internalCommunicationGoal 直接写成患者台词或新增医学事实，只能使用 coreInfo.patientEducationMessage 与已确认证据。\n\n' +
          '二、患者端去品牌化红线（强制）\n' +
          '剧本 JSON 中所有面向患者的字段——title、logline、synopsis、audienceTakeaway、characterBible（name、role、profile、voice）、' +
          'scenes[].title / setting / action / dialogue / narration / visualNotes——全部严禁出现具体药品通用名、商品名、品牌名' +
          '（如示例成分、示例成分片、示例产品、示例品牌及任何竞品名）、任何企业/药企名称（如示例机构、示例机构等），' +
          '也严禁出现“自主研发 / 自研 / 国内首个自主研发 / 1类创新药 / 一类创新药 / 批准文号 / 国药准字 / 药业集团 / 药业”等指向特定厂商或产品的商业表述。' +
          'visualNotes（画面角标、信息卡、片尾提示）同样严禁写药名、品牌名、公司名或批准文号，只能写通用科普提示或免责提示。\n' +
          '剧中谈及治疗选择时，统一使用“新型助眠处方药”“能帮大脑调低过度觉醒开关的助眠处方药”等自然好读的通用表述 + 可合规传达的宣传点特点自然衔接，' +
          '生僻专业全称（如“拮抗剂”“苯二氮䓬”“药代动力学”）仅保留在 factRefs 内部证据中，不得进入 dialogue / narration；' +
          '并守住“普通处方药，需医生评估、遵医嘱使用”的边界；不得建议自行购买或自行用药。' +
          '像“能帮大脑调低过度觉醒开关的新型助眠处方药”“普通处方药，需医生评估、遵医嘱使用”“关注夜间助眠和白天清醒”等表述仅是必须守住的语义要点，' +
          '绝不允许把提示词里的合规模板句原封不动塞进角色嘴里；必须像真人聊天一样拆碎、融入语境自然说出。' +
          '若 coreArticleExcerpts 或策略资料中出现药名、品牌名、企业名或商业自研表述，' +
          '不得直接抄入任何面向患者的字段，只能提炼为药物类别、机制特点或生活化场景。\n' +
          '仅 factRefs 保留内部证据 ID 追溯；不得因去品牌化删除或改写 factRefs 中的内部证据关联。\n\n' +
          '三、核心科普文章主叙事素材\n' +
          'coreArticleExcerpts 是用户上传/提供的核心科普文章原文摘要，是本次剧本的主叙事主线与主要科普依据：' +
          '在不违背已选策略、医学事实边界与合规要求的前提下，优先保留其中的生活化细节、人物故事、实验场景与金句' +
          '（如“冬至夜”“午间20分钟”“分期还睡眠债”等），转化为自然画面、对白或旁白，避免经策略二手转述后叙事温度流失；' +
          '策略用于确定切入问题、结构与医学边界，系统产品知识库仅用于产品医学事实与循证校准，不得喧宾夺主；' +
          '不得新增原文与策略之外的医学事实。\n\n' +
          '四、前 3 秒强钩子与四步强因果链（硬性）\n' +
          '第 1 场开场前 3 秒（前 15–20 字）严禁慢热铺垫天气、日期、起床日常或平淡背景；' +
          '必须用反常识冲击、痛点直击、悬念提问或强数据反差瞬间抓住注意力，先把观众留住再展开场景与故事。\n' +
          '全片必须按 4 步强因果链推进，相邻场次之间必须有显性的问题/因果承接，绝不跳跃：' +
          '① 前 3 秒抛反常识/痛点冲突；' +
          '② 讲透底层原因（把实验数据、医学机制翻译成生活类比，让外行秒懂）；' +
          '③ 给清晰破局路径（先给可落地的自评/作息行动，再自然顺滑引出长期失眠的医学机制与新型处方药类别特点，严禁生硬转折）；' +
          '④ 金句收尾 + 处方药遵医嘱边界。\n\n' +
          `五、风格要求（${style}）\n${styleGuide}\n\n` +
          '六、配音语速与字数硬约束（必须逐字估算后自检）\n' +
          '常规镜每 10 秒口播（对白 + 旁白合计，不含角色名、动作与场景描述）控制在 40–55 字，语速自然轻快、留出说话停顿与口语呼吸空间，不硬塞顿号名词短语；' +
          '最后一镜（收尾 10 秒）口播总字数收紧为 25–38 字，最多 1–2 句短句（优先单人温情收束，或 1 句极短回应 + 1 句核心收尾）；8.5–10s 强制留出 1–1.5 秒画面与环境音自然收束留白（如关门、熄灯、安稳入睡），严禁最后 2 秒连塞双句赶嘴抢拍或撞尾截断；' +
          `本片 ${body.duration} 秒，全片口播总字数控制在 ${wordBudget.min}–${wordBudget.max} 字（常规镜 40–55 字/10 秒，最后一镜 25–38 字）；` +
          '单句对白/旁白仍保持简短口语、好断句，避免长难句，长信息拆成短句但不得增加总字数。' +
          'characterBible[].voice 必须明确标注“语速轻快清晰、节奏紧凑”。' +
          '所有对白与旁白都要能在对应时长内自然紧凑说完，为下游配音留出停顿，不赶嘴、不截断；写完请按场核对并压缩或补足至预算区间。\n\n' +
          '七、分场时长对齐\n' +
          '每场 duration 必须是 10 或 20 秒，禁止 8、12、14 等非 10 秒网格值；各场 duration 之和必须严格等于 ' +
          `targetDuration（${body.duration} 秒）；60 秒对应 4–6 场，其他时长同样只使用 10 或 20 秒一场安排。\n\n` +
          '八、口语化医学转译与 AI 配音友好口播规范（强制）\n' +
          '医生、主角或旁白的口播必须把产品身份、药代特点与医学信息转译为自然克制的患者口语，结合对话语境解释；' +
          '严禁在口播中或 visualNotes 中出现具体药品名、品牌名、企业名、批准文号、1类创新药或“某药业集团自主研发的1类创新药，也是国内首个自主研发的……”这类市场部书面通稿或宣传口号。' +
          '需要表达治疗选择时，只能用去品牌化的通用药物类别与可合规传达的宣传点特点（口播时按防吞字规则拆成“新型的助眠药”“医生开的助眠处方药”“帮大脑松一松的助眠药”等 2–4 字短词 + 自然停顿，不得整串硬念“新型助眠处方药”），并保留“普通处方药，需医生评估、按医生嘱咐使用”的边界。' +
          '如需呈现免责提示，可写入 visualNotes（画面角标/信息卡/片尾提示）；完整正式药品名称、品牌名、企业名与批准文号均不得出现在任何面向患者的字段中。' +
          '口播中的产品提及须服从已选策略与医学边界，不得新增适应症、疗效或安全性结论。\n' +
          'AI 配音友好口播规范（硬性，适用于全部 dialogue 与 narration）：\n' +
          '- 面向患者朗读的台词禁止硬念“拮抗剂”“苯二氮䓬”“药代动力学”等容易被 AI 语音读错的生僻专业词；涉及 DORA 类药物机制时，优先转译为自然好读、AI 不会读错且准确传达核心宣传点的大白话（语义要点如“能帮大脑调低过度觉醒开关的助眠药”“这类新型的助眠药吸收快、代谢快，体内不易蓄积，关注夜间助眠和白天清醒”；口播必须按防吞字规则拆成短词，不得整串硬念 6 字以上复合名词）；生僻专业全称仅保留在 factRefs 或内部证据中，不得进入 dialogue / narration。\n' +
          '- 选词高频自然防口误：优先用高频短口语（如用“复诊”替代“随访”、用“一晚见效/一次补齐”替代“一晚定输赢”），避免拗口成语与生僻四字词，确保一次配音零错字、零口误；写完逐句默读检查，替换所有易误读词。\n' +
          '- 避开 AI 配音易错词（高危替换表，逐句检查）：避免直接口播“睡眠惰性”“惰性”（AI 语音易误读为“猪性”）→ 改用“刚醒发懵”“醒后犯迷糊”“睡太久起床犯困”；“遵医嘱”等连读易糊短语 → 改用“按医生嘱咐”“听医生安排”“按医生指导”；“硬扛”（易误读为“硬航”）→ 改用“硬撑”“硬熬”“硬顶”；“着凉”→ 改用“受凉”；专业术语仅保留在 factRefs 或内部证据中。\n' +
          '- 防吞字长复合名词（硬性）：严禁 6 字及以上无停顿的连续长定语复合名词（例如“新型助眠处方药”7 字连读在实测中吞掉“助”字，读成“新型眠处方药”）；必须拆成 2–4 字高频短词 + 自然逗号停顿（如“新型的助眠药”“医生开的助眠处方药”“帮大脑松一松的助眠药”），确保 AI 配音逐字清晰、不吞字。\n' +
          '- 合规模板句只是语义要点，不得原样照念：像“能帮大脑调低过度觉醒开关的新型助眠处方药”“普通处方药，需医生评估、遵医嘱使用”“关注夜间助眠和白天清醒”等只是必须守住的语义要点，绝不允许把提示词里的合规模板句原封不动塞进角色嘴里；必须按角色身份和当前场景拆碎、融入前因后果，像真人聊天一样自然说出，且不得改变原有医学边界。\n\n' +
          '去 AI 味 / 说人话强规范（强制，适用于全部 dialogue 与 narration）：\n' +
          '- 严禁 5 类典型 AI 味表达：① PPT 顿号列举体（如“午睡太久、药物残留、个人感受，分开看”）；② 论文摘要体（如“研究提示次日残留更弱”“临床数据显示”）；③ 说明书免责硬读体（如“别操作危险机械”“普通处方药遵医嘱”）；④ AI 客服/说教腔（如“别急着认输！先听我说”“其实很简单”“记住这三点”）；⑤ 四字标语口号体（如“夜里睡好，白天清醒，别拿困倦硬开车”）。\n' +
          '- 要求对白有真实人的呼吸感、情绪反应与接话动作，允许适度使用自然口语连接词和轻语气词（呀 / 嘛 / 咱 / 真别 / 其实 / 你看），患者带真实吐槽与困惑，科普搭档或医生像靠谱朋友或接地气门诊医生聊天，不端着、不念稿；不得用语气词堆砌或低俗化表达。\n' +
          '- 正反改写范例（必须按此口径改写，不能只换同义词）：\n' +
          '  反例 1：午睡太久、药物残留、个人感受，分开看。 → 正例 1：先别一股脑怪药呀，有时候是中午睡过头越睡越懵，也可能是昨晚药还没散干净，咱得一件件分清楚。\n' +
          '  反例 2：有些新型助眠处方药能帮大脑调低过度觉醒开关。 → 正例 2：现在有些新机制的助眠药，不是把人强行放倒，而是帮绷太紧的大脑把劲儿松下来。\n' +
          '  反例 3：还困、头晕、注意力差，别开车、别操作危险机械，及时复诊；普通处方药遵医嘱。 → 正例 3：要是第二天还是发沉犯迷糊，千万别硬撑着开车，找医生调一调，处方药怎么吃听医生的最稳当。\n\n' +
          '九、输出格式\n' +
          '分场总时长严格等于目标时长，每场给整数秒数；对白可直接表演，旁白不重复对白；保留人物一致性说明。' +
          '只输出JSON：title、logline、synopsis、audienceTakeaway、' +
          'characterBible[{id,name,role,profile,voice（须明确标注“语速轻快清晰、节奏紧凑”）}]、' +
          'scenes[{id,title,duration,setting,purpose,action,dialogue[{speaker,line,emotion}],' +
          'narration,visualNotes,factRefs[]}]、medicalBoundaries[]、verificationItems[]。';
        const turns: ChatTurn[] = [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: JSON.stringify({
              project: {
                title: deriveProjectTitle(body),
                audience: body.audience,
                requirement: body.brief,
                style,
                targetDuration: body.duration,
                ratio: body.ratio,
              },
              selectedStrategy: selected,
              sourceSummary: body.strategyPlan?.sourceSummary ?? '',
              unresolvedGaps: body.strategyPlan?.gaps ?? [],
              coreArticleExcerpts: this.scriptCoreArticleExcerpts(body),
              confirmedPreparation: this.downstreamPreparation(body),
              additionalDirection: textOf(input.direction, 4000),
            }),
          },
        ];
        const result = await this.callModel<unknown>(
          turns,
          { temperature: 0.62, maxTokens: 14000, timeoutMs: 900000 },
          '科普剧本模型',
          ctx,
        );
        plan = normalizeScriptPlan(result, style, body.duration);
      }

      await ctx?.ensureActive();
      await ctx?.progress('script', 85);

      await this.store.update(userId, projectId, (current) => {
        current.scriptPlan = plan;
        if (!current.titleManual && looksAutoTitle(current.title, current.brief)) {
          const autoTitle = this.cleanAutoTitle(plan.title);
          if (autoTitle) current.title = autoTitle;
        }
        current.raw.script = JSON.stringify(mock ? { mock: true, ...plan } : plan, null, 2);
        current.phase = 'script';
        current.status = 'draft';
        this.pushMessage(
          current,
          `已按“${style}”生成科普剧本《${plan.title}》。请先审阅人物、分场、对白与待核实项，` +
            '再进入分镜制作。',
        );
        if (mock) recordEvent(current, MOCK_NOTICE, 'warning');
        recordEvent(current, `科普剧本已生成：${plan.title}`, 'success');
        return null;
      });
    } catch (error) {
      if (error instanceof AgentCancelledError) throw error;
      await this.fail(userId, projectId, error);
      throw error;
    }
  }

  // ------------------------------------------------------------ 执行体（分镜）

  private async executeStoryboard(
    userId: string,
    projectId: string,
    input: { duration: number; direction?: string },
    ctx: AgentRunContext | null,
  ): Promise<void> {
    try {
      const duration = assertDuration(input.duration);
      const body = await this.markRunning(
        userId,
        projectId,
        'storyboard',
        ctx?.taskId ?? null,
        `分镜 Agent 开始生成 ${duration} 秒分镜`,
        (current) => {
          current.duration = duration;
          current.storyboardPlan = null;
          delete current.raw.storyboard;
        },
      );
      await ctx?.ensureActive();
      await ctx?.progress('storyboard', 15);

      if (!body.scriptPlan?.scenes?.length) {
        throw new BadRequestException('请先生成科普剧本');
      }
      const live = this.providers.capabilities().text;
      const shotCount = duration / 10;

      let plan: StoryboardPlan;
      let mock = false;
      if (!live) {
        plan = this.mockStoryboardPlan(body, duration);
        mock = true;
      } else {
        await ctx?.progress('storyboard', 45);
        const selected = this.selectedStrategy(body);
        const style = body.scriptPlan?.style || body.style || '写实短剧';
        const turns: ChatTurn[] = [
          { role: 'system', content: STORYBOARD_SYSTEM_PROMPT(duration, shotCount, style) },
          {
            role: 'user',
            content: JSON.stringify({
              project: {
                title: deriveProjectTitle(body),
                audience: body.audience,
                style,
                ratio: body.ratio,
                duration,
              },
              script: body.scriptPlan,
              selectedStrategy: selected,
              confirmedPreparation: this.downstreamPreparation(body),
              additionalDirection: textOf(input.direction, 4000),
            }),
          },
        ];
        const result = await this.callModel<unknown>(
          turns,
          { temperature: 0.35, maxTokens: 16000, timeoutMs: 900000 },
          '分镜模型',
          ctx,
        );
        plan = normalizeStoryboardPlan(result, duration);
      }

      await ctx?.ensureActive();
      await ctx?.progress('storyboard', 85);

      const clips = clipsFromShots(plan.shots);
      await this.store.update(userId, projectId, (current) => {
        invalidate(current);
        current.duration = duration;
        current.storyboardPlan = plan;
        current.raw.storyboard = JSON.stringify(mock ? { mock: true, ...plan } : plan, null, 2);
        current.clips = clips;
        current.characterPrompt = plan.characterPrompt ?? '';
        current.characterImage = null;
        current.phase = 'storyboard';
        if (current.status !== 'running') current.status = 'ready';
        this.pushMessage(
          current,
          `已生成 ${duration} 秒分镜，共 ${plan.shotCount} 个 10 秒镜头；` +
            '每个镜头均包含视频提示词和参考图片提示词。',
        );
        if (mock) recordEvent(current, MOCK_NOTICE, 'warning');
        recordEvent(
          current,
          `${duration} 秒分镜已生成，共 ${plan.shotCount} 个镜头`,
          'success',
        );
        return null;
      });
    } catch (error) {
      if (error instanceof AgentCancelledError) throw error;
      await this.fail(userId, projectId, error);
      throw error;
    }
  }

  // ------------------------------------------------------------------ 任务壳

  private async runTask(
    taskId: string,
    userId: string,
    projectId: string,
    finalStatus: string,
    worker: (ctx: AgentRunContext) => Promise<void>,
  ): Promise<void> {
    try {
      const claimed = await this.tasks.claim(taskId);
      if (!claimed) return;
      const execution: TaskExecution = { taskId, attempt: claimed.attempts };
      this.agentTaskExecutions.set(taskId, execution);
      const ctx: AgentRunContext = {
        taskId,
        execution,
        progress: async (phase: string, progress: number): Promise<void> => {
          const renewed = await this.tasks.heartbeat(taskId, undefined, execution);
          if (renewed === false) throw new TaskExecutionLostError('智能体任务租约已失效或被接管');
          const progressed = await this.tasks.setProgress(
            taskId,
            phase,
            progress,
            undefined,
            execution,
          );
          if (progressed === false) throw new TaskExecutionLostError('智能体任务进度回写失败，已失去执行权');
        },
        ensureActive: async (): Promise<void> => {
          if (await this.tasks.isCancelled(taskId, execution)) throw new AgentCancelledError();
          const current = await this.store.get(userId, projectId);
          if (current.status !== 'running') throw new AgentCancelledError();
        },
      };
      await worker(ctx);
      const marked = await this.tasks.markDone(taskId, execution);
      if (marked === false) throw new TaskExecutionLostError('智能体任务完成前已失去执行权');
      await this.store.update(userId, projectId, (body) => {
        if (body.status === 'running') body.status = finalStatus;
        return null;
      });
    } catch (error) {
      if (error instanceof TaskExecutionLostError) {
        this.logger.warn(`智能体任务 ${taskId} 已失去执行权，旧执行者停止回写`);
        return;
      }
      if (error instanceof AgentCancelledError) {
        this.logger.warn(`智能体任务 ${taskId} 已暂停，停止后续阶段`);
        return;
      }
      const message = safeError(error);
      this.logger.error(`智能体任务 ${taskId} 执行失败：${message}`);
      try {
        const execution = this.agentTaskExecutions.get(taskId);
        await this.tasks.markFailed(taskId, message, execution);
      } catch (markError) {
        this.logger.error(
          `标记任务失败状态出错：${safeError(markError)}`,
          markError instanceof Error ? markError.stack : undefined,
        );
      }
    } finally {
      this.agentTaskExecutions.delete(taskId);
    }
  }

  private async markRunning(
    userId: string,
    projectId: string,
    phase: string,
    taskId: string | null,
    message: string,
    reset: (body: WorkshopProjectBody) => void,
  ): Promise<WorkshopProjectBody> {
    const { body } = await this.store.update(userId, projectId, (current) => {
      current.status = 'running';
      current.phase = phase;
      current.error = null;
      if (taskId) {
        current.task = {
          id: taskId,
          kind: phase,
          regenerate: false,
          startedAt: now(),
        };
      }
      reset(current);
      recordEvent(current, message);
      return null;
    });
    return body;
  }

  private async fail(userId: string, projectId: string, error: unknown): Promise<void> {
    const message = safeError(error);
    this.logger.error(
      `智能体执行失败：${message}`,
      error instanceof Error ? error.stack : undefined,
    );
    try {
      await this.store.update(userId, projectId, (body) => {
        body.status = 'failed';
        body.error = message;
        recordEvent(body, message, 'error');
        return null;
      });
    } catch (updateError) {
      this.logger.error(`写入失败状态出错：${safeError(updateError)}`);
    }
  }

  // ------------------------------------------------------------------ 工具

  private async assertStrategyInput(
    projectId: string,
    body: WorkshopProjectBody,
    requirement: string,
  ): Promise<void> {
    if (body.preparation) {
      this.buildStrategyInput(body);
      return;
    }
    if (!this.providers.capabilities().text) return;
    const context = await this.composeContext(body, projectId, requirement);
    if (!context.trim()) {
      throw new BadRequestException(
        '尚未提取到可分析的文字资料，请上传 PDF、Word、Markdown、文本或包含这些文件的 ZIP',
      );
    }
  }

  private buildStrategyInput(body: WorkshopProjectBody): StrategyGenerationInput {
    if (!body.preparation) {
      throw new BadRequestException('缺少 STEP 00 创作准备，无法生成正式患教策略');
    }
    const prep = normalizePreparation(body.preparation);
    const compliance = prep.materialCompliance;
    const signature = prep.precheck.signature || '';
    const readiness = preparationReadiness(prep);
    if (!readiness.ready) {
      throw new BadRequestException(`创作准备尚未完成：${readiness.blockers.join('；')}`);
    }
    if (requiresExplicitComplianceConfirmation(prep)) {
      const confirmation = prep.complianceConfirmation;
      if (
        !confirmation ||
        !confirmation.confirmedSourceAuthenticity ||
        !confirmation.confirmedUsagePermission ||
        confirmation.signature !== signature
      ) {
        throw new BadRequestException(
          '包含受授权限制的内部资料，请确认资料允许用于本次创作及所选投放场景',
        );
      }
    }
    const preparationVersion = prep.preparationVersion || 1;
    const baseInput = strategyInputFromPreparation(body.id || '', preparationVersion, prep);
    const input: StrategyGenerationInput = {
      ...baseInput,
      assessment: {
        ...baseInput.assessment,
        assessmentId: compliance?.assessmentId || '',
        status: compliance?.status || 'UNVERIFIED',
        inputVersion: preparationVersion,
        ...(compliance?.contextSignature || signature
          ? { signature: compliance?.contextSignature || signature }
          : {}),
        ...(compliance?.policyVersion ? { policyVersion: compliance.policyVersion } : {}),
      },
      ...(!baseInput.approvedEvidence.length && !baseInput.referenceMaterials.length
        ? {
            usageRestrictions: [
              ...baseInput.usageRestrictions,
              {
                type: 'medical_boundary' as const,
                text: '当前未关联参考资料：仅可提供选题、结构与表达建议，不得生成具体医学结论、疗效、剂量或安全性表述。',
              },
            ],
          }
        : {}),
    };
    return input;
  }

  private applyStrategyLinks(plan: StrategyPlan, input: StrategyGenerationInput): void {
    const normalize = (value: string): string =>
      value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
    const questions = input.patientInsights.selectedQuestions;
    const questionMap = new Map<string, (typeof questions)[number]>();
    questions.forEach((question, index) => {
      questionMap.set(question.id, question);
      questionMap.set(strategyQuestionCode(index), question);
    });
    const questionByText = new Map(questions.map((question) => [normalize(question.text), question]));
    const messages = input.creationBrief.coreMessages;
    const messageMap = new Map<string, { id: string; index: number; code: string; content: string }>();
    messages.forEach((message, index) => {
      const row = { id: message.id, index, code: strategyMessageCode(index), content: message.content };
      messageMap.set(message.id, row);
      messageMap.set(row.code, row);
    });
    const evidenceMap = new Map(
      input.approvedEvidence.map((item) => [item.evidenceId, item]),
    );
    const evidenceByQuote = new Map(
      input.approvedEvidence.map((item) => [normalize(item.originalQuote), item]),
    );
    const gaps = [...(plan.gaps || [])];
    for (const option of plan.options) {
      const resolvedQuestions: typeof questions = [];
      const addQuestion = (question?: (typeof questions)[number]): void => {
        if (!question || resolvedQuestions.some((item) => item.id === question.id)) return;
        resolvedQuestions.push(question);
      };
      for (const raw of option.answeredQuestionIds || []) {
        addQuestion(questionMap.get(raw.trim()) || questionMap.get(raw.trim().toUpperCase()));
      }
      for (const raw of option.patientQuestions || []) {
        addQuestion(questionByText.get(normalize(raw)));
      }
      if (!resolvedQuestions.length && questions.length) {
        addQuestion(questions[0]);
      }
      option.answeredQuestionIds = resolvedQuestions.map((item) => item.id);
      option.patientQuestions = resolvedQuestions.map((item) => item.text);
      if (!option.patientQuestionFocus) {
        option.patientQuestionFocus = resolvedQuestions[0]?.text || '';
      }
      if (!option.knowledgeGap) {
        option.knowledgeGap = resolvedQuestions
          .map((item) => item.knowledgeGap || '')
          .filter(Boolean)
          .join('；');
      }
      if (!option.whyAnswer) option.whyAnswer = option.insight || '';
      if (!option.storyScene) option.storyScene = option.structure.join(' → ');
      if (!option.takeaway) option.takeaway = option.coreMessage || '';
      const modelCoverage = option.coreMessageCoverage || [];
      const legacyRefs = option.coreMessageRefs || [];
      option.coreMessageCoverage = messages.map((message, index) => {
        const code = strategyMessageCode(index);
        const row = modelCoverage.find((item) => {
          const key = item.messageId.trim();
          const resolved = messageMap.get(key) || messageMap.get(key.toUpperCase());
          return resolved?.id === message.id || key.toUpperCase() === code;
        });
        let expression = row?.expression?.trim() || '';
        let reason = row?.reason?.trim() || '';
        if (!row && legacyRefs.some((ref) => {
          const clean = ref.trim();
          return (
            clean === message.id ||
            clean.toUpperCase() === code ||
            normalize(clean) === normalize(message.content)
          );
        })) {
          expression = option.coreMessage?.trim() || message.content;
        }
        const result: StrategyCoreMessageCoverage = {
          messageId: message.id,
          original: message.content,
          ...(expression ? { expression } : {}),
          ...(reason ? { reason } : {}),
        };
        if (message.priority === 'must' && !expression && !reason) {
          gaps.push(`策略「${option.name}」未覆盖必须传递的信息点「${message.content}」，请说明原因或调整策略`);
        }
        return result;
      });
      option.coreMessageRefs = option.coreMessageCoverage
        .filter((item) => Boolean(item.expression?.trim()))
        .map((item) => item.original || item.messageId);
      const matchedEvidence: StrategyEvidence[] = [];
      const seenEvidence = new Set<string>();
      const addEvidence = (item?: (typeof input.approvedEvidence)[number]): void => {
        if (!item || seenEvidence.has(item.evidenceId)) return;
        seenEvidence.add(item.evidenceId);
        matchedEvidence.push({
          evidenceId: item.evidenceId,
          materialId: item.materialId,
          materialVersion: item.materialVersion,
          claim: item.claim,
          source: item.sourceTitle || item.sourceType || '已核验资料',
          quote: item.originalQuote,
          referenceId: item.materialId,
          ...(item.positionLabel ? { positionLabel: item.positionLabel } : {}),
        });
      };
      for (const id of option.evidenceIds || []) {
        addEvidence(evidenceMap.get(id.trim()));
      }
      for (const entry of option.evidence || []) {
        const id = entry.evidenceId?.trim();
        if (id) {
          addEvidence(evidenceMap.get(id));
          continue;
        }
        const quoteKey = normalize(entry.quote || '');
        if (quoteKey) {
          const exact = evidenceByQuote.get(quoteKey);
          if (exact) {
            addEvidence(exact);
            continue;
          }
          const partial = input.approvedEvidence.find((item) => {
            const sourceKey = normalize(item.originalQuote);
            return sourceKey.includes(quoteKey) || quoteKey.includes(sourceKey);
          });
          if (partial) addEvidence(partial);
        }
      }
      option.evidence = matchedEvidence;
      option.evidenceIds = matchedEvidence.map((item) => item.evidenceId || '').filter(Boolean);
      const approvedMaterialIds = new Set([
        ...input.approvedEvidence.map((item) => item.materialId),
        ...input.referenceMaterials.map((item) => item.referenceId),
      ]);
      option.referenceIds = Array.from(
        new Set([
          ...input.referenceMaterials.map((item) => item.referenceId),
          ...matchedEvidence.map((item) => item.materialId || ''),
          ...(option.referenceIds || []).filter((id) => approvedMaterialIds.has(id)),
        ]),
      ).filter(Boolean);
      option.prohibitedContent = option.prohibitedContent?.length
        ? option.prohibitedContent.filter((item) => !isDisclaimerStatement(item))
        : [...input.creationBrief.prohibitedContent].filter((item) => !isDisclaimerStatement(item));
      if (!matchedEvidence.length && input.approvedEvidence.length) {
        gaps.push(`策略「${option.name}」未关联资料原文摘录，建议查看原文后手动核对`);
      }
    }
    plan.gaps = Array.from(new Set(gaps)).slice(0, 20);
  }

  private ensureStrategyBrandProhibition(plan: StrategyPlan): void {
    for (const option of plan.options) {
      const current = (option.prohibitedContent || []).filter(
        (item: string) => !isDisclaimerStatement(item),
      );
      const hasBrandRule = current.some(
        (item: string) => item.includes('具体药品名称') && item.includes('企业名称'),
      );
      option.prohibitedContent = hasBrandRule
        ? current
        : [BRAND_PROHIBITED_CONTENT, ...current];
    }
  }

  private assertScriptInput(body: WorkshopProjectBody, style: string): void {
    if (!SCRIPT_STYLES.includes(style)) {
      throw new BadRequestException('请选择支持的剧本风格');
    }
    if (!this.selectedStrategy(body)) {
      throw new BadRequestException('请先选择一套患教策略');
    }
  }

  private selectedStrategy(body: WorkshopProjectBody): StrategyOption | undefined {
    const plan = body.strategyPlan;
    if (!plan?.options?.length || !body.selectedStrategyId) return undefined;
    return plan.options.find((item) => item.id === body.selectedStrategyId);
  }

  private strategySnapshot(
    body: WorkshopProjectBody,
    input?: StrategyGenerationInput | null,
  ): StrategyPreparationSnapshot {
    const prep = normalizePreparation(body.preparation);
    const compliance = prep.materialCompliance;
    const assessment = input?.assessment ||
      (compliance
        ? {
            assessmentId: compliance.assessmentId,
            status: compliance.status,
            inputVersion: prep.preparationVersion || 1,
            ...(compliance.contextSignature
              ? { signature: compliance.contextSignature }
              : {}),
            ...(compliance.policyVersion ? { policyVersion: compliance.policyVersion } : {}),
          }
        : undefined);
    return {
      coreInfo: prep.coreInfo,
      patientQuestions: selectedQuestions(prep).map((item: PreparationQuestion) => ({
        id: item.id,
        text: item.text,
        ...(item.geoQuestionId ? { geoQuestionId: item.geoQuestionId } : {}),
        ...(item.productId ? { productId: item.productId } : {}),
        ...(item.productName ? { productName: item.productName } : {}),
        ...(item.category ? { category: item.category } : {}),
        source: item.source,
        ...(item.sourceUpdatedAt ? { sourceUpdatedAt: item.sourceUpdatedAt } : {}),
        ...(item.selectedAt ? { selectedAt: item.selectedAt } : {}),
        ...(item.selectedBy ? { selectedBy: item.selectedBy } : {}),
      })),
      references: this.externalUsableReferences(prep).map((item: PreparationReference) => ({
        id: item.id,
        title: item.title,
        kind: item.kind,
        ...(item.licenseStatus ? { licenseStatus: item.licenseStatus } : {}),
      })),
      ...(prep.demand.confirmedAt ? { confirmedAt: prep.demand.confirmedAt } : {}),
      preparationVersion: prep.preparationVersion || 1,
      ...(assessment ? { assessment } : {}),
    };
  }

  private strategyPromptInput(body: WorkshopProjectBody): unknown {
    if (!body.preparation) return null;
    const prep = normalizePreparation(body.preparation);
    const patientInsight = this.selectedPatientInsight(prep);
    return {
      coreInfo: prep.coreInfo,
      patientQuestions: selectedQuestions(prep).map((item: PreparationQuestion) => ({
        id: item.id,
        text: item.text,
        ...(item.category ? { category: item.category } : {}),
        ...(item.geoQuestionId ? { geoQuestionId: item.geoQuestionId } : {}),
        ...(item.productId ? { productId: item.productId } : {}),
        ...(item.productName ? { productName: item.productName } : {}),
        source: item.source,
        ...(item.sourceUpdatedAt ? { sourceUpdatedAt: item.sourceUpdatedAt } : {}),
        ...(item.selectedAt ? { selectedAt: item.selectedAt } : {}),
        ...(item.selectedBy ? { selectedBy: item.selectedBy } : {}),
      })),
      demandNote: prep.demand.note || '',
      ...(patientInsight ? { patientInsight } : {}),
      ...(prep.materialCompliance
        ? {
            materialCompliance: {
              agent: prep.materialCompliance.agent,
              status: prep.materialCompliance.status,
              policyVersion: prep.materialCompliance.policyVersion,
              summary: prep.materialCompliance.summary,
              evidence: prep.materialCompliance.evidence
                .filter((item) => item.status === 'SUPPORTED' || item.status === 'PARTIAL')
                .slice(0, 24)
                .map((item) => ({
                  materialId: item.materialId,
                  claim: item.claim,
                  originalQuote: item.originalQuote,
                  status: item.status,
                  relatedMessageIds: item.relatedMessageIds,
                })),
              note: '仅可使用资料合规预审中具有原文定位的可用证据；其余内容不得写入 facts/evidence。',
            },
          }
        : {}),
      references: this.externalUsableReferences(prep).map((item: PreparationReference) => ({
        id: item.id,
        title: item.title,
        kind: item.kind,
        publisher: item.publisher || '',
        author: item.author || '',
        publishedAt: item.publishedAt || '',
        url: item.url || '',
        licenseStatus: item.licenseStatus || '',
        licenseScope: item.licenseScope || '',
        licenseExpiresAt: item.licenseExpiresAt || '',
        content:
          item.kind === 'uploaded'
            ? '（正文见上传资料正文；引用时以资料名称为准）'
            : String(item.content || '').slice(0, 8000),
      })),
    };
  }

  private externalUsableReferences(prep: PreparationState): PreparationReference[] {
    return includedReferences(prep).filter(
      (reference: PreparationReference) =>
        reference.allowExternalModel !== false && reference.allowAIProcessing !== false,
    );
  }

  private preparationContextText(value: PreparationState | null | undefined): string {
    if (!value) return '';
    const prep = normalizePreparation(value);
    const core = prep.coreInfo;
    const questions = selectedQuestions(prep);
    const references = this.externalUsableReferences(prep);
    if (!coreInfoHasContent(core) && !questions.length && !references.length) return '';
    const lines: string[] = ['===== STEP 00 已确认创作准备 ====='];
    if (core.creationType) lines.push(`创作类型：${CREATION_TYPE_LABELS[core.creationType]}`);
    if (core.creationType === 'product') {
      lines.push(`关联产品：${core.productName || '未填写'}（产品 ID：${core.productId || '未填写'}）`);
    }
    lines.push(`疾病领域：${core.diseaseArea || '未填写'}`);
    if (core.coreMessagePoints.length) {
      lines.push(
        `核心传播信息点：\n${core.coreMessagePoints
          .map(
            (point: PreparationCoreMessagePoint, index: number) =>
              `${index + 1}. [${CORE_MESSAGE_PRIORITY_LABELS[point.priority]}] ${point.content}`,
          )
          .join('\n')}`,
      );
    }
    lines.push(`目标人群：${core.targetPatients || '未填写'}`);
    lines.push(`患教目的：${core.educationPurpose || '未填写'}`);
    if (core.patientAction) lines.push(`希望患者采取的行动：${core.patientAction}`);
    if (core.channels.length || core.channelOther) {
      lines.push(
        `投放渠道：${[...core.channels, ...(core.channelOther ? [`其他：${core.channelOther}`] : [])].join('、')}`,
      );
    }
    if (core.applicableScenarios.length) {
      lines.push(`适用场景：${core.applicableScenarios.join('、')}`);
    }
    if (core.creationType === 'product' && core.internalCommunicationGoal) {
      lines.push(
        `内部产品传播诉求（仅用于理解业务目标，不是已核实医学事实，不得直接作为对外文案或写入 facts/evidence）：${core.internalCommunicationGoal}`,
      );
    }
    if (core.creationType === 'product' && core.patientEducationMessage) {
      lines.push(`面向患者的患教表达（已确认）：${core.patientEducationMessage}`);
    }
    if (core.mandatoryProhibitions.length || core.prohibitedContents.length) {
      lines.push(
        `禁止涉及内容/医学边界：\n${[...new Set([...core.mandatoryProhibitions, ...core.prohibitedContents])]
          .map((item: string) => `- ${item}`)
          .join('\n')}`,
      );
    }
    if (questions.length) {
      lines.push(
        '已选择患者问题（仅代表患者关注与需求，不是医学证据，不得写入 facts/evidence 或据此新增医学事实；GEO 平台 AI 回答不得作为医学事实依据）：\n' +
          questions
            .map(
              (item: PreparationQuestion, index: number) =>
                `${index + 1}. [${item.source === 'geo' ? 'GEO 患者问题' : '自定义患者问题'}] ${item.text}`,
            )
            .join('\n'),
      );
    }
    const insight = this.selectedPatientInsight(prep);
    if (insight) {
      lines.push(
        `患者需求分析（PatientInsightAgent，仅用于选题与表达，不是医学证据，不得写入 facts/evidence 或据此新增医学结论）：\n${insight.summary}`,
      );
      if (insight.recommendedQuestions.length) {
        lines.push(
          '已选问题的患者需求分析：\n' +
            insight.recommendedQuestions
              .map(
                (item, index: number) =>
                  `${index + 1}. [${item.questionId}] 潜在需求：${item.patientIntent}；认知缺口：${item.knowledgeGap}；决策阶段：${item.decisionStage}；建议切入：${item.suggestedAngle}${item.requiresAdditionalEvidence ? '；需补充医学依据' : ''}`,
              )
              .join('\n'),
        );
      }
    }
    if (prep.demand.note) lines.push(`创作需求确认备注：${prep.demand.note}`);
    if (prep.materialCompliance) {
      const compliance = prep.materialCompliance;
      lines.push(
        `资料合规预审（${MATERIAL_COMPLIANCE_AGENT_NAME} · ${MATERIAL_COMPLIANCE_STATUS_LABELS[compliance.status]} · 规范 ${compliance.policyVersion} · ${compliance.assessmentId}）：${compliance.summary}`,
      );
      const approvedEvidence = collectStrategyEvidence(prep).slice(0, 24);
      if (approvedEvidence.length) {
        lines.push(
          '全部上传资料的原文摘录（均须作为创作参考，预审提醒仅作提醒，不得因此遗漏任何资料）：\n' +
            approvedEvidence
              .map(
                (item, index) =>
                  `${index + 1}. [${item.materialId}${item.materialVersion ? ` v${item.materialVersion}` : ''}] ${item.claim}：${item.originalQuote}${item.relatedMessageIds.length ? `（关联 ${item.relatedMessageIds.join('、')}）` : ''}`,
              )
              .join('\n'),
        );
      }
    }
    for (const reference of references) {
      lines.push(
        `\n----- 参考资料 [${reference.id}] ${reference.title}（${reference.kind}）-----\n` +
          `授权状态：${reference.licenseStatus || '不适用'}；授权范围：${reference.licenseScope || '未注明'}\n` +
          (reference.kind === 'uploaded'
            ? '正文见上方上传资料正文，引用时以资料名称为准。'
            : String(reference.content || '').slice(0, 8000)),
      );
    }
    return lines.join('\n').slice(0, 60000);
  }

  private selectedPatientInsight(prep: PreparationState): PatientInsightPromptView | null {
    const insight = prep.patientInsight;
    if (!insight) return null;
    const selectedIds = new Set(
      selectedQuestions(prep).map((item: PreparationQuestion) => item.id),
    );
    return {
      summary: insight.summary,
      recommendedQuestions: insight.recommendedQuestions
        .filter((item) => selectedIds.has(item.questionId))
        .map((item) => ({
          questionId: item.questionId,
          patientIntent: item.patientIntent,
          knowledgeGap: item.knowledgeGap,
          decisionStage: item.decisionStage,
          relatedMessageIds: [...item.relatedMessageIds],
          recommendationReason: item.recommendationReason,
          suggestedAngle: item.suggestedAngle,
          requiresAdditionalEvidence: item.requiresAdditionalEvidence,
        })),
      unmatchedCoreMessages: [...insight.unmatchedCoreMessages],
      note: '仅用于选题与表达建议，不是医学证据，不得写入 facts/evidence 或据此新增医学结论。',
    };
  }

  private scriptCoreArticleExcerpts(body: WorkshopProjectBody): string[] {
    if (!body.preparation) return [];
    const prep = normalizePreparation(body.preparation);
    const excerpts: string[] = [];
    let remaining = 2000;
    for (const reference of prep.references) {
      if (remaining <= 0) break;
      if (reference.included === false) continue;
      if (reference.allowExternalModel === false || reference.allowAIProcessing === false) continue;
      if (isKnowledgeBaseReference(reference)) continue;
      if (isInternalPreparationReference(reference)) continue;
      if (isInternalPromotionReference(reference)) continue;
      if (reference.isCreativeRequirement === true) continue;
      const content = String(reference.content || '').replace(/\u0000/g, '').trim();
      if (!content) continue;
      const title = String(reference.title || '科普文章').trim() || '科普文章';
      const prefix = `《${title}》：`;
      if (remaining <= prefix.length + 20) break;
      const excerpt = content.slice(0, remaining - prefix.length);
      excerpts.push(`${prefix}${excerpt}`);
      remaining -= prefix.length + excerpt.length;
    }
    return excerpts;
  }

  private downstreamPreparation(body: WorkshopProjectBody): unknown {
    if (!body.preparation) return null;
    const prep = normalizePreparation(body.preparation);
    return {
      coreInfo: prep.coreInfo,
      patientQuestions: selectedQuestions(prep).map((item: PreparationQuestion) => item.text),
      patientInsight: this.selectedPatientInsight(prep),
      patientQuestionsNote:
        '患者问题仅代表患者关注，不是医学证据；不得写入 factRefs/evidence，不得把 GEO 平台 AI 回答当作医学事实依据。',
      patientInsightNote:
        '患者需求分析仅用于选题与表达建议，不是医学证据；不得写入 factRefs/evidence 或据此新增医学结论。',
      referenceTitles: this.externalUsableReferences(prep).map((item: PreparationReference) => item.title),
      ...(prep.materialCompliance
        ? {
            materialComplianceStatus: prep.materialCompliance.status,
            materialCompliancePolicyVersion: prep.materialCompliance.policyVersion,
            approvedEvidence: collectStrategyEvidence(prep)
              .slice(0, 24)
              .map((item) => ({
                materialId: item.materialId,
                claim: item.claim,
                originalQuote: item.originalQuote,
                relatedMessageIds: item.relatedMessageIds,
              })),
          }
        : {}),
      approvedBoundaries: prep.coreInfo.medicalBoundaries,
      internalCommunicationGoal: prep.coreInfo.internalCommunicationGoal,
      patientEducationMessage: prep.coreInfo.patientEducationMessage,
      prohibitedContents: [...new Set([...prep.coreInfo.mandatoryProhibitions, ...prep.coreInfo.prohibitedContents])],
      channels: prep.coreInfo.channels,
      confirmedAt: prep.demand.confirmedAt || '',
    };
  }

  /**
   * 组合完整需求上下文：资料服务产出的正文 + 本轮需求。
   * 图片/音视频资料不会被当成已识别文本，只做明确说明。
   */
  private async composeContext(
    body: WorkshopProjectBody,
    projectId: string,
    requirement: string,
  ): Promise<string> {
    const parts: string[] = [];
    const materialText = (
      await this.materials.buildMaterialContext(body, projectId)
    ).trim();
    if (materialText) parts.push(materialText);
    const requirementText = (requirement ?? '').replace(/\u0000/g, '').trim();
    if (requirementText) {
      parts.push(`===== 本轮需求 =====\n${requirementText.slice(0, 4000)}`);
    }
    const preparationText = this.preparationContextText(body.preparation);
    if (preparationText) parts.push(preparationText);
    if (!materialText) {
      const fallbackText = [body.brief ?? '', body.materials ?? '']
        .map((item) => item.replace(/\u0000/g, '').trim())
        .filter(Boolean)
        .join('\n\n');
      if (fallbackText) {
        parts.push(
          `===== 项目需求与补充资料 =====\n${fallbackText.slice(0, 60000)}`,
        );
      }
      const sources = body.sources ?? [];
      if (sources.length) {
        parts.push(
          '===== 资料说明 =====\n上传的资料仅有图片/音视频，未做文字识别；' +
            '请结合需求文本判断，或补充 PDF、Word、Markdown、文本资料。',
        );
      }
    }
    return parts.join('\n\n').slice(0, MODEL_CONTEXT);
  }

  private async callModel<T>(
    turns: ChatTurn[],
    options: TextOptions,
    label: string,
    ctx: AgentRunContext | null,
  ): Promise<T> {
    const timer = ctx
      ? setInterval(() => {
          void this.tasks
            .heartbeat(ctx.taskId, undefined, ctx.execution)
            .then((ok) => {
              if (!ok) throw new TaskExecutionLostError('智能体任务租约已失效或被接管');
            })
            .catch(() => undefined);
        }, 30000)
      : null;
    try {
      try {
        return await this.providers.textJson<T>(turns, options);
      } catch (error) {
        if (!(error instanceof ModelJsonParseError)) throw error;
        this.logger.warn(`${label}输出无法解析为 JSON，自动重试一次：${safeError(error)}`);
        if (ctx) await ctx.ensureActive();
        return await this.providers.textJson<T>(this.jsonRetryTurns(turns), options);
      }
    } catch (error) {
      throw new ServiceUnavailableException(`${label}调用失败：${safeError(error)}`);
    } finally {
      if (timer) clearInterval(timer);
    }
  }

  private jsonRetryTurns(turns: ChatTurn[]): ChatTurn[] {
    const hint =
      '\n\n补充要求：上一次输出不是合法完整的 JSON。请严格沿用原结构重新输出一份完整、闭合的 JSON；' +
      '压缩说明文字，不要输出 Markdown 代码围栏或额外解释，不要省略末尾括号。';
    const next: ChatTurn[] = turns.map((turn) => ({ ...turn }));
    const last = next[next.length - 1];
    if (last && last.role === 'user') {
      last.content = `${last.content}${hint}`;
    } else {
      next.push({ role: 'user', content: hint.trim() });
    }
    return next;
  }

  private pushMessage(body: WorkshopProjectBody, text: string): void {
    const message: ChatMessage = { role: 'assistant', text, at: now() };
    body.messages = [...(body.messages || []), message];
  }

  private hasStrategyDownstream(body: WorkshopProjectBody): boolean {
    return Boolean(
      body.scriptPlan ||
        body.storyboardPlan ||
        (body.clips?.length ?? 0) > 0 ||
        body.editPlan ||
        body.characterPrompt ||
        body.characterImage ||
        body.artifact ||
        body.review,
    );
  }

  /** 清空剧本/策略之后的下游产物，避免出现与当前策略不一致的旧内容 */
  private clearDownstream(body: WorkshopProjectBody): void {
    if (
      body.scriptPlan ||
      body.storyboardPlan ||
      body.clips?.length ||
      body.artifact ||
      body.review
    ) {
      invalidate(body);
    }
    body.scriptPlan = null;
    body.storyboardPlan = null;
    body.clips = [];
    body.characterPrompt = '';
    body.characterImage = null;
    body.editPlan = null;
    delete body.raw.script;
    delete body.raw.storyboard;
  }

  private clearStoryboard(body: WorkshopProjectBody): void {
    if (body.storyboardPlan || body.clips?.length || body.artifact || body.review) {
      invalidate(body);
    }
    body.storyboardPlan = null;
    body.clips = [];
    body.characterPrompt = '';
    body.characterImage = null;
    delete body.raw.storyboard;
  }

  private topicOf(...values: string[]): string {
    for (const value of values) {
      const clean = (value ?? '').replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
      if (clean) return clean.slice(0, 60);
    }
    return '本次患教主题';
  }

  private cleanAutoTitle(...values: unknown[]): string {
    for (const value of values) {
      const title = shortenTitle(cleanTitleText(value), TITLE_MAX_LENGTH);
      if (title) return title;
    }
    return '';
  }

  // -------------------------------------------------------------- 模拟产物

  private mockStrategyPlan(
    body: WorkshopProjectBody,
    requirement: string,
    input?: StrategyGenerationInput | null,
  ): StrategyPlan {
    const topic = input
      ? this.topicOf(
          input.creationBrief.productName,
          input.creationBrief.diseaseArea,
          input.creationBrief.coreMessages[0]?.content || '',
          body.title,
        )
      : this.topicOf(requirement, body.brief, body.materials, body.title);
    const contextHint = input
      ? this.topicOf(input.creationBrief.coreMessages[0]?.content || '', body.title)
      : this.topicOf(requirement, body.brief, body.materials);
    const baseEvidence: StrategyEvidence[] = [
      {
        claim: `${MOCK_LABEL}待补充可引用的医学事实`,
        source: '模拟数据',
        quote: '当前未调用付费模型，没有真实原文引用',
      },
    ];
    const options: StrategyOption[] = [
      {
        id: 'strategy-1',
        name: `${MOCK_LABEL}策略 A｜疾病认知与风险沟通`,
        tagline: `${MOCK_LABEL}先建立疾病认知，再讲清需要警惕的信号`,
        audience: body.audience || '普通患者及家属',
        insight: `${MOCK_LABEL}围绕「${topic}」，先回答患者最关心的问题，降低理解门槛。`,
        objective: `${MOCK_LABEL}帮助患者理解疾病背景与需要警惕的信号。`,
        coreMessage: `${MOCK_LABEL}早了解、早判断、按医嘱处理。`,
        structure: ['开场提出问题', '解释常见误区', '给出可执行的下一步'],
        facts: [`${MOCK_LABEL}尚未调用付费模型，未提取真实医学事实`],
        boundaries: [`${MOCK_LABEL}不提供诊断结论，不替代医生判断`],
        evidence: baseEvidence,
        bestFor: `${MOCK_LABEL}需要快速建立疾病认知的科普场景`,
      },
      {
        id: 'strategy-2',
        name: `${MOCK_LABEL}策略 B｜规范就医与正确使用`,
        tagline: `${MOCK_LABEL}把用药与随访要求讲成可执行清单`,
        audience: body.audience || '正在接受治疗的患者',
        insight: `${MOCK_LABEL}患者知道要规范治疗，但缺少可执行的步骤和判断标准。`,
        objective: `${MOCK_LABEL}帮助患者掌握就医、用药与随访的关键动作。`,
        coreMessage: `${MOCK_LABEL}按医嘱用药，按时随访，有疑问先问医生。`,
        structure: ['说明规范治疗的意义', '拆解用药与随访步骤', '强调异常情况处理'],
        facts: [`${MOCK_LABEL}剂量、频次与适应症等待补充资料核对`],
        boundaries: [`${MOCK_LABEL}不鼓励自行停药、换药或调整剂量`],
        evidence: baseEvidence,
        bestFor: `${MOCK_LABEL}依从性与规范使用教育`,
      },
      {
        id: 'strategy-3',
        name: `${MOCK_LABEL}策略 C｜生活场景与共情行动`,
        tagline: `${MOCK_LABEL}用真实生活片段推动行动改变`,
        audience: body.audience || '患者及其家属',
        insight: `${MOCK_LABEL}把知识放进日常场景，患者更容易记住并愿意改变。`,
        objective: `${MOCK_LABEL}通过共情场景带动患者采取行动。`,
        coreMessage: `${MOCK_LABEL}小改变也能带来更稳定的日常管理。`,
        structure: ['生活场景冲突', '家人与患者对话', '行动后的正向变化'],
        facts: [`${MOCK_LABEL}场景与人物均为虚构，医学信息待补充资料`],
        boundaries: [`${MOCK_LABEL}不承诺疗效，不替代医生决策`],
        evidence: baseEvidence,
        bestFor: `${MOCK_LABEL}情绪沟通与家属共同参与`,
      },
    ];
    if (input) {
      const selected = input.patientInsights.selectedQuestions;
      const linked = input.approvedEvidence.slice(0, 3);
      const linkedEvidence: StrategyEvidence[] = linked.map((item) => ({
        evidenceId: item.evidenceId,
        materialId: item.materialId,
        materialVersion: item.materialVersion,
        claim: item.claim,
        source: item.sourceTitle || item.sourceType || '已核验资料',
        quote: item.originalQuote,
        referenceId: item.materialId,
        ...(item.positionLabel ? { positionLabel: item.positionLabel } : {}),
      }));
      for (const option of options) {
        option.answeredQuestionIds = selected.slice(0, 3).map((item) => item.id);
        option.patientQuestions = selected.slice(0, 3).map((item) => item.text);
        option.patientQuestionFocus = selected[0]?.text || '';
        option.whyAnswer = `${MOCK_LABEL}回应患者已选择的核心关切，帮助患者理解可执行的下一步。`;
        option.knowledgeGap = selected
          .map((item) => item.knowledgeGap || '')
          .filter(Boolean)
          .join('；');
        option.storyScene = option.structure.join(' → ');
        option.prohibitedContent = [...input.creationBrief.prohibitedContent];
        option.takeaway = option.coreMessage;
        option.coreMessageCoverage = input.creationBrief.coreMessages.map((message) => ({
          messageId: message.id,
          original: message.content,
          expression: `${MOCK_LABEL}围绕「${message.content}」展开患教表达`,
        }));
        option.coreMessageRefs = input.creationBrief.coreMessages.map((message) => message.content);
        option.evidenceIds = linkedEvidence.map((item) => item.evidenceId || '').filter(Boolean);
        option.evidence = linkedEvidence.length ? linkedEvidence : baseEvidence;
        option.referenceIds = Array.from(new Set(linked.map((item) => item.materialId)));
      }
    } else {
      const prep = normalizePreparation(body.preparation);
      const prepQuestions = selectedQuestions(prep).map(
        (item: PreparationQuestion) => item.text,
      );
      const coreMessages = prep.coreInfo.coreMessages;
      const refs = this.externalUsableReferences(prep);
      for (const option of options) {
        option.patientQuestions = prepQuestions.slice(0, 3);
        option.coreMessageRefs = coreMessages.slice(0, 3);
        option.referenceIds = refs.slice(0, 3).map((item: PreparationReference) => item.id);
      }
    }
    return {
      options,
      recommendedId: options[0].id,
      sourceSummary:
        `${MOCK_LABEL}当前使用模拟智能体，未调用付费模型。` +
        `依据需求摘要生成占位策略：${contextHint || topic}`,
      gaps: [`${MOCK_LABEL}资料尚未经过付费模型分析，医学事实与引用需补充核实`],
      generatedAt: now(),
    };
  }

  private mockScriptPlan(
    body: WorkshopProjectBody,
    style: string,
    strategy: StrategyOption,
  ): ScriptPlan {
    const topic = this.topicOf(body.brief, body.materials, body.title);
    const perScene = Math.max(4, Math.min(60, Math.round(body.duration / 4) || 10));
    const scenes: ScriptScene[] = [
      {
        id: 'scene-1',
        title: `${MOCK_LABEL}第 1 场｜开场提问`,
        duration: perScene,
        setting: `${MOCK_LABEL}日常家庭场景，暖色室内光线`,
        purpose: `${MOCK_LABEL}提出患者最关心的问题`,
        action: `${MOCK_LABEL}主角拿着资料向镜头提问，画面配简易图示。`,
        dialogue: [
          {
            speaker: '主角',
            line: `${MOCK_LABEL}很多人问过我，${topic}到底要注意什么？`,
            emotion: '困惑',
          },
          {
            speaker: '旁白',
            line: `${MOCK_LABEL}这是一条围绕疾病管理的患教短片。`,
            emotion: '平稳',
          },
        ],
        narration: `${MOCK_LABEL}本片为流程联调占位内容，不构成医学建议。`,
        visualNotes: `${MOCK_LABEL}二维动画风格，非真人出镜。`,
        factRefs: [`${MOCK_LABEL}待补充资料依据`],
      },
      {
        id: 'scene-2',
        title: `${MOCK_LABEL}第 2 场｜澄清常见误区`,
        duration: perScene,
        setting: `${MOCK_LABEL}社区诊室外，白天自然光`,
        purpose: `${MOCK_LABEL}澄清与策略相关的常见误解`,
        action: `${MOCK_LABEL}医生角色用图示讲解，主角点头回应。`,
        dialogue: [
          {
            speaker: '医生',
            line: `${MOCK_LABEL}按医嘱执行比自行调整更稳妥，有疑问先沟通。`,
            emotion: '耐心',
          },
          { speaker: '主角', line: `${MOCK_LABEL}原来我之前的理解有偏差。`, emotion: '释然' },
        ],
        narration: `${MOCK_LABEL}剧情人物与场景均为虚构。`,
        visualNotes: `${MOCK_LABEL}保留字幕安全区，画面不使用真实患者素材。`,
        factRefs: [`${MOCK_LABEL}策略依据：${strategy.name}`],
      },
      {
        id: 'scene-3',
        title: `${MOCK_LABEL}第 3 场｜可执行的三步行动`,
        duration: perScene,
        setting: `${MOCK_LABEL}书桌前，柔和台灯`,
        purpose: `${MOCK_LABEL}把知识转成可执行动作`,
        action: `${MOCK_LABEL}主角在便签上写下三步行动并贴在墙上。`,
        dialogue: [
          {
            speaker: '旁白',
            line: `${MOCK_LABEL}第一步记录症状，第二步按时随访，第三步有疑问及时咨询。`,
            emotion: '清晰',
          },
        ],
        narration: `${MOCK_LABEL}行动清单为占位示例，实际内容以医生意见为准。`,
        visualNotes: `${MOCK_LABEL}文字元素后期渲染，画面内不出现文字。`,
        factRefs: [`${MOCK_LABEL}待补充资料依据`],
      },
      {
        id: 'scene-4',
        title: `${MOCK_LABEL}第 4 场｜收束与提示`,
        duration: perScene,
        setting: `${MOCK_LABEL}同一家庭场景，暖色收尾`,
        purpose: `${MOCK_LABEL}收束情绪并给出安全提示`,
        action: `${MOCK_LABEL}主角面对镜头微笑，画面淡出并停留提示条。`,
        dialogue: [
          {
            speaker: '主角',
            line: `${MOCK_LABEL}把这些问题记下来，下次复诊时和医生一起确认。`,
            emotion: '轻松',
          },
        ],
        narration: `${MOCK_LABEL}本内容为模拟数据，仅用于流程联调。`,
        visualNotes: `${MOCK_LABEL}收尾停留 2 秒安全提示。`,
        factRefs: [`${MOCK_LABEL}待补充资料依据`],
      },
    ];
    return {
      title: `${MOCK_LABEL}${body.title || '患教科普剧本'}`,
      style,
      logline: `${MOCK_LABEL}用四场短剧讲清「${topic}」的认知与行动要点。`,
      synopsis:
        `${MOCK_LABEL}主角从困惑到理解，在医生帮助下把知识转成可执行的日常行动。` +
        '当前未调用付费模型，剧情与医学表述均为占位内容。',
      audienceTakeaway: `${MOCK_LABEL}记住核心行动要点，并在复诊时与医生确认。`,
      characterBible: [
        {
          id: 'character-1',
          name: `${MOCK_LABEL}主角`,
          role: '患者',
          profile: `${MOCK_LABEL}虚构动画角色，30 岁左右，日常休闲着装。`,
          voice: `${MOCK_LABEL}语速轻快清晰，节奏紧凑`,
        },
        {
          id: 'character-2',
          name: `${MOCK_LABEL}医生`,
          role: '主治医生',
          profile: `${MOCK_LABEL}虚构动画角色，白大褂，语气耐心。`,
          voice: `${MOCK_LABEL}语速轻快清晰，节奏紧凑，平稳可信`,
        },
      ],
      scenes,
      medicalBoundaries: [
        `${MOCK_LABEL}不提供诊断、处方与剂量建议`,
        `${MOCK_LABEL}不鼓励自行停药或换药`,
      ],
      verificationItems: [
        `${MOCK_LABEL}当前使用模拟智能体，未调用付费模型，医学事实待核实`,
      ],
      generatedAt: now(),
    };
  }

  private mockStoryboardPlan(body: WorkshopProjectBody, duration: number): StoryboardPlan {
    const shotCount = duration / 10;
    const topic = this.topicOf(body.brief, body.materials, body.title);
    const shots: StoryboardShot[] = Array.from({ length: shotCount }, (_value, index) => {
      const order = index + 1;
      const transitionIn = index === 0 ? '从黑场柔和淡入' : '承接上一镜头动作匹配切入';
      const transitionOut =
        index === shotCount - 1
          ? '画面缓慢淡出并停留安全提示'
          : '以主体动作或视线方向匹配切向下一镜头';
      const rawImagePrompt =
        `${MOCK_LABEL}第 ${order} 个镜头：原创虚构动画角色在暖色室内场景中讲解「${topic}」，` +
        '中景构图，柔和体积光，二维插画风格，画面内无文字。';
      return {
        id: `shot-${order}`,
        title: `${MOCK_LABEL}镜头 ${order}`,
        duration: 10,
        scenePurpose: `${MOCK_LABEL}占位分镜，用于流程联调`,
        visual: rawImagePrompt,
        imagePrompt: withNonRealRule(rawImagePrompt, 12000),
        videoPrompt: (
          `入场转场：${transitionIn}\n${MOCK_LABEL}10 秒内保持角色口型与讲解节奏，` +
          `镜头缓慢推近。\n出场转场：${transitionOut}`
        ).slice(0, 12000),
        dialogue: `${MOCK_LABEL}旁白：这是第 ${order} 个镜头的占位对白，仅用于流程联调。`,
        evidence: `${MOCK_LABEL}待核对资料来源`,
        continuity: `${MOCK_LABEL}角色形象、服装与场景在全片保持一致`,
        transitionIn,
        transitionOut,
      };
    });
    return {
      title: `${MOCK_LABEL}患教视频分镜`,
      duration,
      shotDuration: 10,
      shotCount,
      characterPrompt: withNonRealRule(
        `${MOCK_LABEL}原创虚构动画角色：${topic}讲解主持人，简洁服装，二维动画风格。`,
        8000,
      ),
      visualStyle: withNonRealRule(
        `${MOCK_LABEL}二维扁平插画风格，明亮低饱和配色，统一光源。`,
        3000,
      ),
      continuityGuide: `${MOCK_LABEL}全场保持角色、服装、场景与光源一致。`,
      shots,
      generatedAt: now(),
    };
  }
}
