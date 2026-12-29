/**
 * 文本统计：字数 / 词数 / 行数。
 *
 * 口径说明（Markdown 阅读器场景）：
 * - 字数 chars：去掉空白后的字符数（汉字、字母、数字、标点都算），按 Unicode 码点计，
 *   不会把 emoji 之类的代理对算成两个。
 * - 词数 words：西文按「字母数字串」切（`don't`、`v1.2` 这类算一个词），
 *   汉字/假名/谚文按「一个字=一个词」计 —— 中文没有空格分词，这是通用做法。
 * - 统计的是 Markdown 源文本，`#`、`**`、表格竖线这类语法符号也会计入字数，
 *   与 Typora / VS Code 等编辑器的口径一致（不做语法剥离，避免误伤正文）。
 */

export interface TextStats {
  chars: number;
  words: number;
  lines: number;
}

/**
 * 其他语言的词：连续字母、组合标记或数字，允许中间的撇号、连字符和
 * 小数点（don't、well-known、1.5、München）。CJK 汉字、假名、谚文按码点逐字计数，
 * 同时把附加组合标记留在对应字符上。
 */
const WORD_RE =
  /(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]\p{M}*)|[\p{L}\p{M}\p{N}]+(?:[.'’-][\p{L}\p{M}\p{N}]+)*/gu;

export function countText(text: string): TextStats {
  if (!text) return { chars: 0, words: 0, lines: 0 };

  const compact = text.replace(/\s+/g, "");
  // 按 Unicode 码点计数。for...of 能正确处理代理对，也不会把孤立代理减成 0。
  let chars = 0;
  for (const _char of compact) chars += 1;

  // CJK 分支逐字匹配，其他文字按词匹配。
  const words = text.match(WORD_RE)?.length ?? 0;
  const lines = text.split(/\r\n|\r|\n/).length;

  return { chars, words, lines };
}

/** 千分位格式化，如 12345 → "12,345" */
export function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}
