import { randomUUID } from 'crypto';
import {
  PRECHECK_DISCLAIMER,
  PRECHECK_MEDICATION_REPLACEMENT,
  hasPrecheckDisclaimer,
  type PrecheckCategory,
  type PrecheckFinding,
  type PrecheckLevel,
  type PrecheckStage,
} from '../../../shared/compliance-precheck';

export interface PrecheckScriptScene {
  title: string;
  setting: string;
  action: string;
  narration: string;
  dialogue: string;
  visualNotes: string;
  factRefs: string;
}

export interface PrecheckScriptInput {
  title: string;
  logline: string;
  synopsis: string;
  scenes: PrecheckScriptScene[];
  verificationItems: string[];
  verificationConfirmed: boolean[];
}

export interface PrecheckStoryboardShot {
  title: string;
  visual: string;
  imagePrompt: string;
  videoPrompt: string;
  dialogue: string;
  evidence: string;
}

export interface PrecheckStoryboardInput {
  title: string;
  shots: PrecheckStoryboardShot[];
}

export interface PrecheckEffective {
  script: PrecheckScriptInput | null;
  storyboard: PrecheckStoryboardInput | null;
  strategyEvidenceText: string;
  productTerms?: string[];
}

export interface PrecheckSegment {
  id: string;
  stage: PrecheckStage;
  sceneIndex?: number;
  shotIndex?: number;
  field: string;
  fieldLabel: string;
  locationLabel: string;
  text: string;
  evidence?: string;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const str = (value: unknown, limit = 20000): string => String(value ?? '').slice(0, limit);

const list = (value: unknown, limit = 60): unknown[] =>
  Array.isArray(value) ? value.slice(0, limit) : [];

const dialogueToText = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value
      .map((item: unknown) => {
        if (typeof item === 'string') return item;
        const row = asRecord(item);
        if (!row) return '';
        const speaker = str(row.speaker ?? row.role ?? '', 80).trim();
        const line = str(row.line ?? row.text ?? row.content ?? '', 4000).trim();
        return [speaker, line].filter(Boolean).join('：');
      })
      .filter(Boolean)
      .join('\n');
  }
  return str(value);
};

export function normalizePrecheckScript(value: unknown): PrecheckScriptInput | null {
  const row = asRecord(value);
  if (!row) return null;
  const scenes = list(row.scenes, 40).map((item: unknown): PrecheckScriptScene => {
    const scene = asRecord(item) ?? {};
    return {
      title: str(scene.title, 300),
      setting: str(scene.setting, 5000),
      action: str(scene.action, 8000),
      narration: str(scene.narration, 5000),
      dialogue: dialogueToText(scene.dialogue),
      visualNotes: str(scene.visualNotes, 5000),
      factRefs: list(scene.factRefs, 20)
        .map((ref: unknown) => str(ref, 1000))
        .filter(Boolean)
        .join('\n'),
    };
  });
  const verificationItems = list(row.verificationItems, 30)
    .map((item: unknown) => str(item, 2000).trim())
    .filter(Boolean);
  const rawConfirmed = Array.isArray(row.verificationConfirmed)
    ? row.verificationConfirmed
    : [];
  const verificationConfirmed = verificationItems.map(
    (_: string, index: number) => rawConfirmed[index] === true,
  );
  return {
    title: str(row.title, 500),
    logline: str(row.logline, 5000),
    synopsis: str(row.synopsis, 12000),
    scenes,
    verificationItems,
    verificationConfirmed,
  };
}

export function normalizePrecheckStoryboard(value: unknown): PrecheckStoryboardInput | null {
  const row = asRecord(value);
  if (!row) return null;
  const shots = list(row.shots, 60).map((item: unknown): PrecheckStoryboardShot => {
    const shot = asRecord(item) ?? {};
    return {
      title: str(shot.title, 300),
      visual: str(shot.visual, 8000),
      imagePrompt: str(shot.imagePrompt, 12000),
      videoPrompt: str(shot.videoPrompt, 12000),
      dialogue: dialogueToText(shot.dialogue),
      evidence: str(shot.evidence, 6000),
    };
  });
  return { title: str(row.title, 500), shots };
}

export function normalizeStrategyEvidence(value: unknown): string {
  const plan = asRecord(value);
  if (!plan) return '';
  const options = list(plan.options, 20).map((item) => asRecord(item) ?? {});
  const selectedId = String(plan.selectedId ?? '').trim();
  const selected =
    options.find((option) => String(option.id ?? '') === selectedId) ||
    options[0] ||
    {};
  const parts: string[] = [];
  for (const fact of list(selected.facts, 30)) parts.push(str(fact, 800));
  for (const boundary of list(selected.boundaries, 30)) parts.push(str(boundary, 800));
  for (const evidence of list(selected.evidence, 30)) {
    const row = asRecord(evidence);
    if (!row) continue;
    parts.push(
      [str(row.claim, 800), str(row.quote, 800), str(row.source, 300)]
        .filter(Boolean)
        .join(' · '),
    );
  }
  return parts.filter(Boolean).join('\n').slice(0, 12000);
}

interface RuleDef {
  pattern: RegExp;
  level: PrecheckLevel;
  replacement: string;
  reason: string;
}

const ABSOLUTE_RULES: RuleDef[] = [
  {
    pattern: /根治|彻底治愈|完全治愈|药到病除|包治百病|永不复发|不再复发|保证治好|包好|绝对治愈/u,
    level: 'high',
    replacement: '有助于控制症状，需遵医嘱规范治疗',
    reason:
      '使用“根治/彻底治愈/永不复发”等绝对化疗效承诺，超出健康科普可支持的医学事实边界',
  },
  {
    pattern:
      /(?:100\s*%|百分之百|百分百)\s*(?:有效|治愈|安全|管用|成功)|绝对(?:有效|安全|管用)|保证(?:有效|痊愈|康复)|一定能(?:治好|治愈|根治)/u,
    level: 'high',
    replacement: '在医生指导下规范治疗，效果因人而异',
    reason: '使用“100%有效/绝对安全/保证痊愈”等绝对化承诺，容易误导患者对疗效的预期',
  },
  {
    pattern: /(?:无|没有|零|不含)(?:任何)?副作用|纯天然(?:无|没有)副作用|绝对安全无副作用/u,
    level: 'high',
    replacement: '可能出现不良反应，具体请咨询医生或药师',
    reason: '承诺“无副作用/绝对安全”不符合药品与诊疗风险告知要求',
  },
  {
    pattern:
      /(?:不用|无需|不必)(?:再)?(?:吃药|服药|用药|看医生|去医院)|(?:可以|建议)(?:自行)?(?:停药|换药|减药|加药)|替代(?:医生|专业医生|药物|正规治疗|规范治疗)/u,
    level: 'high',
    replacement: '请遵医嘱规范用药，不要自行调整或停药',
    reason: '建议自行停药/换药或用本内容替代医生诊疗，存在直接用药安全风险',
  },
  {
    pattern:
      /(?:不吃|不治|不按医嘱|不控制).{0,10}(?:就会|会|可能)?(?:猝死|死亡|没命|要命)|(?:马上|立刻|随时|直接).{0,4}(?:猝死|死亡)|必死无疑|不死也残|拖成.{0,4}(?:癌|绝症|重病)/u,
    level: 'high',
    replacement: '不按医嘱规范治疗可能增加健康风险，请及时咨询医生',
    reason: '使用恐吓式后果描述制造焦虑，不符合患者教育温和、准确、不恐吓的要求',
  },
  {
    pattern:
      /最有效|最好的(?:药|方法|治疗|办法)|特效药|神药|一吃就好|立竿见影|彻底(?:解决|摆脱|根除)|保证(?:痊愈|康复|好转)/u,
    level: 'medium',
    replacement: '医生会根据个体情况选择合适方案，请遵医嘱规范治疗',
    reason: '使用“最有效/特效/保证康复”等夸大表述，缺乏个体差异与证据边界说明',
  },
  {
    pattern: /再不看就晚了|不看.{0,6}后悔|后果不堪设想|太可怕了|吓人|恐怖/u,
    level: 'medium',
    replacement: '建议及早关注并咨询专业医生',
    reason: '带有恐吓或制造焦虑的表达，建议改为客观、温和的风险提示',
  },
];

const NEGATION_RE =
  /(?:不能|不可|无法|并非|不是|并不|不会|不应|不宜|不代表|不等于|难以|避免|防止|拒绝|不要|别)[^，。！？；;\n]{0,4}$/u;

const DOSE_STRONG = /\d+(?:\.\d+)?\s*(?:mg|毫克|μg|微克|IU|单位)/iu;
const COMMERCIAL_BRAND_PATTERN =
  /药业集团|药业|制药集团|制药有限公司|制药公司|制药厂|药企|医药集团|医药有限公司|自主研发|自研|国内首个|首个自主研发|(?:1|一)\s*类\s*创新药|国药准字|批准文号/gu;
const PRODUCT_BRAND_SUGGESTION = '删除具体药品名/品牌名，改用通用药物类别与作用机制表述';
const COMMERCIAL_BRAND_SUGGESTION = '删除企业名、商业自研或批准文号表述，改为客观通用的科普表达';
const DOSE_COUNT =
  /(?:每天|每日|每次|一天|一次|早晚|睡前|饭前|饭后)[^。！？；;\n]{0,16}?\d+(?:\.\d+)?\s*(?:片|粒|袋|支|滴)/u;
const DRUG_CONTEXT =
  /药|服药|吃药|用药|剂量|胶囊|颗粒|片剂|注射|胰岛素|降压|降糖|他汀|阿司匹林|二甲双胍|华法林|抗生素|激素|维生素|叶酸|补剂/u;
const DOSE_TOKEN =
  /\d+(?:\.\d+)?\s*(?:mg|毫克|μg|微克|IU|单位|片|粒|袋|支|滴)/giu;

const splitSentences = (text: string): string[] =>
  text
    .match(/[^。！？!?；;\n]+[。！？!?；;]?/gu)
    ?.map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0) || [];

const isNegated = (sentence: string, index: number): boolean => {
  const before = sentence.slice(Math.max(0, index - 8), index);
  return NEGATION_RE.test(before);
};

const isDisclaimerSentence = (sentence: string): boolean =>
  hasPrecheckDisclaimer(sentence) ||
  (sentence.includes('仅供') && sentence.includes('科普') && sentence.includes('不能替代'));

const hasDosageRecommendation = (sentence: string): boolean => {
  if (!DRUG_CONTEXT.test(sentence)) return false;
  return DOSE_STRONG.test(sentence) || DOSE_COUNT.test(sentence);
};

const hasEvidenceSupport = (sentence: string, evidenceText: string): boolean => {
  const tokens = sentence.match(DOSE_TOKEN) || [];
  if (!tokens.length) return false;
  const evidence = evidenceText.replace(/\s+/gu, '').toLowerCase();
  if (!evidence) return false;
  return tokens.some((token) => {
    const normalized = token.replace(/\s+/gu, '').toLowerCase();
    if (evidence.includes(normalized)) return true;
    const parsed = normalized.match(
      /^(\d+(?:\.\d+)?)(mg|毫克|μg|微克|iu|单位|片|粒|袋|支|滴)$/u,
    );
    return Boolean(
      parsed && evidence.includes(parsed[1]) && evidence.includes(parsed[2]),
    );
  });
};

const padNumber = (value: number): string => String(value + 1).padStart(2, '0');

const scriptSceneLabel = (scene: PrecheckScriptScene, index: number): string =>
  `第 ${padNumber(index)} 场 · ${scene.title.trim() || '未命名场景'}`;

const storyboardShotLabel = (shot: PrecheckStoryboardShot, index: number): string =>
  `镜头 ${padNumber(index)} · ${shot.title.trim() || '未命名镜头'}`;

const SCRIPT_FIELD_LABELS: Record<string, string> = {
  title: '剧本标题',
  logline: '一句话梗概',
  synopsis: '故事梗概',
  setting: '环境',
  action: '情节',
  narration: '旁白',
  dialogue: '对白',
  visualNotes: '画面提示',
  verification: '医学待核实项',
};

const STORYBOARD_FIELD_LABELS: Record<string, string> = {
  title: '镜头标题',
  visual: '画面描述',
  imagePrompt: '参考图片提示词',
  videoPrompt: '视频分镜提示词',
  dialogue: '对白 / 旁白',
  evidence: '医学依据',
};

export function runRulePrecheck(effective: PrecheckEffective): PrecheckFinding[] {
  const findings: PrecheckFinding[] = [];
  const seen = new Set<string>();
  const add = (finding: Omit<PrecheckFinding, 'id'>): void => {
    const key = [
      finding.stage,
      finding.sceneIndex ?? '',
      finding.shotIndex ?? '',
      finding.field,
      finding.category,
      finding.match ?? finding.original,
    ].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ ...finding, id: randomUUID() });
  };

  const productTerms = (effective.productTerms || [])
    .map((term: string) => String(term || '').trim())
    .filter((term: string) => term.length >= 2)
    .sort((a: string, b: string) => b.length - a.length);

  const scanBrandLeak = (
    target: {
      stage: PrecheckStage;
      sceneIndex?: number;
      shotIndex?: number;
      field: string;
      fieldLabel: string;
      locationLabel: string;
    },
    text: string,
  ): void => {
    for (const rawSentence of splitSentences(text)) {
      const sentence = rawSentence.trim();
      if (sentence.length < 2) continue;
      const hits: Array<{ match: string; index: number }> = [];
      const lower = sentence.toLowerCase();
      for (const term of productTerms) {
        const key = term.toLowerCase();
        let from = 0;
        while (from < lower.length) {
          const index = lower.indexOf(key, from);
          if (index < 0) break;
          const end = index + key.length;
          const overlaps = hits.some(
            (hit) => index < hit.index + hit.match.length && end > hit.index,
          );
          if (!overlaps) hits.push({ match: sentence.slice(index, end), index });
          from = index + Math.max(1, key.length);
        }
      }
      for (const rawMatch of sentence.match(COMMERCIAL_BRAND_PATTERN) || []) {
        const index = sentence.indexOf(rawMatch);
        const overlaps = hits.some(
          (hit) =>
            index < hit.index + hit.match.length &&
            index + rawMatch.length > hit.index,
        );
        if (!overlaps && rawMatch.trim()) {
          hits.push({ match: rawMatch, index });
        }
      }
      hits.sort((a, b) => a.index - b.index);
      for (const hit of hits) {
        const isProductTerm = productTerms.some(
          (term: string) => term.toLowerCase() === hit.match.toLowerCase(),
        );
        add({
          ...target,
          level: 'high',
          category: 'medication',
          original: sentence,
          match: hit.match,
          suggestion: isProductTerm ? PRODUCT_BRAND_SUGGESTION : COMMERCIAL_BRAND_SUGGESTION,
          fixMode: 'replace',
          reason: isProductTerm
            ? `面向患者文案出现当前关联产品名称/别名“${hit.match}”，违反去品牌化红线`
            : `面向患者文案出现企业/商业自研指向表述“${hit.match}”，违反去品牌化红线`,
          fixable: false,
          source: 'rule',
        });
      }
    }
  };

  const scanField = (
    target: {
      stage: PrecheckStage;
      sceneIndex?: number;
      shotIndex?: number;
      field: string;
      fieldLabel: string;
      locationLabel: string;
    },
    text: string,
    evidenceText: string,
  ): void => {
    scanBrandLeak(target, text);
    for (const rawSentence of splitSentences(text)) {
      const sentence = rawSentence.trim();
      if (sentence.length < 2) continue;
      const skipRules = isDisclaimerSentence(sentence);
      if (
        !skipRules &&
        hasDosageRecommendation(sentence) &&
        !hasEvidenceSupport(sentence, evidenceText)
      ) {
        add({
          ...target,
          level: 'high',
          category: 'medication',
          original: sentence,
          match: sentence,
          replacement: PRECHECK_MEDICATION_REPLACEMENT,
          suggestion: PRECHECK_MEDICATION_REPLACEMENT,
          fixMode: 'replace',
          reason:
            '出现具体用药剂量推荐，但所在场次/分镜的医学依据未包含该剂量出处，可能构成未经依据支撑的个体化用药建议',
          fixable: true,
          source: 'rule',
        });
        continue;
      }
      if (skipRules) continue;
      for (const rule of ABSOLUTE_RULES) {
        const matched = sentence.match(rule.pattern);
        if (!matched) continue;
        const matchIndex = sentence.indexOf(matched[0]);
        if (matchIndex < 0 || isNegated(sentence, matchIndex)) continue;
        add({
          ...target,
          level: rule.level,
          category: 'absolute',
          original: sentence,
          match: matched[0],
          replacement: rule.replacement,
          suggestion: sentence.replace(matched[0], rule.replacement),
          fixMode: 'replace',
          reason: rule.reason,
          fixable: true,
          source: 'rule',
        });
      }
    }
  };

  const strategyEvidence = effective.strategyEvidenceText;
  let allText = '';
  if (effective.script) {
    const script = effective.script;
    const top = { stage: 'script' as const, locationLabel: '剧本整体' };
    scanField({ ...top, field: 'title', fieldLabel: SCRIPT_FIELD_LABELS.title }, script.title, strategyEvidence);
    scanField({ ...top, field: 'logline', fieldLabel: SCRIPT_FIELD_LABELS.logline }, script.logline, strategyEvidence);
    scanField({ ...top, field: 'synopsis', fieldLabel: SCRIPT_FIELD_LABELS.synopsis }, script.synopsis, strategyEvidence);
    allText += [script.title, script.logline, script.synopsis].join('\n');
    script.scenes.forEach((scene, index) => {
      const locationLabel = scriptSceneLabel(scene, index);
      const evidence = `${scene.factRefs}\n${strategyEvidence}`;
      for (const field of ['title', 'setting', 'action', 'dialogue', 'narration', 'visualNotes'] as const) {
        scanField(
          {
            stage: 'script',
            sceneIndex: index,
            field,
            fieldLabel: SCRIPT_FIELD_LABELS[field],
            locationLabel,
          },
          scene[field],
          evidence,
        );
        allText += `\n${scene[field]}`;
      }
    });
    script.verificationItems.forEach((item, index) => {
      if (script.verificationConfirmed[index]) return;
      add({
        stage: 'script',
        field: 'verification',
        fieldLabel: SCRIPT_FIELD_LABELS.verification,
        locationLabel: `医学待核实项 · 第 ${padNumber(index)} 条`,
        level: 'high',
        category: 'verification',
        original: item,
        suggestion:
          '请在 STEP 02「医学边界与待核实项」中核实资料依据后标记已核实，或删除/改写该待核实条',
        fixMode: 'confirm-verification',
        verificationIndex: index,
        reason: '该医学待核实条目尚未确认，不能直接作为已核实事实进入审片',
        fixable: true,
        source: 'rule',
      });
    });
  }
  if (effective.storyboard) {
    const storyboard = effective.storyboard;
    const top = { stage: 'storyboard' as const, locationLabel: '分镜整体' };
    scanField(
      { ...top, field: 'title', fieldLabel: STORYBOARD_FIELD_LABELS.title },
      storyboard.title,
      strategyEvidence,
    );
    allText += `\n${storyboard.title}`;
    storyboard.shots.forEach((shot, index) => {
      const locationLabel = storyboardShotLabel(shot, index);
      const evidence = `${shot.evidence}\n${strategyEvidence}`;
      for (const field of ['title', 'visual', 'imagePrompt', 'videoPrompt', 'dialogue'] as const) {
        scanField(
          {
            stage: 'storyboard',
            shotIndex: index,
            field,
            fieldLabel: STORYBOARD_FIELD_LABELS[field],
            locationLabel,
          },
          shot[field],
          evidence,
        );
        allText += `\n${shot[field]}`;
      }
    });
  }

  if (!hasPrecheckDisclaimer(allText)) {
    if (effective.script && effective.script.scenes.length) {
      const index = effective.script.scenes.length - 1;
      const scene = effective.script.scenes[index];
      add({
        stage: 'script',
        sceneIndex: index,
        field: 'narration',
        fieldLabel: SCRIPT_FIELD_LABELS.narration,
        locationLabel: scriptSceneLabel(scene, index),
        level: 'high',
        category: 'disclaimer',
        original: '结尾未检测到必备免责声明',
        suggestion: `在结尾补充：${PRECHECK_DISCLAIMER}`,
        fixMode: 'append',
        appendText: PRECHECK_DISCLAIMER,
        reason:
          '结尾或字幕缺少“本内容仅供健康科普，不能替代专业医生诊疗建议”类合规声明',
        fixable: true,
        source: 'rule',
      });
    } else if (effective.storyboard && effective.storyboard.shots.length) {
      const index = effective.storyboard.shots.length - 1;
      const shot = effective.storyboard.shots[index];
      const appendText = `旁白：${PRECHECK_DISCLAIMER}`;
      add({
        stage: 'storyboard',
        shotIndex: index,
        field: 'dialogue',
        fieldLabel: STORYBOARD_FIELD_LABELS.dialogue,
        locationLabel: storyboardShotLabel(shot, index),
        level: 'high',
        category: 'disclaimer',
        original: '结尾未检测到必备免责声明',
        suggestion: `在结尾补充：${appendText}`,
        fixMode: 'append',
        appendText,
        reason:
          '结尾或字幕缺少“本内容仅供健康科普，不能替代专业医生诊疗建议”类合规声明',
        fixable: true,
        source: 'rule',
      });
    } else {
      add({
        stage: 'script',
        field: 'title',
        fieldLabel: SCRIPT_FIELD_LABELS.title,
        locationLabel: '剧本整体',
        level: 'high',
        category: 'disclaimer',
        original: '未检测到可补充免责声明的正文',
        suggestion: `请在结尾补充：${PRECHECK_DISCLAIMER}`,
        fixMode: 'replace',
        reason: '当前剧本与分镜尚未生成，无法确认必备免责声明',
        fixable: false,
        source: 'rule',
      });
    }
  }

  const levelWeight: Record<PrecheckLevel, number> = { high: 0, medium: 1 };
  const stageWeight: Record<PrecheckStage, number> = { script: 0, storyboard: 1 };
  findings.sort((a, b) => {
    const level = levelWeight[a.level] - levelWeight[b.level];
    if (level !== 0) return level;
    const stage = stageWeight[a.stage] - stageWeight[b.stage];
    if (stage !== 0) return stage;
    const aIndex = a.sceneIndex ?? a.shotIndex ?? -1;
    const bIndex = b.sceneIndex ?? b.shotIndex ?? -1;
    return aIndex - bIndex;
  });
  return findings;
}

export function buildPrecheckSegments(effective: PrecheckEffective): PrecheckSegment[] {
  const segments: PrecheckSegment[] = [];
  let budget = 24000;
  const push = (segment: PrecheckSegment): void => {
    if (budget <= 0) return;
    const text = segment.text.trim().slice(0, Math.min(1600, budget));
    if (!text) return;
    budget -= text.length;
    segments.push({ ...segment, text });
  };
  if (effective.script) {
    const script = effective.script;
    for (const field of ['title', 'logline', 'synopsis'] as const) {
      push({
        id: `script:top:${field}`,
        stage: 'script',
        field,
        fieldLabel: SCRIPT_FIELD_LABELS[field],
        locationLabel: '剧本整体',
        text: script[field],
      });
    }
    script.scenes.forEach((scene, index) => {
      const locationLabel = scriptSceneLabel(scene, index);
      for (const field of ['title', 'setting', 'action', 'narration', 'dialogue', 'visualNotes'] as const) {
        push({
          id: `script:scene:${index}:${field}`,
          stage: 'script',
          sceneIndex: index,
          field,
          fieldLabel: SCRIPT_FIELD_LABELS[field],
          locationLabel,
          text: scene[field],
          evidence: scene.factRefs.slice(0, 1200),
        });
      }
    });
  }
  if (effective.storyboard) {
    push({
      id: 'storyboard:top:title',
      stage: 'storyboard',
      field: 'title',
      fieldLabel: STORYBOARD_FIELD_LABELS.title,
      locationLabel: '分镜整体',
      text: effective.storyboard.title,
    });
    effective.storyboard.shots.forEach((shot, index) => {
      const locationLabel = storyboardShotLabel(shot, index);
      for (const field of ['title', 'visual', 'imagePrompt', 'videoPrompt', 'dialogue'] as const) {
        push({
          id: `storyboard:shot:${index}:${field}`,
          stage: 'storyboard',
          shotIndex: index,
          field,
          fieldLabel: STORYBOARD_FIELD_LABELS[field],
          locationLabel,
          text: shot[field],
          evidence: shot.evidence.slice(0, 1200),
        });
      }
    });
  }
  return segments;
}

export const precheckCategoryOf = (value: unknown): PrecheckCategory | 'absolute' => {
  if (value === 'verification' || value === 'disclaimer' || value === 'medication') {
    return value;
  }
  return 'absolute';
};
