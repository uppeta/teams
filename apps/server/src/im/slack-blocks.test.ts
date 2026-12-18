import { describe, expect, it } from "vitest";
import {
  actionValueOf,
  formOfState,
  renderSlackRich,
  slackMrkdwn,
  splitMrkdwn,
} from "./slack-blocks.js";
import type { ImRich } from "./types.js";

const base: ImRich = { title: "标题", tone: "reply", summary: "摘要" };
const textOf = (blocks: Array<Record<string, any>>) => JSON.stringify(blocks);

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
        ["section", "context", "actions", "divider"].includes(String(type)),
      ),
    ).toBe(true);
    const json = textOf(message.blocks);
    expect(json).toContain("*标题*");
    expect(json).toContain("正文");
    expect(json).toContain("> 做点事");
    expect(json).toContain("*原因*");
  });

  it("发送者那一行：名字加灰字 meta，不画标题", () => {
    const message = renderSlackRich({
      ...base,
      sender: { name: "rd-claude", meta: "build · #12 · 19:53" },
    });
    expect(textOf(message.blocks)).toContain("*rd-claude*");
    expect(textOf(message.blocks)).toContain("build · #12 · 19:53");
    expect(textOf(message.blocks)).not.toContain("*标题*");
  });

  it("按钮：value 是 JSON，点击时能原样还原；样式对应；最多 25 个，每 5 个一行", () => {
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
    expect(actions.length).toBe(5);
    expect(actions.flatMap((block) => block.elements)).toHaveLength(25);
    const [allow, deny] = actions[0]!.elements;
    expect(allow).toMatchObject({ type: "button", style: "primary", action_id: "hive_0" });
    expect(deny).toMatchObject({ style: "danger" });
    expect(actionValueOf(allow!.value)).toEqual({ do: "allow", id: "1" });
    expect(actionValueOf("{坏")).toBeUndefined();
    expect(actionValueOf(JSON.stringify([1]))).toBeUndefined();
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
    expect(json).toContain("<@U0MEMBER> ");
    expect(json).toContain("<@U0OWNER> 看下 &lt;!here&gt;");
  });

  it("超长正文切成多段 section（每段不超过 3000 字）；block 总数不超过 50", () => {
    const long = renderSlackRich({ ...base, body: "字".repeat(7000) });
    const sections = long.blocks.filter((block) => block.type === "section") as Array<{
      text?: { text: string };
    }>;
    expect(sections.length).toBeGreaterThan(2);
    expect(sections.every((block) => (block.text?.text.length ?? 0) <= 3000)).toBe(true);
    const many = renderSlackRich({
      ...base,
      sections: Array.from({ length: 40 }, (_value, index) => ({ title: `t${index}`, body: "b" })),
    });
    expect(many.blocks.length).toBeLessThanOrEqual(50);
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
