import { linkMentions } from "./im-mentions.js";
import { imLocaleOf, imText } from "./im-texts.js";
import { OPTION_FIELD_PREFIX, OTHER_FIELD } from "./feishu-card.js";
import { richElements, richInline, userToken, type RichTextBlock } from "./slack-rich-text.js";
import type { ImRich, ImRichMenuItem, ImRichSender } from "./types.js";

/**
 * 把与平台无关的 ImRich 画成 Slack 的顶层 text + 顶层 blocks。
 * 永远不用 attachments：Slack 的 attachments（旧式卡片）会把内容在频道里重复显示一遍（和 blocks 并存时尤其明显），
 * 所以这里只出 header / rich_text / section / context / actions / divider 这几种 block。
 * 正文一律用 rich_text（见 slack-rich-text.ts）。
 */

export type SlackBlock = Record<string, unknown>;
export type SlackMessage = { text: string; blocks: SlackBlock[] };

/** Slack 的限制：一条消息最多 50 个 block；section 文字 3000；actions 里最多 25 个元素；按钮 value 2000 */
const MAX_BLOCKS = 50;
const SECTION_TEXT = 2900;
const CONTEXT_TEXT = 2900;
const MAX_ACTIONS = 25;
const BUTTON_VALUE_MAX = 2000;
const BUTTON_TEXT_MAX = 75;
/** 「⋯」（overflow）最多 5 项，再多改用下拉框；两者每项的 value 都不能超过 150 */
const OVERFLOW_MAX = 5;
const OPTION_VALUE_MAX = 150;
const HEADER_TEXT = 150;

/** 文字里的 & < > 要转义，免得 Agent 写出来的 <!channel>、<@U…> 变成真提及 */
export function slackEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const placeholder = (index: number) => `\uE000${index}\uE000`;

/**
 * Markdown → Slack mrkdwn。代码块、行内代码原样保留（只转义 & < >）；
 * 链接 [字](url) → <url|字>；**粗体** → *粗体*；*斜体* → _斜体_；标题 → 粗体行；列表点 → •；表格 → 代码块
 */
export function slackMrkdwn(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let fence = false;
  let table: string[] = [];
  const flushTable = () => {
    if (!table.length) return;
    out.push("```", ...table.map(slackEscape), "```");
    table = [];
  };
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      flushTable();
      fence = !fence;
      out.push(line.trim().startsWith("```") ? line.trim().replace(/^```\w+/, "```") : line);
      continue;
    }
    if (fence) {
      out.push(slackEscape(line));
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      table.push(line);
      continue;
    }
    flushTable();
    out.push(inline(line));
  }
  flushTable();
  if (fence) out.push("```");
  return out.join("\n");
}

function inline(line: string): string {
  const keep: string[] = [];
  const hold = (value: string) => {
    keep.push(value);
    return placeholder(keep.length - 1);
  };
  let text = line
    // 行内代码
    .replace(/`([^`\n]+)`/g, (_whole, code: string) => hold(`\`${slackEscape(code)}\``))
    // 链接：只放行 http(s)、mailto
    .replace(
      /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)\)/g,
      (_whole, label, url: string) =>
        hold(`<${url.replace(/[<>|]/g, "")}|${slackEscape(label as string).replace(/\|/g, "¦")}>`),
    )
    // 裸网址
    .replace(/(?<![<|(])\bhttps?:\/\/[^\s<>)]+/g, (url) => hold(`<${url.replace(/[|]/g, "")}>`));
  const quote = /^\s*>\s?/.exec(text);
  if (quote) text = text.slice(quote[0].length);
  text = slackEscape(text);
  const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(text);
  if (heading) text = hold(`*${heading[1]!.replace(/\*+/g, "")}*`);
  text = text
    .replace(/^(\s*)[-*+]\s+/, "$1• ")
    .replace(/\*\*([^*\n]+)\*\*/g, (_whole, body: string) => hold(`*${body}*`))
    .replace(/__([^_\n]+)__/g, (_whole, body: string) => hold(`*${body}*`))
    .replace(/(?<![\w*])\*([^*\n]+)\*(?![\w*])/g, "_$1_")
    .replace(/~~([^~\n]+)~~/g, "~$1~");
  if (quote) text = `> ${text}`;
  return text.replace(/\uE000(\d+)\uE000/g, (_whole, index: string) => keep[Number(index)] ?? "");
}

/** 一段 mrkdwn 切成 ≤limit 的几段（尽量在换行处断，不把代码块拦腰截断） */
export function splitMrkdwn(text: string, limit = SECTION_TEXT): string[] {
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let rest = text;
  let open = false;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = limit;
    let head = rest.slice(0, cut);
    rest = rest.slice(cut).replace(/^\n/, "");
    const fences = (head.match(/```/g) ?? []).length;
    if (open) head = `\`\`\`\n${head}`;
    if ((fences + (open ? 1 : 0)) % 2 === 1) {
      head += "\n```";
      open = true;
    } else open = false;
    parts.push(head);
  }
  parts.push(open ? `\`\`\`\n${rest}` : rest);
  return parts;
}

const TONE_ICON: Record<ImRich["tone"], string> = {
  reply: "",
  mention: ":bell: ",
  question: ":question: ",
  warning: ":warning: ",
  danger: ":no_entry: ",
  approval: ":lock: ",
  digest: ":inbox_tray: ",
};

const STEP_ICON: Record<NonNullable<ImRich["steps"]>[number]["state"], string> = {
  queued: ":white_circle:",
  running: ":hourglass_flowing_sand:",
  waiting: ":raised_hand:",
  done: ":white_check_mark:",
  failed: ":x:",
};

const section = (text: string, extra: SlackBlock = {}): SlackBlock => ({
  type: "section",
  text: { type: "mrkdwn", text },
  ...extra,
});
const context = (text: string): SlackBlock => ({
  type: "context",
  elements: [{ type: "mrkdwn", text: text.slice(0, CONTEXT_TEXT) }],
});

function button(
  label: string,
  index: number,
  value: Record<string, string> | undefined,
  style?: "primary" | "danger",
  url?: string,
): SlackBlock | undefined {
  const encoded = value ? JSON.stringify(value) : undefined;
  if (encoded && encoded.length > BUTTON_VALUE_MAX) return undefined;
  return {
    type: "button",
    action_id: `hive_${index}`,
    text: { type: "plain_text", text: label.slice(0, BUTTON_TEXT_MAX) || "·", emoji: true },
    ...(encoded ? { value: encoded } : {}),
    ...(url ? { url } : {}),
    ...(style ? { style } : {}),
  };
}

/**
 * 次要操作收成一个元素，不和主按钮抢眼（手机上每个按钮占一整行）。
 * 选中一项等于点了那个按钮：value 同样是 JSON，回传在 selected_option.value
 */
function menuOf(items: ImRichMenuItem[], index: number, placeholder: string): SlackBlock {
  const options = items.map((item) => ({
    text: { type: "plain_text", text: item.label.slice(0, BUTTON_TEXT_MAX) || "·", emoji: true },
    value: JSON.stringify(item.value),
  }));
  const action_id = `hive_${index}`;
  return options.length <= OVERFLOW_MAX
    ? { type: "overflow", action_id, options }
    : {
        type: "static_select",
        action_id,
        placeholder: { type: "plain_text", text: placeholder },
        options: options.slice(0, 100),
      };
}

/** 按钮的 action_id 是 hive_<序号>，点击时用 value 里的 JSON 还原成 ImAction.value */
export function actionValueOf(value: string | undefined): Record<string, string> | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const entries = Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    );
    return Object.fromEntries(entries);
  } catch {
    return undefined;
  }
}

/**
 * 卡片上点「提交」时，把消息里勾选框和输入框的当前值（payload.state.values）还原成 ImAction.form：
 * 勾选的选项 → opt_<选项字母>: true，「其它」输入框 → other
 */
export function formOfState(state: unknown): Record<string, unknown> | undefined {
  const values = (
    state as { values?: Record<string, Record<string, Record<string, unknown>>> } | undefined
  )?.values;
  if (!values) return undefined;
  const form: Record<string, unknown> = {};
  for (const block of Object.values(values)) {
    for (const [actionId, element] of Object.entries(block)) {
      if (actionId === "hive_pick") {
        const picked = (element.selected_options as Array<{ value?: string }> | undefined) ?? [];
        for (const option of picked)
          if (option.value) form[`${OPTION_FIELD_PREFIX}${option.value}`] = true;
      } else if (
        actionId === "hive_other" &&
        typeof element.value === "string" &&
        element.value.trim()
      ) {
        form[OTHER_FIELD] = element.value.trim();
      }
    }
  }
  return form;
}

/** Slack 提及：<@用户 ID>，ID 只留字母数字 */
const slackAt = (id: string) => `<@${id.replace(/[^A-Za-z0-9]/g, "")}>`;

const header = (text: string): SlackBlock => ({
  type: "header",
  text: { type: "plain_text", text: text.slice(0, HEADER_TEXT), emoji: true },
});
const richBlock = (elements: RichTextBlock["elements"]): RichTextBlock => ({
  type: "rich_text",
  elements,
});
const boldLine = (text: string) => ({
  type: "rich_text_section",
  elements: [{ type: "text", text, style: { bold: true } }],
});

/** 序号只在网页上有用，Slack 上不显示 */
const withoutSeq = (text: string) => text.replace(/(^|· )#\d+(?: · |$)/, "$1");

/**
 * 谁说的：内文上方一行小灰字「名字 · 时间」。
 * compact（block 超过上限时）改成一行 rich_text，能和正文并进同一个 block
 */
function speaker(parts: Array<string | undefined>, icon: string, compact: boolean): SlackBlock {
  const line = parts.filter(Boolean).join(" · ");
  if (!compact) return context(`${icon}${slackEscape(line)}`);
  return richBlock([{ type: "rich_text_section", elements: [{ type: "text", text: line }] }]);
}

const senderLine = (sender: ImRichSender) => [
  sender.name,
  sender.room,
  sender.time ?? withoutSeq(sender.meta),
  ...(sender.tags ?? []).map((tag) => tag.text),
];

/**
 * 正文第一行整行是粗体时拿出来当大标题。header 只能放纯文字、最多 150 字：
 * 超长、带链接或提及的照旧留在正文里（不截断）
 */
function headline(markdown: string): { title: string; rest: string } | undefined {
  const [first = "", ...others] = markdown.trim().split("\n");
  const bold = /^\*\*((?:(?!\*\*).)+)\*\*$/.exec(first.trim());
  if (!bold) return undefined;
  let title = "";
  for (const part of richInline(bold[1]!)) {
    if (part.type !== "text") return undefined;
    title += part.text;
  }
  if (!title.trim() || title.length > HEADER_TEXT) return undefined;
  return { title, rest: others.join("\n").trim() };
}

/** 超过 50 个 block 时：去掉分隔线，相邻的 rich_text、灰字各自并成一个，内容一字不丢 */
function mergeBlocks(blocks: SlackBlock[]): SlackBlock[] {
  const out: SlackBlock[] = [];
  for (const block of blocks) {
    if (block.type === "divider") continue;
    const last = out.at(-1);
    if (block.type === "rich_text" && last?.type === "rich_text") {
      (last.elements as unknown[]).push(
        { type: "rich_text_section", elements: [{ type: "text", text: "\n" }] },
        ...(block.elements as unknown[]),
      );
    } else if (
      block.type === "context" &&
      last?.type === "context" &&
      (last.elements as unknown[]).length + (block.elements as unknown[]).length <= 10
    ) {
      (last.elements as unknown[]).push(...(block.elements as unknown[]));
    } else {
      out.push(Array.isArray(block.elements) ? { ...block, elements: [...block.elements] } : block);
    }
  }
  return out;
}

export function renderSlackRich(rich: ImRich): SlackMessage {
  let blocks = layout(rich, false);
  if (blocks.length > MAX_BLOCKS) blocks = mergeBlocks(layout(rich, true));
  if (blocks.length > MAX_BLOCKS) {
    blocks.length = MAX_BLOCKS - 1;
    blocks.push(context("…"));
  }
  // 通知预览显示的是这段文字，里面的 ** 会原样露出来
  return { text: (rich.summary || rich.title).replace(/\*\*/g, ""), blocks };
}

function layout(rich: ImRich, compact: boolean): SlackBlock[] {
  const mrkdwn = (markdown: string) =>
    linkMentions(slackMrkdwn(markdown), rich.mentions, (mention) => slackAt(mention.id));
  const markdownElements = (markdown: string) =>
    richElements(linkMentions(markdown, rich.mentions, (mention) => userToken(mention.id)));
  // 太长的正文先在换行处切开，一段一个 rich_text block
  const richParts = (markdown: string) =>
    splitMrkdwn(markdown)
      .map(markdownElements)
      .filter((elements) => elements.length);
  // 一条消息的正文：第一行是结论（整行粗体）时用大标题
  const message = (markdown: string): SlackBlock[] => {
    // 先认提及再判断：带提及的行放不进 header
    const head = headline(
      linkMentions(markdown, rich.mentions, (mention) => userToken(mention.id)),
    );
    const title = head ? [compact ? richBlock([boldLine(head.title)]) : header(head.title)] : [];
    return [...title, ...richParts(head ? head.rest : markdown).map(richBlock)];
  };
  const blocks: SlackBlock[] = [];

  // 第一行：发消息的人 / Agent，或卡片标题
  if (rich.sender) {
    blocks.push(speaker(senderLine(rich.sender).concat(rich.tag), TONE_ICON[rich.tone], compact));
  } else {
    blocks.push(
      section(
        `${TONE_ICON[rich.tone]}*${slackEscape(rich.title)}*${
          rich.tag ? `  \`${slackEscape(rich.tag)}\`` : ""
        }`,
      ),
    );
    const sub = [rich.room ? `#${rich.room}` : "", withoutSeq(rich.subtitle ?? "")]
      .filter(Boolean)
      .join(" · ");
    if (sub) blocks.push(context(slackEscape(sub)));
  }
  if (rich.otherRoom) blocks.push(context(`#${slackEscape(rich.otherRoom.name)}`));
  if (rich.moved) blocks.push(context(slackEscape(rich.moved.text)));

  const at = (rich.atUsers ?? []).map((user) => ({
    type: "user",
    user_id: user.id.replace(/[^A-Za-z0-9]/g, ""),
  }));
  const quote = () => {
    if (!rich.quote) return;
    blocks.push(context(`*${slackEscape(rich.quote.label)}*`));
    for (const elements of richParts(rich.quote.text.replace(/^(?!>)/gm, "> "))) {
      blocks.push(richBlock(elements));
    }
  };
  const fields = () => {
    if (!rich.fields?.length) return;
    for (let at = 0; at < rich.fields.length; at += 10) {
      blocks.push({
        type: "section",
        fields: rich.fields.slice(at, at + 10).map((field) => ({
          type: "mrkdwn",
          text: `*${slackEscape(field.label)}*\n${mrkdwn(field.value)}`.slice(0, 1990),
        })),
      });
    }
  };
  if (!rich.quote?.afterFields) quote();
  fields();
  if (rich.quote?.afterFields) quote();

  const body = rich.body ? message(rich.body) : [];
  if (at.length) {
    const mentioned = at.flatMap((user) => [user, { type: "text", text: " " }]);
    const target = body.find((block) => block.type === "rich_text");
    const first = (target?.elements as Array<Record<string, unknown>> | undefined)?.[0];
    if (first?.type === "rich_text_section") {
      (first.elements as unknown[]).unshift(...mentioned);
    } else {
      const lead = { type: "rich_text_section", elements: mentioned };
      if (target) (target.elements as unknown[]).unshift(lead);
      else body.push(richBlock([lead]));
    }
  }
  blocks.push(...body);

  const settled = Boolean(rich.resolved || rich.moved);
  if (rich.options?.length) {
    const picked = new Set(rich.selected ?? []);
    blocks.push(
      section(
        rich.options
          .map(
            (option) =>
              `${picked.has(option.key) ? ":white_check_mark: " : ""}*${slackEscape(option.key)}*  ${slackEscape(option.label)}`,
          )
          .join("\n"),
      ),
    );
  }
  if (rich.steps?.length) {
    blocks.push(
      section(
        rich.steps
          .map(
            (step) =>
              `${STEP_ICON[step.state]} ${slackEscape(step.label)}${step.detail ? ` — ${slackEscape(step.detail)}` : ""}`,
          )
          .join("\n"),
      ),
    );
  }
  for (const item of rich.sections ?? []) {
    blocks.push({ type: "divider" });
    const mentioned = item.sender?.tags?.some((tag) => tag.color === "wathet");
    blocks.push(
      speaker(
        item.sender ? senderLine(item.sender) : [item.title, withoutSeq(item.subtitle ?? "")],
        mentioned ? TONE_ICON.mention : "",
        compact,
      ),
      ...message(item.body),
    );
  }
  for (const detail of rich.details ?? []) {
    blocks.push(richBlock([boldLine(detail.title)]));
    for (const elements of richParts(detail.body)) blocks.push(richBlock(elements));
  }
  if (rich.attachments?.length) {
    blocks.push(
      context(
        rich.attachments
          .map((file) => `:paperclip: ${slackEscape(file.name)} (${slackEscape(file.size)})`)
          .join("\n"),
      ),
    );
  }
  if (rich.note) blocks.push(context(mrkdwn(rich.note)));

  if (rich.resolved) {
    blocks.push(
      context(
        `${rich.resolved.ok ? ":white_check_mark:" : ":information_source:"} ${slackEscape(rich.resolved.text)}`,
      ),
    );
  } else if (settled) {
    // 已经重新发到下面：这张只留文字，按钮在下面那张上
  } else {
    // 可点的按钮：主操作在前，下拉里的其余选项接在后面，次要操作收进末尾的「⋯」，一共不超过 25 个
    const elements: SlackBlock[] = [];
    let index = 0;
    const add = (
      label: string,
      value: Record<string, string> | undefined,
      style?: "primary" | "danger",
      url?: string,
    ) => {
      if (elements.length >= MAX_ACTIONS) return;
      const made = button(label, index, value, style, url);
      if (made) {
        elements.push(made);
        index += 1;
      }
    };
    // 提问可以直接在卡片上作答：单选每项一个按钮；能另填「其它」或多选时加输入框 / 勾选框和「提交」
    if (rich.choice && rich.options?.length) {
      const locale = imLocaleOf(rich.locale);
      const submit = imText(locale, "im.button.submit");
      if (rich.choice.multiple) {
        blocks.push({
          type: "actions",
          block_id: "hive_pick",
          elements: [
            {
              type: "checkboxes",
              action_id: "hive_pick",
              options: rich.options.slice(0, 10).map((option) => ({
                value: option.key.slice(0, 70),
                text: {
                  type: "mrkdwn",
                  text: `*${slackEscape(option.key)}*  ${slackEscape(option.label).slice(0, 140)}`,
                },
              })),
            },
          ],
        });
      } else {
        for (const option of rich.options) {
          add(`${option.key}. ${option.label}`, { do: "answer", key: option.key });
        }
      }
      if (rich.choice.multiple || rich.choice.other !== false) {
        blocks.push({
          type: "input",
          block_id: "hive_other",
          optional: true,
          label: { type: "plain_text", text: imText(locale, "im.card.otherAnswer") },
          element: { type: "plain_text_input", action_id: "hive_other", max_length: 1000 },
        });
        add(submit, { do: "answer_form" }, "primary");
      }
    }
    // 「回复它」本来就会先切到那个房间：同一张卡片上的「切到 #房间」收进「⋯」
    const follows = rich.actions?.some((action) => action.value.do === "follow");
    const tucked = (action: { value: Record<string, string> }) =>
      Boolean(follows) && action.value.do === "goto";
    for (const action of rich.actions ?? []) {
      if (tucked(action)) continue;
      add(
        action.label,
        action.value,
        action.style === "primary" ? "primary" : action.style === "danger" ? "danger" : undefined,
      );
    }
    if (rich.link?.button) add(rich.link.label, undefined, "primary", rich.link.url);
    for (const item of rich.more?.actions ?? []) add(item.label, item.value);
    const menu = [...(rich.actions ?? []).filter(tucked), ...(rich.menu ?? [])];
    const fits = menu.filter((item) => JSON.stringify(item.value).length <= OPTION_VALUE_MAX);
    // 放不进「⋯」的（value 太长）照旧是按钮
    for (const item of menu) if (!fits.includes(item)) add(item.label, item.value);
    if (fits.length) {
      if (elements.length >= MAX_ACTIONS) elements.pop();
      elements.push(menuOf(fits, index, imText(imLocaleOf(rich.locale), "im.botMenu.more")));
    }
    for (let from = 0; from < elements.length; from += 5) {
      blocks.push({ type: "actions", elements: elements.slice(from, from + 5) });
    }
    if (rich.link && !rich.link.button) {
      blocks.push(
        context(`<${rich.link.url.replace(/[<>|]/g, "")}|${slackEscape(rich.link.label)}>`),
      );
    }
    if (rich.pending) {
      blocks.push(
        context(
          `${slackEscape(rich.pending.text)}${
            rich.pending.link
              ? ` <${rich.pending.link.url.replace(/[<>|]/g, "")}|${slackEscape(rich.pending.link.label)}>`
              : ""
          }`,
        ),
      );
    }
  }
  if (rich.footer) blocks.push(context(mrkdwn(rich.footer)));
  return blocks;
}
