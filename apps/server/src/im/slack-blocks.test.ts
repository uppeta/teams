import { describe, expect, it } from "vitest";
import {
  actionValueOf,
  formOfState,
  renderSlackRich,
  slackMrkdwn,
  splitMrkdwn,
} from "./slack-blocks.js";
import { richElements, richInline } from "./slack-rich-text.js";
import type { ImRich } from "./types.js";

const base: ImRich = { title: "标题", tone: "reply", summary: "摘要" };
const textOf = (blocks: Array<Record<string, any>>) => JSON.stringify(blocks);
const plain = (value: any): string =>
  Array.isArray(value)
    ? value.map(plain).join("")
    : (value.text ?? (value.elements ? plain(value.elements) : ""));

describe("Markdown → Slack mrkdwn", () => {
  it("粗体、斜体、链接、标题、列表、删除线", () => {
    expect(slackMrkdwn("**粗** 和 *斜* 和 ~~删~~")).toBe("*粗* 和 _斜_ 和 ~删~");
    expect(slackMrkdwn("看 [文档](https://x.test/a?b=1&c=2)")).toBe(
      "看 <https://x.test/a?b=1&c=2|文档>",
    );
    expect(slackMrkdwn("# 大标题\n- 一\n* 二")).toBe("*大标题*\n• 一\n• 二");
    expect(slackMrkdwn("见 https://x.test/p")).toBe("见 <https://x.test/p>");
  });

  it("代码块、行内代码原样，里面的 & < > 转义；不认的链接协议不变成链接", () => {
    expect(slackMrkdwn("用 `a<b` 比较")).toBe("用 `a&lt;b` 比较");
    expect(slackMrkdwn("```ts\nconst x = **a** < 1;\n```")).toBe(
      "```\nconst x = **a** &lt; 1;\n```",
    );
    expect(slackMrkdwn("[点我](javascript:alert(1))")).not.toContain("<javascript");
  });

  it("Agent 写的 <!channel>、<@U123> 不会变成真提及", () => {
    expect(slackMrkdwn("通知 <!channel> 和 <@U123>")).toBe(
      "通知 &lt;!channel&gt; 和 &lt;@U123&gt;",
    );
  });

  it("表格收进代码块；引用行保留", () => {
    expect(slackMrkdwn("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(
      "```\n| a | b |\n|---|---|\n| 1 | 2 |\n```",
    );
    expect(slackMrkdwn("> 引用")).toBe("> 引用");
  });

  it("长文字在换行处切开，被切开的代码块各自补全围栏", () => {
    const parts = splitMrkdwn(`\`\`\`\n${"line\n".repeat(30)}\`\`\``, 60);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect((part.match(/```/g) ?? []).length % 2).toBe(0);
    expect(parts.every((part) => part.length <= 80)).toBe(true);
  });
});

describe("ImRich → Slack blocks", () => {
  it("只出顶层 text 和 blocks，不出 attachments；text 是摘要", () => {
    const message = renderSlackRich({
      ...base,
      body: "正文",
      fields: [{ label: "原因", value: "测试" }],
      quote: { label: "任务", text: "做点事" },
      footer: "直接打字就是接着问它",
    });
    expect(message.text).toBe("摘要");
    expect(message).not.toHaveProperty("attachments");
    const types = new Set(message.blocks.map((block) => block.type));
    expect(
      [...types].every((type) =>
        ["rich_text", "section", "context", "actions", "divider"].includes(String(type)),
      ),
    ).toBe(true);
    const json = textOf(message.blocks);
    expect(json).toContain("*标题*");
    expect(json).toContain("正文");
    expect(json).toContain('"type":"rich_text_quote"');
    expect(json).toContain("做点事");
    expect(json).toContain("*原因*");
  });

  it("发送者那一行：一行小灰字「名字 · 时间」，不显示序号、不画标题", () => {
    const message = renderSlackRich({
      ...base,
      sender: { name: "rd-claude", meta: "build · #12 · 19:53" },
    });
    expect(message.blocks[0]).toEqual({
      type: "context",
      elements: [{ type: "mrkdwn", text: "rd-claude · build · 19:53" }],
    });
    expect(textOf(message.blocks)).not.toContain("#12");
    expect(textOf(message.blocks)).not.toContain("*标题*");
  });

  it("按钮：value 是 JSON，点击时能原样还原；样式对应；每 5 个一行；次要操作超过 5 项收成一个下拉框", () => {
    const message = renderSlackRich({
      ...base,
      actions: [
        { label: "允许", value: { do: "allow", id: "1" }, style: "primary" },
        { label: "拒绝", value: { do: "deny", id: "1" }, style: "danger" },
      ],
      menu: Array.from({ length: 30 }, (_value, index) => ({
        label: `更多 ${index}`,
        value: { do: "more", n: String(index) },
      })),
    });
    const actions = message.blocks.filter((block) => block.type === "actions") as Array<{
      elements: Array<Record<string, any>>;
    }>;
    expect(actions.length).toBe(1);
    expect(actions[0]!.elements).toHaveLength(3);
    const [allow, deny, more] = actions[0]!.elements;
    expect(more).toMatchObject({ type: "static_select", action_id: "hive_2" });
    expect(more!.options).toHaveLength(30);
    expect(allow).toMatchObject({ type: "button", style: "primary", action_id: "hive_0" });
    expect(deny).toMatchObject({ style: "danger" });
    expect(actionValueOf(allow!.value)).toEqual({ do: "allow", id: "1" });
    expect(actionValueOf("{坏")).toBeUndefined();
    expect(actionValueOf(JSON.stringify([1]))).toBeUndefined();
  });

  it("回复卡片：只有「回复它」是按钮，切房间和其他次要操作收进「⋯」", () => {
    const message = renderSlackRich({
      ...base,
      actions: [
        { label: "回覆 EDM", value: { do: "follow", agent: "EDM" }, style: "primary" },
        { label: "切到 #行銷 房間", value: { do: "goto", room: "marketing" } },
      ],
      menu: [
        { label: "改找別的 AI", value: { do: "to" } },
        { label: "超長", value: { do: "x", blob: "a".repeat(200) } },
      ],
    });
    const [row] = message.blocks.filter((block) => block.type === "actions") as Array<{
      elements: Array<Record<string, any>>;
    }>;
    expect(row!.elements.map((element) => element.text?.text ?? element.type)).toEqual([
      "回覆 EDM",
      "超長",
      "overflow",
    ]);
    const options = row!.elements[2]!.options as Array<{ value: string }>;
    expect(options.map((option) => actionValueOf(option.value))).toEqual([
      { do: "goto", room: "marketing" },
      { do: "to" },
    ]);
  });

  it("没有「回复它」时，切到别的房间仍是按钮", () => {
    const message = renderSlackRich({
      ...base,
      actions: [{ label: "切到 #行銷 房間", value: { do: "goto", room: "marketing" } }],
    });
    expect(message.blocks.at(-1)).toMatchObject({
      type: "actions",
      elements: [{ type: "button", text: { text: "切到 #行銷 房間" } }],
    });
  });

  it("太长的 value 的按钮跳过，不让整条消息被 Slack 拒绝", () => {
    const message = renderSlackRich({
      ...base,
      actions: [{ label: "大", value: { do: "x", blob: "a".repeat(2100) } }],
    });
    expect(message.blocks.some((block) => block.type === "actions")).toBe(false);
  });

  it("已处理：只留结论，去掉按钮", () => {
    const message = renderSlackRich({
      ...base,
      actions: [{ label: "允许", value: { do: "allow" } }],
      resolved: { text: "已允许", ok: true },
    });
    expect(message.blocks.some((block) => block.type === "actions")).toBe(false);
    expect(textOf(message.blocks)).toContain("已允许");
  });

  it("进度：每个 Agent 一行带状态图标", () => {
    const message = renderSlackRich({
      ...base,
      steps: [
        { label: "build", state: "running", detail: "跑测试" },
        { label: "qa", state: "done" },
      ],
    });
    expect(textOf(message.blocks)).toContain(":hourglass_flowing_sand: build — 跑测试");
    expect(textOf(message.blocks)).toContain(":white_check_mark: qa");
  });

  it("@ 发起人用 <@ID>，正文里认出的 @名字 换成真提及，其余的 < > 转义", () => {
    const message = renderSlackRich({
      ...base,
      body: "@mia 看下 <!here>",
      atUsers: [{ id: "U0MEMBER", name: "Mia" }],
      mentions: [{ id: "U0OWNER", name: "owner", token: "mia" }],
    });
    const json = textOf(message.blocks);
    expect((message.blocks.at(-1) as any).elements[0].elements).toEqual([
      { type: "user", user_id: "U0MEMBER" },
      { type: "text", text: " " },
      { type: "user", user_id: "U0OWNER" },
      { type: "text", text: " 看下 <!here>" },
    ]);
    expect(json).not.toContain('"type":"broadcast"');
  });

  it("超长正文切成多个 rich_text，一字不丢", () => {
    const body = "字".repeat(7000);
    const long = renderSlackRich({ ...base, body });
    const parts = long.blocks.filter((block) => block.type === "rich_text");
    expect(parts.length).toBeGreaterThan(2);
    expect(plain(parts)).toBe(body);
  });

  it("合并推送条数多到超过 50 个 block：并起来，每条内容和名字都还在", () => {
    const message = renderSlackRich({
      ...base,
      tone: "digest",
      sections: Array.from({ length: 60 }, (_value, index) => ({
        title: `t${index}`,
        body: `金额 **${index},000**，请勿付款`,
        sender:
          index % 2
            ? { name: "helper", meta: `#${index}`, time: `时刻${index};` }
            : { name: "财务", meta: `#${index}`, time: `时刻${index};` },
      })),
    });
    expect(message.blocks.length).toBeLessThanOrEqual(50);
    const json = textOf(message.blocks);
    for (let index = 0; index < 60; index += 1) {
      expect(json).toContain(`${index},000`);
      expect(json).toContain(`时刻${index};`);
    }
    expect(json).not.toContain("…");
  });

  it("粗体紧贴中文和全角标点：用 style.bold，不露星号", () => {
    const message = renderSlackRich({
      ...base,
      body: "「要确认」，**等负责人选，确认前请不要汇款**。但**另有一笔未付**的、（**12,000**）",
    });
    const elements = (message.blocks.at(-1) as any).elements[0].elements;
    expect(elements.filter((item: any) => item.style?.bold).map((item: any) => item.text)).toEqual([
      "等负责人选，确认前请不要汇款",
      "另有一笔未付",
      "12,000",
    ]);
    expect(textOf([message.blocks.at(-1)!])).not.toContain("*");
  });

  it("清单、链接、粗体里的链接和行内代码", () => {
    const [bullets, ordered] = richElements("- 一\n- **二**\n3. 三\n4. 四") as any[];
    expect(bullets).toMatchObject({ type: "rich_text_list", style: "bullet" });
    expect(bullets.elements).toHaveLength(2);
    expect(bullets.elements[1].elements[0]).toMatchObject({ text: "二", style: { bold: true } });
    expect(ordered).toMatchObject({ style: "ordered", offset: 2 });
    expect(richInline("见**[报告](https://x.test/a_b_c)**和 https://x.test/p。`a**b`")).toEqual([
      { type: "text", text: "见" },
      { type: "link", url: "https://x.test/a_b_c", text: "报告", style: { bold: true } },
      { type: "text", text: "和 " },
      { type: "link", url: "https://x.test/p" },
      { type: "text", text: "。" },
      { type: "text", text: "a**b", style: { code: true } },
    ]);
    expect(textOf(richInline("[点我](javascript:alert(1))") as any)).not.toContain('"link"');
    expect(richElements("```ts\nconst x = **a** < 1;\n```")).toEqual([
      {
        type: "rich_text_preformatted",
        elements: [{ type: "text", text: "const x = **a** < 1;" }],
      },
    ]);
    expect(richElements("")).toEqual([]);
  });

  it("合并多则：每则一行小灰字加内文，整行粗体的第一行是大标题；多个房间时灰字里带房间名", () => {
    const message = renderSlackRich({
      ...base,
      tone: "digest",
      sections: [
        {
          title: "a",
          body: "**🔴 要你决定｜场地费 100 元**\n选一个方案。",
          sender: { name: "财务", meta: "#8 · 14:16", time: "14:16" },
        },
        {
          title: "b",
          body: "收到",
          sender: {
            name: "助手",
            meta: "dev · #9 · 14:17",
            time: "14:17",
            room: "dev",
            tags: [{ text: "@你", color: "wathet" }],
          },
        },
      ],
    });
    const items = message.blocks.slice(1);
    expect(items.map((block) => block.type)).toEqual([
      "divider",
      "context",
      "header",
      "rich_text",
      "divider",
      "context",
      "rich_text",
    ]);
    expect(textOf([items[1]!])).toContain('"财务 · 14:16"');
    expect(items[2]).toMatchObject({ text: { text: "🔴 要你决定｜场地费 100 元" } });
    expect(textOf([items[5]!])).toContain(":bell: 助手 · dev · 14:17 · @你");
    expect(textOf(message.blocks)).not.toContain("#9");
  });

  it("header 的条件：第一行整行粗体；超过 150 字、带链接或提及、只有部分粗体时留在正文", () => {
    const of = (body: string) =>
      renderSlackRich({ ...base, body, mentions: [{ id: "U1", name: "o", token: "mia" }] }).blocks;
    const headers = (body: string) => of(body).filter((block) => block.type === "header");
    expect(headers("**结论**\n其余")).toHaveLength(1);
    expect(headers(`**${"长".repeat(150)}**`)).toHaveLength(1);
    for (const body of [
      `**${"长".repeat(151)}**`,
      "**看 [报告](https://x.test)**",
      "**见 https://x.test**",
      "**@mia 请看**",
      "**部分**粗体",
      "**一** 和 **二**",
      "正文\n**不是第一行**",
    ]) {
      expect(headers(body), body).toHaveLength(0);
      expect(textOf(of(body))).toContain('"bold":true');
    }
    expect(plain(of(`**${"长".repeat(151)}**`).slice(1))).toBe("长".repeat(151));
  });

  it("通知预览的文字不带 **", () => {
    expect(renderSlackRich({ ...base, summary: "财务：**结论**" }).text).toBe("财务：结论");
  });

  it("网页链接：普通是灰字链接，button 为真时是主按钮（带 url、不带 value）", () => {
    const plain = renderSlackRich({ ...base, link: { label: "网页", url: "https://h.test/#r" } });
    expect(textOf(plain.blocks)).toContain("<https://h.test/#r|网页>");
    const button = renderSlackRich({
      ...base,
      link: { label: "打开", url: "https://h.test/#r", button: true },
    });
    const element = (button.blocks.find((block) => block.type === "actions") as any).elements[0];
    expect(element).toMatchObject({ url: "https://h.test/#r", style: "primary" });
    expect(element.value).toBeUndefined();
  });

  it("提问：单选每项一个按钮（do=answer、key=选项字母），只认选项的题没有「其它」输入框", () => {
    const options = [
      { key: "A", label: "测试" },
      { key: "B", label: "正式" },
    ];
    const open = renderSlackRich({
      ...base,
      tone: "question",
      options,
      choice: { multiple: false },
    });
    const buttons = (open.blocks.filter((block) => block.type === "actions") as any[]).flatMap(
      (block) => block.elements,
    );
    expect(buttons.map((button) => actionValueOf(button.value))).toEqual([
      { do: "answer", key: "A" },
      { do: "answer", key: "B" },
      { do: "answer_form" },
    ]);
    expect(open.blocks.some((block) => block.type === "input")).toBe(true);
    const only = renderSlackRich({
      ...base,
      tone: "question",
      options,
      choice: { multiple: false, other: false },
    });
    expect(only.blocks.some((block) => block.type === "input")).toBe(false);
    expect(
      (only.blocks.filter((block) => block.type === "actions") as any[]).flatMap(
        (block) => block.elements,
      ),
    ).toHaveLength(2);
  });

  it("多选：勾选框加「其它」输入框和提交；提交时从 state 还原成 opt_X / other", () => {
    const message = renderSlackRich({
      ...base,
      tone: "question",
      options: [
        { key: "A", label: "一" },
        { key: "B", label: "二" },
      ],
      choice: { multiple: true },
    });
    const checkboxes = (message.blocks.find((block) => block.block_id === "hive_pick") as any)
      .elements[0];
    expect(checkboxes.options.map((option: { value: string }) => option.value)).toEqual(["A", "B"]);
    expect(
      formOfState({
        values: {
          hive_pick: { hive_pick: { selected_options: [{ value: "A" }, { value: "B" }] } },
          hive_other: { hive_other: { value: " 再看看 " } },
        },
      }),
    ).toEqual({ opt_A: true, opt_B: true, other: "再看看" });
    expect(formOfState({ values: { hive_other: { hive_other: { value: "" } } } })).toEqual({});
    expect(formOfState(undefined)).toBeUndefined();
  });

  it("已作答的提问：选中的选项打勾，不再有按钮；已重新发到下面的旧卡片也去掉按钮", () => {
    const answered = renderSlackRich({
      ...base,
      tone: "question",
      options: [
        { key: "A", label: "测试" },
        { key: "B", label: "正式" },
      ],
      choice: { multiple: false },
      selected: ["B"],
      resolved: { text: "已回答：B", ok: true },
    });
    expect(textOf(answered.blocks)).toContain(":white_check_mark: *B*");
    expect(answered.blocks.some((block) => block.type === "actions")).toBe(false);
    const moved = renderSlackRich({
      ...base,
      actions: [{ label: "重试", value: { do: "retry" } }],
      moved: { text: "已移到下方 ↓" },
    });
    expect(moved.blocks.some((block) => block.type === "actions")).toBe(false);
    expect(textOf(moved.blocks)).toContain("已移到下方");
  });
});
