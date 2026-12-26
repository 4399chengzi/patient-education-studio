/**
 * 患者个人隐私 / 敏感信息确定性扫描。
 * 收窄邮箱、联系电话等规则的误报：学术文献通讯信息（corresponding author / 作者单位 / DOI 等）
 * 与临床文献摘要中的联系邮箱不被判定为患者个人隐私。
 */

export interface PrivacyFinding {
  label: string;
  excerpt: string;
}

interface PrivacyRule {
  label: string;
  pattern: RegExp;
  /** 返回 false 表示该匹配属于学术通讯/文献信息，不按个人隐私处理。 */
  accept?: (text: string, match: RegExpExecArray) => boolean;
}

const ACADEMIC_CONTEXT_PATTERN =
  /(?:correspond(?:ing|ence)|通讯作者|通信作者|作者单位|作者简介|affiliation|department of|university|institute|school of|college|journal|doi|pmid|clinical\s*trial|注册号|\bnct\d{6,}|期刊|参考文献|\breferences?\b|e-?mail\s*(?:address|correspondence)|联系邮箱|作者邮箱)/iu;

const PERSONAL_CONTEXT_PATTERN =
  /(?:患者|病人|受试者|家属|本人|个人|姓名|病历|住院|就诊|身份证|手机号|联系电话|联系人|住址|家庭住址)/u;

function privacySentenceAt(text: string, index: number, length: number, limit = 320): string {
  const start = Math.max(
    text.lastIndexOf('。', index - 1),
    text.lastIndexOf('！', index - 1),
    text.lastIndexOf('？', index - 1),
    text.lastIndexOf('\n', index - 1),
  );
  const ends = [
    text.indexOf('。', index + length),
    text.indexOf('！', index + length),
    text.indexOf('？', index + length),
    text.indexOf('\n', index + length),
  ].filter((value) => value >= 0);
  const end = ends.length ? Math.min(...ends) + 1 : text.length;
  return text.slice(Math.max(0, start + 1), end).trim().slice(0, limit);
}

const isAcademicContact = (text: string, match: RegExpExecArray): boolean => {
  const context = privacySentenceAt(text, match.index, match[0].length);
  return ACADEMIC_CONTEXT_PATTERN.test(context) && !PERSONAL_CONTEXT_PATTERN.test(context);
};

export const PRIVACY_PATTERNS: PrivacyRule[] = [
  {
    label: '手机号码',
    pattern: /(?<![A-Za-z0-9])1[3-9]\d{9}(?![A-Za-z0-9])/gu,
    accept: (text, match) => !isAcademicContact(text, match),
  },
  {
    label: '身份证号码',
    pattern:
      /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/gu,
  },
  {
    label: '电子邮箱',
    pattern: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu,
    accept: (text, match) => {
      const context = privacySentenceAt(text, match.index, match[0].length);
      if (ACADEMIC_CONTEXT_PATTERN.test(context)) return false;
      return PERSONAL_CONTEXT_PATTERN.test(context);
    },
  },
  {
    label: '住址信息',
    pattern: /(?:住址|家庭住址|现住址|联系地址|地址)\s*[:：]\s*[^\n，。；;]{4,80}/gu,
  },
  {
    label: '病历或就诊编号',
    pattern:
      /(?:病历号|病案号|住院号|门诊号|就诊号|就诊卡号|MRN|ID号)\s*[:：]?\s*[A-Za-z0-9-]{4,40}/giu,
    accept: (text, match) => {
      const context = privacySentenceAt(text, match.index, match[0].length);
      if (
        /(?:doi|pmid|issn|nct\d{6,}|clinicaltrials\.gov)/iu.test(context) &&
        !/(?:病历|住院|门诊|患者|病人|受试者)/u.test(context)
      ) {
        return false;
      }
      return true;
    },
  },
  {
    label: '患者姓名',
    pattern: /(?:患者姓名|病人姓名|患者|病人)\s*[:：]\s*[\u4e00-\u9fa5]{2,4}/gu,
  },
  {
    label: '就诊记录',
    pattern: /(?:就诊记录|入院记录|出院小结|住院记录|门诊病历)\s*[:：]?\s*[^\n。；;]{4,80}/gu,
  },
];

const maskSensitive = (value: string): string =>
  value
    .replace(/\d{5,}/gu, (digits: string) => `${'*'.repeat(Math.max(0, digits.length - 2))}${digits.slice(-2)}`)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, '[邮箱已隐藏]')
    .slice(0, 120);

function execAccepted(rule: PrivacyRule, text: string): RegExpExecArray | null {
  rule.pattern.lastIndex = 0;
  let match = rule.pattern.exec(text);
  while (match) {
    if (!rule.accept || rule.accept(text, match)) return match;
    match = rule.pattern.exec(text);
  }
  return null;
}

export function detectPrivacyIssues(text: string): PrivacyFinding[] {
  const source = String(text || '');
  const found: PrivacyFinding[] = [];
  for (const rule of PRIVACY_PATTERNS) {
    const match = execAccepted(rule, source);
    if (!match) continue;
    found.push({
      label: rule.label,
      excerpt: maskSensitive(privacySentenceAt(source, match.index, match[0].length, 120)),
    });
    if (found.length >= 4) break;
  }
  return found;
}

export function redactAllSensitive(text: string): string {
  let output = String(text || '');
  for (const rule of PRIVACY_PATTERNS) {
    output = output.replace(rule.pattern, (match: string, ...args: unknown[]): string => {
      const offsetArg = args[args.length - 2];
      const offset = typeof offsetArg === 'number' ? offsetArg : 0;
      const fake = [match] as unknown as RegExpExecArray;
      fake.index = offset;
      fake.input = output;
      if (rule.accept && !rule.accept(output, fake)) return match;
      return `${rule.label}：[已脱敏]`;
    });
  }
  return output;
}
