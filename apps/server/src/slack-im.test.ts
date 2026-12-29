import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { ChatMessage, ServerEvent } from "@superhive/protocol";
import WebSocket from "ws";
import { buildApp } from "./app.js";
import { createSlackDriver } from "./im/slack.js";
import {
  FAKE_APP_TOKEN,
  FAKE_BOT_TOKEN,
  FAKE_BOT_USER,
  FAKE_TEAM,
  FakeSlack,
} from "./im/fake-slack.js";

/* Slack 渠道接进真的 Server（Hub、数据库、HTTP 接口都是真的），只有 Slack 本身是假的 */

const OWNER = { Authorization: "Bearer test-token", "Content-Type": "application/json" };

class Peer {
  readonly socket: WebSocket;
  readonly events: ServerEvent[] = [];
  private readonly listeners = new Set<() => void>();
  private constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.on("message", (raw) => {
      this.events.push(JSON.parse(raw.toString()) as ServerEvent);
      for (const listener of this.listeners) listener();
    });
  }
  static async connect(url: string): Promise<Peer> {
    const peer = new Peer(url);
    await new Promise<void>((resolve, reject) => {
      peer.socket.once("open", resolve);
      peer.socket.once("error", reject);
    });
    return peer;
  }
  send(event: object): void {
    this.socket.send(JSON.stringify(event));
  }
  async next(predicate: (event: ServerEvent) => boolean, timeoutMs = 2_000): Promise<ServerEvent> {
    const index = this.events.findIndex(predicate);
    if (index >= 0) return this.events.splice(index, 1)[0]!;
    return new Promise<ServerEvent>((resolve, reject) => {
      const check = () => {
        const found = this.events.findIndex(predicate);
        if (found < 0) return;
        cleanup();
        resolve(this.events.splice(found, 1)[0]!);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Timed out waiting for WebSocket event."));
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        this.listeners.delete(check);
      };
      this.listeners.add(check);
    });
  }
}

async function until<T>(check: () => T | undefined | false, timeoutMs = 3_000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = check();
    if (value !== undefined && value !== false) return value;
    if (Date.now() - started > timeoutMs) throw new Error("condition not met");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("Slack 接进 Server", () => {
  let slack: FakeSlack;
  let close: (() => Promise<void>) | undefined;
  const peers: Peer[] = [];

  beforeEach(async () => {
    slack = await FakeSlack.start();
  });
  afterEach(async () => {
    // 等 Hub 还在发的推送发完再关库：关得太早，在途的发送会写已经关掉的数据库
    for (let last = -1; last !== slack.calls.length;) {
      last = slack.calls.length;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    for (const peer of peers.splice(0)) peer.socket.close();
    await close?.();
    close = undefined;
    await slack.stop();
  });

  async function setup() {
    const app = await buildApp({
      databasePath: ":memory:",
      token: "test-token",
      staticDir: "/definitely-not-present",
      imDrivers: {
        slack: createSlackDriver({ apiBaseUrl: slack.api, socket: { backoffMs: () => 20 } }),
      },
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    close = () => app.close();
    const port = (app.server.address() as AddressInfo).port;
    const api = async (method: string, url: string, body?: unknown) => {
      const headers = { ...OWNER } as Record<string, string>;
      if (body === undefined) delete headers["Content-Type"];
      const response = await fetch(`http://127.0.0.1:${port}${url}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: (await response.json()) as Record<string, any> };
    };
    const join = async (username: string, type: "human" | "agent", roomId = "general") => {
      const peer = await Peer.connect(`ws://127.0.0.1:${port}/ws`);
      peers.push(peer);
      peer.send({
        type: "participant.join",
        username,
        participantType: type,
        roomId,
        token: "test-token",
      });
      await peer.next((event) => event.type === "room.snapshot");
      return peer;
    };
    const rd = await join("rd", "human");
    const helper = await join("helper", "agent");
    const login = (slackInput: Record<string, string>) =>
      api("POST", "/api/rooms/general/im/login", {
        channel: "slack",
        ownerName: "rd",
        slack: slackInput,
      });
    const started = await login({
      botToken: FAKE_BOT_TOKEN,
      appToken: FAKE_APP_TOKEN,
      ownerUserId: "U0OWNER",
    });
    expect(started.status).toBe(201);
    let connection: Record<string, any> | undefined;
    for (let i = 0; i < 200 && connection?.status !== "connected"; i += 1) {
      connection = (await api("GET", "/api/rooms/general/im")).body.connections[0];
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(connection?.status).toBe("connected");
    return { api, rd, helper, login, connection: connection!, started };
  }

  /** 房主在频道里 @ 机器人说 /bind，把频道绑到 general */
  async function bindChannel(api: Awaited<ReturnType<typeof setup>>["api"], connectionId: string) {
    const result = await api("POST", "/api/rooms/general/im/groups", {
      connectionId,
      chatId: "C0ROOM",
    });
    expect(result.status).toBe(201);
    return result.body;
  }

  it("在网页上贴令牌连接：渠道可用、连接已连上、令牌不出现在任何接口返回里；重复连同一个机器人不多出一条", async () => {
    const { api, login, connection, started } = await setup();
    expect((await api("GET", "/api/im/channels")).body.slack).toEqual({ enabled: true });
    expect(connection).toMatchObject({ channel: "slack", ownerName: "rd" });
    expect(connection.label).toContain("Hive Inc");
    const everything = JSON.stringify([
      started.body,
      (await api("GET", "/api/im/connections")).body,
      (await api("GET", `/api/im/logins/${started.body.id}`)).body,
    ]);
    expect(everything).not.toContain("xoxb-");
    expect(everything).not.toContain("xapp-");
    const again = await login({
      botToken: FAKE_BOT_TOKEN,
      appToken: FAKE_APP_TOKEN,
      ownerUserId: "U0OWNER",
    });
    expect(again.status).toBe(201);
    await until(async () => false as const, 50).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await api("GET", "/api/im/connections")).body.connections).toHaveLength(1);
  });

  it("令牌不对：登录失败并说明原因，不建连接", async () => {
    const { api, login } = await setup();
    const bad = await login({
      botToken: "xoxb-wrong-wrong-wrong",
      appToken: FAKE_APP_TOKEN,
      ownerUserId: "U0OWNER",
    });
    let result: Record<string, any> = {};
    for (let i = 0; i < 100 && result.status !== "failed"; i += 1) {
      result = (await api("GET", `/api/im/logins/${bad.body.id}`)).body;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(result.status).toBe("failed");
    expect(result.errorText.key).toBe("error.im.slackAuthFailed");
    expect(JSON.stringify(result)).not.toContain("wrong-wrong");
  });

  it("绑频道：列出机器人所在的频道，网页上绑到房间；频道成员默认直接可用，欢迎消息发进频道", async () => {
    const { api, connection } = await setup();
    const chats = (await api("GET", `/api/im/connections/${connection.id}/chats`)).body;
    expect(chats.chats.map((chat: { name: string }) => chat.name)).toEqual(["dev", "secret"]);
    const group = await bindChannel(api, connection.id);
    expect(group).toMatchObject({
      chatId: "C0ROOM",
      name: "dev",
      status: "bound",
      roomId: "general",
      memberPolicy: "open",
    });
    const welcome = await until(() =>
      slack.callsOf("chat.postMessage").find((call) => (call.body.channel as string) === "C0ROOM"),
    );
    expect(welcome.body).toHaveProperty("blocks");
    expect(welcome.body).not.toHaveProperty("attachments");
    expect((await api("GET", "/api/rooms/general/im/groups")).body).toMatchObject({
      slack: true,
      groups: [{ chatId: "C0ROOM", status: "bound" }],
    });
  });

  it("频道成员 @ 机器人：消息以成员身份进绑定的房间并唤醒 Agent，Agent 的回复贴回同一个串（blocks，无 attachments）", async () => {
    const { api, helper, connection } = await setup();
    await bindChannel(api, connection.id);
    const ts = slack.channelMessage({
      user: "U0MEMBER",
      text: `<@${FAKE_BOT_USER}> @helper 看下构建`,
    });
    const mentioned = await helper.next((event) => event.type === "agent.mentioned");
    const trigger = (mentioned as { message: ChatMessage }).message;
    expect(trigger).toMatchObject({ roomId: "general", senderName: "Mia_Member" });
    expect(trigger.content).toContain("@helper 看下构建");
    helper.send({ type: "invocation.report", messageId: trigger.id, status: "running" });
    helper.send({
      type: "message.send",
      clientMessageId: "slack-reply",
      content: "**构建通过**，见 [报告](https://ci.test/1)",
      parentMessageId: trigger.id,
    });
    const reply = await until(() =>
      slack
        .callsOf("chat.postMessage")
        .find((call) => JSON.stringify(call.body.blocks ?? "").includes("构建通过")),
    );
    expect(reply.body).toMatchObject({ channel: "C0ROOM", thread_ts: ts });
    expect(reply.body).not.toHaveProperty("attachments");
    expect(typeof reply.body.text).toBe("string");
    expect(JSON.stringify(reply.body.blocks)).toContain('"text":"构建通过","style":{"bold":true}');
    expect(JSON.stringify(reply.body.blocks)).toContain('"url":"https://ci.test/1","text":"报告"');
    // 在这个串里再问一句，回复仍在同一个串
    slack.channelMessage({
      user: "U0MEMBER",
      text: `<@${FAKE_BOT_USER}> @helper 再跑一次`,
      thread_ts: ts,
    });
    await helper.next(
      (event) => event.type === "agent.mentioned" && event.message.content.includes("再跑一次"),
    );
  });

  it("访客、单频道访客、外部组织的人 @ 机器人：不进房间、不回话；工作区成员正常", async () => {
    const { api, helper, connection } = await setup();
    await bindChannel(api, connection.id);
    for (const user of ["U0GUEST", "U0SINGLE", "U0OTHER"]) {
      slack.channelMessage({ user, text: `<@${FAKE_BOT_USER}> @helper 来点活` });
    }
    slack.channelMessage({ user: "U0MEMBER", text: `<@${FAKE_BOT_USER}> @helper 正常的活` });
    const mentioned = await helper.next((event) => event.type === "agent.mentioned");
    expect((mentioned as { message: ChatMessage }).message.content).toContain("正常的活");
    await new Promise((resolve) => setTimeout(resolve, 100));
    // 除了绑定时的欢迎消息，没有任何回话给访客
    const posts = slack
      .callsOf("chat.postMessage")
      .filter((call) => JSON.stringify(call.body).includes("来点活"));
    expect(posts).toHaveLength(0);
    const other = helper.events.filter(
      (event) => event.type === "agent.mentioned" && event.message.content.includes("来点活"),
    );
    expect(other).toHaveLength(0);
  });

  it("没 @ 机器人的频道消息：开了「同步全部消息」的频道只记进房间当背景，不唤醒 Agent；访客的不记", async () => {
    const { api, rd, helper, connection } = await setup();
    await bindChannel(api, connection.id);
    slack.channelMessage({ user: "U0GUEST", text: "访客闲聊" });
    slack.channelMessage({ user: "U0MEMBER", text: "成员闲聊 @helper 路过" });
    const created = await rd.next(
      (event) => event.type === "message.created" && event.message.content.includes("成员闲聊"),
    );
    expect((created as { message: ChatMessage }).message.via).toMatchObject({
      channel: "slack",
      passive: true,
    });
    await expect(helper.next((event) => event.type === "agent.mentioned", 200)).rejects.toThrow();
    expect(
      rd.events.some(
        (event) => event.type === "message.created" && event.message.content.includes("访客闲聊"),
      ),
    ).toBe(false);
  });

  it("没绑定的频道里房主 @ 机器人：私聊房主一张带按钮的卡片（blocks），不进任何房间；成员 @ 不触发卡片", async () => {
    const { helper } = await setup();
    slack.channelMessage({ user: "U0MEMBER", text: `<@${FAKE_BOT_USER}> @helper 在吗` });
    await new Promise((resolve) => setTimeout(resolve, 100));
    slack.channelMessage({ channel: "G0SEC", user: "U0OWNER", text: `<@${FAKE_BOT_USER}> 绑一下` });
    const card = await until(() =>
      slack
        .callsOf("chat.postMessage")
        .find(
          (call) =>
            call.body.channel === "U0OWNER" &&
            JSON.stringify(call.body.blocks ?? "").includes('"type":"button"'),
        ),
    );
    expect(card.body).not.toHaveProperty("attachments");
    await expect(helper.next((event) => event.type === "agent.mentioned", 100)).rejects.toThrow();
  });

  it("卡片上的按钮：房主点「新建房间」把频道绑好；别的成员点被拒（敏感操作只有房主能做）", async () => {
    const { api } = await setup();
    slack.channelMessage({ channel: "G0SEC", user: "U0OWNER", text: `<@${FAKE_BOT_USER}> 绑一下` });
    const card = await until(() =>
      slack
        .callsOf("chat.postMessage")
        .find(
          (call) =>
            call.body.channel === "U0OWNER" &&
            JSON.stringify(call.body.blocks ?? "").includes('"type":"button"'),
        ),
    );
    const blocks = card.body.blocks as Array<{
      type: string;
      elements?: Array<{ value?: string; text: { text: string } }>;
    }>;
    const buttons = blocks
      .filter((block) => block.type === "actions")
      .flatMap((block) => block.elements!);
    const create = buttons.find((button) => JSON.parse(button.value!).decision === "new")!;
    const click = (user: string) =>
      slack.send({
        type: "interactive",
        payload: {
          type: "block_actions",
          user: { id: user, team_id: FAKE_TEAM },
          channel: { id: "D0OWNER" },
          message: { ts: "1700000000.999999" },
          actions: [{ action_id: "hive_0", value: create.value }],
        },
      });
    // 卡片是 hub 发的，externalId 用真实发出去的；这里直接用发出去那条的 ts
    const sent = slack.callsOf("chat.postMessage").indexOf(card);
    expect(sent).toBeGreaterThanOrEqual(0);
    click("U0MEMBER");
    await until(() =>
      slack.callsOf("chat.postEphemeral").find((call) => call.body.user === "U0MEMBER"),
    );
    expect((await api("GET", "/api/rooms/general/im/groups")).body.groups).toHaveLength(0);
    click("U0OWNER");
    let bound: Array<Record<string, any>> = [];
    for (let i = 0; i < 200 && !bound.length; i += 1) {
      const all = (await api("GET", "/api/rooms")).body.rooms as Array<Record<string, any>>;
      bound = all.filter((room) => room.name === "secret");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(bound).toHaveLength(1);
    expect((await api("GET", `/api/rooms/${bound[0]!.id}/im/groups`)).body.groups).toMatchObject([
      { chatId: "G0SEC", status: "bound", memberPolicy: "open" },
    ]);
  });
});
