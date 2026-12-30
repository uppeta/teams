import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FAKE_APP_TOKEN,
  FAKE_BOT_ID,
  FAKE_BOT_TOKEN,
  FAKE_BOT_USER,
  FAKE_TEAM,
  FakeSlack,
} from "./fake-slack.js";
import { createSlackDriver, plainText, slackExternalId } from "./slack.js";
import type {
  ImAction,
  ImChannelDriver,
  ImInbound,
  ImRich,
  ImTransport,
  ImTransportEvents,
} from "./types.js";

const kv = { get: () => undefined, set: () => undefined, delete: () => undefined };
const CONFIG = {
  teamId: FAKE_TEAM,
  botUserId: FAKE_BOT_USER,
  botId: FAKE_BOT_ID,
  ownerActorId: "U0OWNER",
  identity: `${FAKE_TEAM}:${FAKE_BOT_USER}`,
};
const SECRET = JSON.stringify({ botToken: FAKE_BOT_TOKEN, appToken: FAKE_APP_TOKEN });

async function until<T>(check: () => T | undefined | false, timeoutMs = 2_000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = check();
    if (value !== undefined && value !== false) return value;
    if (Date.now() - started > timeoutMs) throw new Error("condition not met");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

describe("Slack 渠道", () => {
  let slack: FakeSlack;
  let driver: ImChannelDriver;
  let transport: ImTransport | undefined;
  let inbound: ImInbound[];
  let statuses: Array<{ status: string; detail?: unknown }>;
  let actions: ImAction[];
  let actionResult: ReturnType<NonNullable<ImTransportEvents["onAction"]>>;
  let events: ImTransportEvents;

  beforeEach(async () => {
    slack = await FakeSlack.start();
    driver = createSlackDriver({
      apiBaseUrl: slack.api,
      socket: { backoffMs: () => 20 },
      reconnectGraceMs: 150,
    });
    inbound = [];
    statuses = [];
    actions = [];
    actionResult = undefined;
    events = {
      onMessage: (message) => inbound.push(message),
      onStatus: (status, detail) => statuses.push({ status, detail }),
      onAction: (action) => {
        actions.push(action);
        return actionResult;
      },
    };
  });

  afterEach(async () => {
    await transport?.close();
    transport = undefined;
    await slack.stop();
  });

  async function connect(): Promise<ImTransport> {
    transport = driver.createTransport({ config: CONFIG, secret: SECRET, kv });
    await transport.start(events);
    return transport;
  }

  describe("连接设置", () => {
    const callbacks = (overrides: Record<string, string> = {}) => ({
      signal: new AbortController().signal,
      onQr: () => undefined,
      onScanned: () => undefined,
      requestCode: async () => "",
      kv,
      slack: {
        botToken: FAKE_BOT_TOKEN,
        appToken: FAKE_APP_TOKEN,
        ownerUserId: "U0OWNER",
        ...overrides,
      },
    });

    it("两把令牌和房主 ID 都验过才连：记下工作区、机器人，令牌加密前合成 secret", async () => {
      const result = await driver.login(callbacks());
      expect(result).toMatchObject({
        ownerActorId: "U0OWNER",
        identityKey: "identity",
        config: {
          teamId: FAKE_TEAM,
          botUserId: FAKE_BOT_USER,
          identity: `${FAKE_TEAM}:${FAKE_BOT_USER}`,
          groupAllMessages: "1",
          cardCallbacks: "1",
        },
      });
      expect(result.label).toContain("Hive Inc");
      expect(JSON.parse(result.secret)).toEqual({
        botToken: FAKE_BOT_TOKEN,
        appToken: FAKE_APP_TOKEN,
      });
      // 令牌只出现在 secret 里，不进会存明文的 config
      expect(JSON.stringify(result.config)).not.toContain("xox");
      expect(slack.callsOf("apps.connections.open")[0]!.token).toBe(FAKE_APP_TOKEN);
    });

    it("令牌格式不对、被 Slack 拒绝、房主 ID 不存在或是访客都拒绝", async () => {
      await expect(driver.login(callbacks({ botToken: "abc" }))).rejects.toMatchObject({
        text: { key: "error.im.slackBadToken" },
      });
      await expect(
        driver.login(callbacks({ botToken: "xoxb-wrong-wrong-wrong" })),
      ).rejects.toMatchObject({ text: { key: "error.im.slackAuthFailed" } });
      await expect(
        driver.login(callbacks({ appToken: "xapp-wrong-wrong-wrong" })),
      ).rejects.toMatchObject({ text: { key: "error.im.slackAppToken" } });
      await expect(driver.login(callbacks({ ownerUserId: "U0NOBODY" }))).rejects.toMatchObject({
        text: { key: "error.im.slackOwner" },
      });
      await expect(driver.login(callbacks({ ownerUserId: "U0GUEST" }))).rejects.toMatchObject({
        text: { key: "error.im.slackOwnerGuest" },
      });
      await expect(driver.login(callbacks({ ownerUserId: "U0OTHER" }))).rejects.toMatchObject({
        text: { key: "error.im.slackOwnerGuest" },
      });
    });
  });

  describe("Socket Mode", () => {
    it("连上后每个 envelope 都先 ack；同一条消息的 message 和 app_mention 只处理一次", async () => {
      await connect();
      const ts = slack.channelMessage({
        user: "U0MEMBER",
        text: `<@${FAKE_BOT_USER}> 看下构建`,
      });
      await until(() => inbound.length > 0);
      await settle();
      expect(inbound).toHaveLength(1);
      expect(inbound[0]).toMatchObject({
        externalId: slackExternalId("C0ROOM", ts),
        chatId: "C0ROOM",
        chatType: "group",
        senderId: "U0MEMBER",
        text: "看下构建",
        mentionsBot: true,
      });
      // message + app_mention 两个 envelope，都 ack 了
      expect(slack.acks).toHaveLength(2);
    });

    it("没 @ 机器人的频道消息也交给中枢（mentionsBot 为假，由中枢按「同步全部消息」决定）", async () => {
      await connect();
      slack.channelMessage({ user: "U0MEMBER", text: "午饭吃什么" });
      await until(() => inbound.length > 0);
      expect(inbound[0]).toMatchObject({ text: "午饭吃什么" });
      expect(inbound[0]!.mentionsBot).toBeFalsy();
    });

    it("提及换成名字：<@U…> → @显示名，链接和转义还原", async () => {
      await connect();
      slack.channelMessage({
        user: "U0MEMBER",
        text: `<@${FAKE_BOT_USER}> 问下 <@U0OWNER> &lt;done&gt; <https://x.test/a|文档> <#C0ROOM|dev>`,
      });
      await until(() => inbound.length > 0);
      expect(inbound[0]).toMatchObject({
        text: "问下 @Olivia Owner <done> 文档 (https://x.test/a) #dev",
        mentionedIds: ["U0OWNER"],
        mentioned: [{ id: "U0OWNER", name: "Olivia Owner" }],
      });
      expect(plainText("<!here> <@U1|bob>", new Map())).toBe("@here @bob");
    });

    it("服务端要求换连接（disconnect）、网络断开都自动重连，重连后照常收消息", async () => {
      await connect();
      expect(slack.openCount).toBe(1);
      slack.disconnect("refresh_requested");
      await until(() => slack.openCount === 2 && slack.connections === 1);
      slack.drop();
      await until(() => slack.openCount === 3 && slack.connections === 1);
      slack.channelMessage({ user: "U0MEMBER", text: `<@${FAKE_BOT_USER}> 重连后` });
      await until(() => inbound.length > 0);
      expect(inbound[0]!.text).toBe("重连后");
      // 短暂重连不当成出错
      expect(statuses.filter((item) => item.status === "error")).toHaveLength(0);
    });

    it("连接一直恢复不了才标成出错，恢复后改回已连接", async () => {
      await connect();
      slack.failures.set("apps.connections.open", "ratelimited");
      slack.drop();
      await until(() => statuses.find((item) => item.status === "error"));
      slack.failures.delete("apps.connections.open");
      await until(() => statuses.at(-1)?.status === "connected");
    });

    it("令牌被撤销（invalid_auth）：不再重试，提示重新连接", async () => {
      await connect();
      slack.failures.set("apps.connections.open", "invalid_auth");
      slack.drop();
      const error = await until(() => statuses.find((item) => item.status === "error"));
      expect(error.detail).toMatchObject({ key: "error.im.slackRevoked" });
      const opens = slack.openCount;
      await settle(150);
      expect(slack.openCount).toBe(opens);
    });

    it("连不上 Slack 时 start 报错而不是一直挂着", async () => {
      slack.failures.set("apps.connections.open", "invalid_auth");
      transport = driver.createTransport({ config: CONFIG, secret: SECRET, kv });
      await expect(transport.start(events)).rejects.toMatchObject({
        text: { key: "error.im.slackAppToken" },
      });
    });
  });

  describe("谁能叫 Agent", () => {
    it("访客（受限、单频道）和 Slack Connect 外部组织的人 @ 机器人：静默忽略，连 users.info 之外什么都不发", async () => {
      await connect();
      slack.channelMessage({ user: "U0GUEST", text: `<@${FAKE_BOT_USER}> 我是访客` });
      slack.channelMessage({ user: "U0SINGLE", text: `<@${FAKE_BOT_USER}> 我是单频道访客` });
      slack.channelMessage({
        user: "U0OTHER",
        text: `<@${FAKE_BOT_USER}> 我是外部`,
        user_team: "T0OTHER",
      });
      // 事件里没标 user_team 的外部人，靠 users.info 的 team_id 认出
      slack.event({
        type: "message",
        channel: "C0ROOM",
        channel_type: "channel",
        user: "U0OTHER",
        text: "无标记的外部人",
        ts: slack.nextTs(),
      });
      // 一个正常成员：用来确认前面的事件都已处理完
      slack.channelMessage({ user: "U0MEMBER", text: `<@${FAKE_BOT_USER}> 我是成员` });
      await until(() => inbound.length > 0);
      await settle();
      expect(inbound.map((item) => item.senderId)).toEqual(["U0MEMBER"]);
      expect(slack.callsOf("chat.postMessage")).toHaveLength(0);
    });

    it("查不到用户信息时按「不是成员」处理，不放行", async () => {
      await connect();
      slack.users.delete("U0MEMBER");
      slack.channelMessage({ user: "U0MEMBER", text: `<@${FAKE_BOT_USER}> 来了` });
      await settle(150);
      expect(inbound).toHaveLength(0);
    });

    it("房主、别的机器人、机器人自己：房主照常；别的机器人带 fromBot；自己发的带 fromSelf", async () => {
      await connect();
      slack.channelMessage({ user: "U0OWNER", text: "房主说话" });
      slack.event({
        type: "message",
        subtype: "bot_message",
        channel: "C0ROOM",
        channel_type: "channel",
        bot_id: "B0OTHER",
        username: "otherbot",
        text: "别的机器人",
        ts: slack.nextTs(),
      });
      slack.event({
        type: "message",
        channel: "C0ROOM",
        channel_type: "channel",
        user: FAKE_BOT_USER,
        bot_id: FAKE_BOT_ID,
        text: "我自己",
        ts: slack.nextTs(),
      });
      await until(() => inbound.length >= 3);
      expect(inbound[0]).toMatchObject({ senderId: "U0OWNER" });
      expect(inbound[1]).toMatchObject({ fromBot: true, senderName: "otherbot" });
      expect(inbound[2]).toMatchObject({ fromSelf: true, fromBot: true });
    });

    it("私聊：房主发的算 p2p；杂项事件（编辑、删除、加入频道）不交给中枢", async () => {
      await connect();
      slack.event({
        type: "message",
        channel: "D0OWNER",
        channel_type: "im",
        user: "U0OWNER",
        text: "/room",
        ts: slack.nextTs(),
      });
      slack.event({
        type: "message",
        subtype: "message_changed",
        channel: "C0ROOM",
        ts: slack.nextTs(),
        user: "U0MEMBER",
      });
      slack.event({
        type: "message",
        subtype: "channel_join",
        channel: "C0ROOM",
        ts: slack.nextTs(),
        user: "U0MEMBER",
        text: "joined",
      });
      slack.event({
        type: "message",
        subtype: "message_deleted",
        channel: "C0ROOM",
        ts: slack.nextTs(),
      });
      await until(() => inbound.length > 0);
      await settle();
      expect(inbound).toHaveLength(1);
      expect(inbound[0]).toMatchObject({ chatType: "p2p", chatId: "D0OWNER", text: "/room" });
    });
  });

  describe("回复", () => {
    it("回复贴回同一个讨论串：频道里的消息以它自己为根，串里的消息贴串根；私聊里不开串", async () => {
      const t = await connect();
      const root = slack.channelMessage({ user: "U0MEMBER", text: `<@${FAKE_BOT_USER}> 问题` });
      const reply = slack.channelMessage({
        user: "U0MEMBER",
        text: `<@${FAKE_BOT_USER}> 追问`,
        thread_ts: root,
      });
      await until(() => inbound.length >= 2);
      expect(inbound[1]).toMatchObject({
        threadId: root,
        replyToExternalId: slackExternalId("C0ROOM", root),
        rootExternalId: slackExternalId("C0ROOM", root),
      });
      const id1 = await t.sendText("C0ROOM", "收到", inbound[0]!.externalId);
      const id2 = await t.sendText("C0ROOM", "再收到", inbound[1]!.externalId);
      const posts = slack.callsOf("chat.postMessage");
      expect(posts[0]!.body).toMatchObject({ channel: "C0ROOM", thread_ts: root, text: "收到" });
      expect(posts[1]!.body).toMatchObject({ thread_ts: root });
      expect(id1).toMatch(/^C0ROOM:/);
      expect(id2).toMatch(/^C0ROOM:/);
      expect(reply).not.toBe(root);
      // 私聊里没有串：不带 thread_ts
      slack.event({
        type: "message",
        channel: "D0OWNER",
        channel_type: "im",
        user: "U0OWNER",
        text: "hi",
        ts: slack.nextTs(),
      });
      const dm = await until(() => inbound.find((item) => item.chatType === "p2p"));
      await t.sendText("D0OWNER", "在", dm.externalId);
      expect(slack.callsOf("chat.postMessage")[2]!.body.thread_ts).toBeUndefined();
      // 发到某人私聊（user:）：Slack 直接收用户 ID
      await t.sendText("user:U0OWNER", "通知");
      expect(slack.callsOf("chat.postMessage")[3]!.body.channel).toBe("U0OWNER");
    });

    it("富消息用顶层 text + blocks，没有 attachments；文字发送也不带 attachments", async () => {
      const t = await connect();
      const rich: ImRich = {
        title: "rd-claude 的回复",
        tone: "reply",
        body: "**完成**：见 [文档](https://x.test)",
        summary: "rd-claude 的回复",
        link: { label: "网页", url: "https://hive.test/#r" },
      };
      await t.sendRich!("C0ROOM", rich, "fallback", slackExternalId("C0ROOM", "1.1"));
      const body = slack.callsOf("chat.postMessage")[0]!.body;
      expect(body.text).toBe("rd-claude 的回复");
      expect(Array.isArray(body.blocks)).toBe(true);
      expect(body).not.toHaveProperty("attachments");
      expect(JSON.stringify(body.blocks)).toContain('"text":"完成","style":{"bold":true}');
      expect(JSON.stringify(body.blocks)).toContain('"url":"https://x.test","text":"文档"');
      await t.sendText("C0ROOM", "纯文字");
      expect(slack.callsOf("chat.postMessage")[1]!.body).not.toHaveProperty("attachments");
      // 令牌只在请求头里
      expect(JSON.stringify(slack.calls.map((call) => call.body))).not.toContain("xoxb-");
    });

    it("blocks 被 Slack 拒绝（invalid_blocks）时改发文字；原地更新卡片用 chat.update 换同一则消息的 blocks", async () => {
      const t = await connect();
      slack.failures.set("chat.postMessage", "invalid_blocks");
      await expect(
        t.sendRich!("C0ROOM", { title: "x", tone: "reply", summary: "x" }, "后备文字"),
      ).rejects.toThrow(); // 文字也被同一个失败拦住（真 Slack 里不会），确认错误不被吞
      slack.failures.delete("chat.postMessage");
      const id = (await t.sendRich!(
        "C0ROOM",
        { title: "任务", tone: "reply", summary: "任务" },
        "后备",
      ))!;
      await t.updateRich!(id, {
        title: "任务",
        tone: "reply",
        summary: "任务",
        resolved: { text: "已完成", ok: true },
      });
      const update = slack.callsOf("chat.update")[0]!.body as Record<string, any>;
      expect(update.channel).toBe("C0ROOM");
      expect(update.ts).toBe(id.split(":")[1]);
      expect(JSON.stringify(update.blocks)).toContain("已完成");
      expect(update).not.toHaveProperty("attachments");
    });

    it("表情回应：Typing → 沙漏，撤掉时按名字移除", async () => {
      const t = await connect();
      const id = slackExternalId("C0ROOM", "1700000000.000009");
      const reaction = await t.react!(id, "Typing");
      expect(slack.callsOf("reactions.add")[0]!.body).toMatchObject({
        channel: "C0ROOM",
        timestamp: "1700000000.000009",
        name: "hourglass_flowing_sand",
      });
      await t.unreact!(id, reaction!);
      expect(slack.callsOf("reactions.remove")[0]!.body.name).toBe("hourglass_flowing_sand");
    });
  });

  describe("卡片按钮", () => {
    it("点按钮：还原 value、按点的人交给中枢，结果用 chat.update 换成新 blocks，提示用只有本人看得到的临时消息", async () => {
      await connect();
      actionResult = {
        toast: { type: "error", text: "只有房主能点" },
        rich: {
          title: "t",
          tone: "approval",
          summary: "t",
          resolved: { text: "已处理", ok: false },
        },
      };
      slack.send({
        type: "interactive",
        payload: {
          type: "block_actions",
          user: { id: "U0OWNER", team_id: FAKE_TEAM },
          channel: { id: "D0OWNER" },
          message: { ts: "1700000000.000100" },
          actions: [{ action_id: "hive_0", value: JSON.stringify({ do: "allow", id: "q1" }) }],
        },
      });
      await until(() => actions.length > 0);
      expect(actions[0]).toEqual({
        externalId: "D0OWNER:1700000000.000100",
        chatId: "D0OWNER",
        operatorId: "U0OWNER",
        value: { do: "allow", id: "q1" },
      });
      await until(() => slack.callsOf("chat.update").length > 0);
      await until(() => slack.callsOf("chat.postEphemeral").length > 0);
      expect(slack.callsOf("chat.postEphemeral")[0]!.body).toMatchObject({
        user: "U0OWNER",
        text: "只有房主能点",
      });
      expect(slack.acks.length).toBeGreaterThan(0);
    });

    it("点「提交」：把勾选框和输入框的内容当作表单交给中枢", async () => {
      await connect();
      slack.send({
        type: "interactive",
        payload: {
          type: "block_actions",
          user: { id: "U0OWNER", team_id: FAKE_TEAM },
          channel: { id: "D0OWNER" },
          message: { ts: "1700000000.000200" },
          state: {
            values: {
              hive_pick: { hive_pick: { selected_options: [{ value: "A" }, { value: "C" }] } },
              hive_other: { hive_other: { value: "都行" } },
            },
          },
          actions: [{ action_id: "hive_3", value: JSON.stringify({ do: "answer_form" }) }],
        },
      });
      await until(() => actions.length > 0);
      expect(actions[0]).toMatchObject({
        value: { do: "answer_form" },
        form: { opt_A: true, opt_C: true, other: "都行" },
      });
    });

    it("选「⋯」里的一项：等于点了那个按钮", async () => {
      await connect();
      slack.send({
        type: "interactive",
        payload: {
          type: "block_actions",
          user: { id: "U0OWNER", team_id: FAKE_TEAM },
          channel: { id: "D0OWNER" },
          message: { ts: "1700000000.000300" },
          actions: [
            {
              type: "overflow",
              action_id: "hive_1",
              selected_option: { value: JSON.stringify({ do: "room" }) },
            },
          ],
        },
      });
      await until(() => actions.length > 0);
      expect(actions[0]).toMatchObject({ value: { do: "room" } });
    });

    it("访客点按钮也被忽略", async () => {
      await connect();
      slack.send({
        type: "interactive",
        payload: {
          type: "block_actions",
          user: { id: "U0GUEST", team_id: FAKE_TEAM },
          channel: { id: "C0ROOM" },
          message: { ts: "1700000000.000100" },
          actions: [{ action_id: "hive_0", value: JSON.stringify({ do: "allow" }) }],
        },
      });
      await settle();
      expect(actions).toHaveLength(0);
    });
  });

  describe("文件", () => {
    it("收：用 url_private 带 bot token 下载；下载地址不在 Slack 域名时拒绝；返回网页登录页当作失败", async () => {
      const t = await connect();
      slack.files.set("report.txt", { name: "report.txt", data: Buffer.from("hello slack") });
      slack.channelMessage({
        user: "U0MEMBER",
        text: `<@${FAKE_BOT_USER}> 看附件`,
        files: [
          {
            id: "F1",
            name: "report.txt",
            mimetype: "text/plain",
            url_private_download: `${slack.baseUrl}/files/report.txt`,
          },
          {
            id: "F2",
            name: "pic.png",
            mimetype: "image/png",
            url_private: `${slack.baseUrl}/files/pic.png`,
          },
        ],
      });
      await until(() => inbound.length > 0);
      const [file, picture] = inbound[0]!.files!;
      expect(file).toMatchObject({ kind: "file", name: "report.txt" });
      expect(picture).toMatchObject({ kind: "image", name: "pic.png" });
      const downloaded = await t.download!(inbound[0]!.externalId, file!);
      expect(downloaded.data.toString()).toBe("hello slack");
      expect(downloaded.name).toBe("report.txt");
      // 没这个文件时 Slack 回登录页：当作失败
      await expect(t.download!(inbound[0]!.externalId, picture!)).rejects.toThrow();
      await expect(
        t.download!("C0ROOM:1", { key: "https://evil.example.com/steal", kind: "file" }),
      ).rejects.toThrow();
    });

    it("只有 id 没有下载地址的文件：先 files.info 补地址", async () => {
      await connect();
      slack.files.set("stub.txt", { name: "stub.txt", data: Buffer.from("x") });
      slack.channelMessage({
        user: "U0MEMBER",
        text: `<@${FAKE_BOT_USER}> 文件`,
        files: [{ id: "F9", file_access: "check_file_info" }],
      });
      await until(() => inbound.length > 0);
      expect(slack.callsOf("files.info")).toHaveLength(1);
      expect(inbound[0]!.files![0]).toMatchObject({ kind: "file" });
    });

    it("发：getUploadURLExternal → 上传字节 → completeUploadExternal，贴回同一个串", async () => {
      const t = await connect();
      const root = slack.channelMessage({ user: "U0MEMBER", text: `<@${FAKE_BOT_USER}> 要文件` });
      await until(() => inbound.length > 0);
      const data = Buffer.from("PNGDATA");
      await t.sendFile!(
        "C0ROOM",
        { name: "out.png", mime: "image/png", kind: "image", data },
        inbound[0]!.externalId,
      );
      const slot = slack.callsOf("files.getUploadURLExternal")[0]!;
      expect(slot.body).toMatchObject({ filename: "out.png", length: "7" });
      expect(slot.contentType).toContain("x-www-form-urlencoded");
      const fileId = [...slack.uploads.keys()][0]!;
      expect(slack.uploads.get(fileId)!.toString()).toBe("PNGDATA");
      const done = slack.callsOf("files.completeUploadExternal")[0]!.body;
      expect(done).toMatchObject({
        channel_id: "C0ROOM",
        thread_ts: root,
        files: [{ id: fileId, title: "out.png" }],
      });
    });

    it("发到某人私聊：先发过消息记下私聊频道，才能传文件", async () => {
      const t = await connect();
      await expect(
        t.sendFile!("user:U0OWNER", {
          name: "a.txt",
          mime: "text/plain",
          kind: "file",
          data: Buffer.from("a"),
        }),
      ).rejects.toThrow();
      await t.sendText("user:U0OWNER", "先发一句");
      await t.sendFile!("user:U0OWNER", {
        name: "a.txt",
        mime: "text/plain",
        kind: "file",
        data: Buffer.from("a"),
      });
      expect(slack.callsOf("files.completeUploadExternal")[0]!.body.channel_id).toBe("D0OWNER");
    });
  });

  describe("频道", () => {
    it("列出机器人所在的频道和频道名；讨论串上下文、历史消息按需读取", async () => {
      const t = await connect();
      expect(await t.chatName!("C0ROOM")).toBe("dev");
      expect(await t.memberName!("C0ROOM", "U0MEMBER")).toBe("Mia Member");
      expect(await t.chatType!("C0ROOM")).toBe("group");
      expect(await t.chatType!("D0OWNER")).toBe("p2p");
      const chats = await t.listChats!();
      expect(chats.map((chat) => chat.id)).toEqual(["C0ROOM", "G0SEC"]);
      expect(chats.find((chat) => chat.id === "G0SEC")).toMatchObject({ private: true });
    });

    it("补历史：按时间从早到晚；缺 scope 或不在频道里时抛「没权限」", async () => {
      const t = await connect();
      slack.history = [
        { type: "message", user: "U0MEMBER", text: "后发的", ts: "1700000002.000000" },
        { type: "message", user: "U0MEMBER", text: "先发的", ts: "1700000001.000000" },
        { type: "message", user: "U0GUEST", text: "访客的", ts: "1700000001.500000" },
      ];
      const history = await t.groupHistory!("C0ROOM", 0, 10);
      expect(history.map((item) => item.text)).toEqual(["先发的", "后发的"]);
      slack.failures.set("conversations.history", "not_in_channel");
      await expect(t.groupHistory!("C0ROOM", 0, 10)).rejects.toMatchObject({
        name: "ImHistoryDeniedError",
      });
    });

    it("讨论串里的回复带上根消息作上下文（contextWanted 要才读）", async () => {
      slack.threads.set("1700000000.000500", [
        { user: "U0MEMBER", text: "原问题", ts: "1700000000.000500" },
        { user: "U0OWNER", text: "中间一句", ts: "1700000000.000600" },
        { user: "U0MEMBER", text: `<@${FAKE_BOT_USER}> 现在呢`, ts: "1700000000.000700" },
      ]);
      events = {
        ...events,
        contextWanted: () => ({ root: true, thread: 5 }),
        nameOf: (id) => (id === "U0OWNER" ? "房主" : undefined),
      };
      await connect();
      slack.channelMessage({
        user: "U0MEMBER",
        text: `<@${FAKE_BOT_USER}> 现在呢`,
        ts: "1700000000.000700",
        thread_ts: "1700000000.000500",
      });
      await until(() => inbound.length > 0);
      expect(inbound[0]!.context).toMatchObject({
        items: [
          { relation: "root", text: "原问题", sender: "Mia Member" },
          { relation: "thread", text: "中间一句", sender: "房主" },
        ],
      });
    });
  });
});
