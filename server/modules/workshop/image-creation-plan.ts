export interface ImageCreationPlan {
  subject: string;
  prompt: string;
  analysis: string;
}

const SECTION_LABELS = ['主题', '参考图理解', '创作方案', '生成提示词', '用户需求'];

function cleanLine(line: string): string {
  return line
    .replace(/^#{1,6}\s*/u, '')
    .replace(/\*\*/gu, '')
    .trim();
}

function sectionOf(raw: string, label: string): string {
  const lines = String(raw || '')
    .replace(/\r/gu, '')
    .split('\n');
  let start = -1;
  let inline = '';
  for (let index = 0; index < lines.length; index += 1) {
    const cleaned = cleanLine(lines[index]);
    const match = new RegExp(`^${label}\\s*[：:]\\s*(.*)$`, 'u').exec(cleaned);
    if (match) {
      start = index;
      inline = match[1].trim();
      for (const item of SECTION_LABELS) {
        if (item === label) continue;
        const cut = inline.search(new RegExp(`(?:^|\\s|；|;)${item}\\s*[：:]`, 'u'));
        if (cut >= 0) inline = inline.slice(0, cut).trim();
      }
      break;
    }
  }
  if (start < 0) return '';
  const collected: string[] = inline ? [inline] : [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const cleaned = cleanLine(lines[index]);
    const nextLabel = SECTION_LABELS.find((item: string) =>
      new RegExp(`^${item}\\s*[：:]`, 'u').test(cleaned),
    );
    if (nextLabel) break;
    const followingLabel = SECTION_LABELS.find((item: string) =>
      new RegExp(`\\s${item}\\s*[：:]`, 'u').test(cleaned),
    );
    if (followingLabel) {
      collected.push(cleaned.slice(0, cleaned.search(new RegExp(`\\s${followingLabel}\\s*[：:]`, 'u'))).trim());
      break;
    }
    collected.push(lines[index].trim());
  }
  return collected.join('\n').trim();
}

export function buildImageCreationPlannerPrompt(
  imageCount: number,
  instruction: string,
): string {
  const count = Math.max(1, imageCount);
  const order =
    count > 1
      ? `图1、图2${count > 2 ? `……图${count}` : ''}`
      : '图1';
  return [
    `你是图片创作策划助手。本次共提供 ${count} 张参考图，按上传顺序分别对应${order}。`,
    '请先逐张看清每张图的主体、画风、构图、配色、文字和关键元素，再结合用户需求给出可直接用于图片生成的创作方案与提示词。',
    '要求：',
    `1. 必须逐张描述你实际看到的内容，不能遗漏任何一张，也不能把 ${count > 1 ? '多张图' : '图片'}混成一张。`,
    '2. 生成提示词必须是一段完整、具体、可直接交给图片生成模型的中文描述，明确说明每张参考图中的哪些元素要保留、如何融合或组合、画面风格与构图。',
    '3. 如果参考图里有可辨认的文字，请原样写出；没有文字不要编造。',
    '4. 不要寒暄，不要输出 Markdown 代码块，严格按以下四行标签输出（标签后可换行）：',
    '主题：一句话概括本次创作',
    '参考图理解：图1：...；图2：...',
    '创作方案：风格：...；主体：...；元素与文字：...；构图与比例：...',
    '生成提示词：...',
    '',
    `用户需求：${String(instruction || '').trim().slice(0, 1000)}`,
  ].join('\n');
}

export function parseImageCreationPlan(raw: string, imageCount: number): ImageCreationPlan {
  const text = String(raw || '').trim();
  const subjectLine = sectionOf(text, '主题').split('\n').map(cleanLine).find(Boolean) || '';
  const subject =
    subjectLine.replace(/^["“”'「」]+|["“”'「」]+$/gu, '').slice(0, 60) ||
    (imageCount > 1 ? '多图融合创作' : '图片创作');
  const understanding = sectionOf(text, '参考图理解');
  const plan = sectionOf(text, '创作方案');
  const generation = sectionOf(text, '生成提示词') || plan || text;
  const count = Math.max(1, imageCount);
  const order =
    count > 1
      ? `按上传顺序对应图1、图2${count > 2 ? `……图${count}` : ''}`
      : '图1';
  const intro =
    count > 1
      ? `请严格参考提供的 ${count} 张图片（${order}），将它们融合创作成一张新图片，不要遗漏任何一张参考图的关键特征。`
      : '请严格参考提供的图片进行创作。';
  const parts = [
    intro,
    understanding ? `参考图理解：${understanding.slice(0, 900)}` : '',
    plan ? `创作方案：${plan.slice(0, 900)}` : '',
    generation ? `生成提示词：${generation.slice(0, 1800)}` : '',
  ].filter(Boolean);
  return {
    subject,
    prompt: parts.join('\n\n').slice(0, 3600),
    analysis: text,
  };
}
