/**
 * Markdown → Slack rich_text block。正文走 rich_text 而不是 mrkdwn：mrkdwn 的 *粗体* 紧贴中文、
 * 全角标点时 Slack 认不出、会露出星号；rich_text 的样式写在 style 字段里，不看前后是什么字。
 * text 元素按字面显示，不用转义，Agent 写的 <!channel>、<@U…> 也不会变成提及。
 */

type Style = { bold?: true; italic?: true; strike?: true; code?: true };
export type RichInline =
  | { type: "text"; text: string; style?: Style }
  | { type: "link"; url: string; text?: string; style?: Style }
  | { type: "user"; user_id: string };
export type RichElement = Record<string, unknown>;
export type RichTextBlock = { type: "rich_text"; elements: RichElement[] };

/** 提及在解析前先换成这个占位，解析时变成 user 元素 */
export const userToken = (id: string) => `\uE001${id.replace(/[^A-Za-z0-9]/g, "")}\uE001`;

type Rule = [RegExp, (match: RegExpExecArray, style: Style) => RichInline[]];

const styled = (style: Style) => (Object.keys(style).length ? { style: { ...style } } : {});
const textElement = (text: string, style: Style): RichInline[] =>
  text ? [{ type: "text", text, ...styled(style) }] : [];
const nest = (add: Style) => (match: RegExpExecArray, style: Style) =>
  richInline(match[1]!, { ...style, ...add });

const RULES: Rule[] = [
  [/\uE001([A-Za-z0-9]+)\uE001/, (match) => [{ type: "user", user_id: match[1]! }]],
  [/`([^`\n]+)`/, (match, style) => textElement(match[1]!, { ...style, code: true })],
  [
    /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)\)/,
    (match, style) => [{ type: "link", url: match[2]!, text: match[1]!, ...styled(style) }],
  ],
  // 裸网址：到空白、中文标点为止，句末的英文标点不算在内
  [
    /https?:\/\/[^\s<>()*\u3000-\u303f\uff00-\uffef]*[^\s<>()*.,;:!?'"\u3000-\u303f\uff00-\uffef]/,
    (match, style) => [{ type: "link", url: match[0], ...styled(style) }],
  ],
  [/\*\*(?=\S)(.+?)(?<=\S)\*\*/, nest({ bold: true })],
  [/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/, nest({ bold: true })],
  [/~~(?=\S)(.+?)(?<=\S)~~/, nest({ strike: true })],
  [/(?<![\w*])\*(?=[^\s*])([^*\n]+)(?<=\S)\*(?![\w*])/, nest({ italic: true })],
  [/(?<!\w)_(?=[^\s_])([^_\n]+)(?<=\S)_(?!\w)/, nest({ italic: true })],
];

/** 一行里的样式、链接、提及 */
export function richInline(text: string, style: Style = {}): RichInline[] {
  let first: { match: RegExpExecArray; rule: Rule } | undefined;
  for (const rule of RULES) {
    const match = rule[0].exec(text);
    if (match && (!first || match.index < first.match.index)) first = { match, rule };
  }
  if (!first) return textElement(text, style);
  const { match, rule } = first;
  return [
    ...textElement(text.slice(0, match.index), style),
    ...rule[1](match, style),
    ...richInline(text.slice(match.index + match[0].length), style),
  ];
}

const LIST = /^(\s*)(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/;

/** 段落、引用、列表、代码块、表格、标题 → rich_text 的元素 */
export function richElements(markdown: string): RichElement[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: RichElement[] = [];
  let paragraph: { type: string; lines: RichInline[][] } | undefined;
  let code: { kind: "fence" | "table"; lines: string[] } | undefined;
  let list: { key: string; items: RichElement[] } | undefined;

  const flushParagraph = () => {
    if (!paragraph) return;
    const elements = paragraph.lines.flatMap((line, index) => [
      ...(index ? textElement("\n", {}) : []),
      ...line,
    ]);
    if (elements.length) out.push({ type: paragraph.type, elements });
    paragraph = undefined;
  };
  const flushCode = () => {
    const text = code?.lines.join("\n");
    if (text) out.push({ type: "rich_text_preformatted", elements: [{ type: "text", text }] });
    code = undefined;
  };
  const addLine = (type: string, line: RichInline[]) => {
    list = undefined;
    if (paragraph?.type !== type) flushParagraph();
    paragraph ??= { type, lines: [] };
    paragraph.lines.push(line);
  };

  for (const line of lines) {
    const fence = /^\s*```/.test(line);
    if (code?.kind === "fence") {
      if (fence) flushCode();
      else code.lines.push(line);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (!code) {
        flushParagraph();
        list = undefined;
        code = { kind: "table", lines: [] };
      }
      code.lines.push(line);
      continue;
    }
    flushCode();
    if (fence) {
      flushParagraph();
      list = undefined;
      code = { kind: "fence", lines: [] };
      continue;
    }
    const item = LIST.exec(line);
    if (item) {
      flushParagraph();
      const [, spaces, bullet, number, body] = item;
      const indent = Math.min(Math.floor(spaces!.length / 2), 8);
      const style = bullet ? "bullet" : "ordered";
      const key = `${style}:${indent}`;
      if (list?.key !== key) {
        list = { key, items: [] };
        const offset = number ? Math.max(Number(number) - 1, 0) : 0;
        out.push({
          type: "rich_text_list",
          style,
          ...(indent ? { indent } : {}),
          ...(offset ? { offset } : {}),
          elements: list.items,
        });
      }
      const elements = richInline(body!);
      list.items.push({
        type: "rich_text_section",
        elements: elements.length ? elements : [{ type: "text", text: " " }],
      });
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      addLine("rich_text_quote", richInline(quote[1]!));
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    addLine(
      "rich_text_section",
      heading ? richInline(heading[1]!, { bold: true }) : richInline(line),
    );
  }
  flushCode();
  flushParagraph();
  return out;
}
