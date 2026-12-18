import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

/* 测试用：本地假的 Slack —— Web API（HTTP）和 Socket Mode（WebSocket）都在这里 */

export const FAKE_BOT_TOKEN = "xoxb-fake-bot-token-0001";
export const FAKE_APP_TOKEN = "xapp-1-fake-app-token-0001";
export const FAKE_TEAM = "T0HIVE";
export const FAKE_BOT_USER = "U0BOT";
export const FAKE_BOT_ID = "B0BOT";

export type FakeSlackUser = {
  id: string;
  name: string;
  real_name?: string;
  is_bot?: boolean;
  deleted?: boolean;
  is_restricted?: boolean;
  is_ultra_restricted?: boolean;
  is_stranger?: boolean;
  team_id?: string;
};

export type FakeSlackCall = {
  method: string;
  token: string | undefined;
  body: Record<string, unknown>;
  contentType: string;
};

export class FakeSlack {
  readonly calls: FakeSlackCall[] = [];
  readonly users = new Map<string, FakeSlackUser>();
  readonly files = new Map<string, { name: string; data: Buffer }>();
  readonly uploads = new Map<string, Buffer>();
  readonly acks: string[] = [];
  /** 方法 → 强制返回的错误代码（测试缺 scope、令牌失效） */
  readonly failures = new Map<string, string>();
  readonly channels = [
    { id: "C0ROOM", name: "dev", is_private: false, is_member: true },
    { id: "C0OUT", name: "random", is_private: false, is_member: false },
    { id: "G0SEC", name: "secret", is_private: true, is_member: true },
  ];
  /** conversations.replies / history 的返回 */
  threads = new Map<string, Array<Record<string, unknown>>>();
  history: Array<Record<string, unknown>> = [];
  baseUrl = "";
  private http!: Server;
  private wss!: WebSocketServer;
  private clients = new Set<WebSocket>();
  private tsCounter = 0;
  private opens = 0;

  static async start(): Promise<FakeSlack> {
    const fake = new FakeSlack();
    fake.users.set("U0OWNER", {
      id: "U0OWNER",
      name: "owner",
      real_name: "Olivia Owner",
      team_id: FAKE_TEAM,
    });
    fake.users.set("U0MEMBER", {
      id: "U0MEMBER",
      name: "mia",
      real_name: "Mia Member",
      team_id: FAKE_TEAM,
    });
    fake.users.set("U0GUEST", {
      id: "U0GUEST",
      name: "gus",
      real_name: "Gus Guest",
      team_id: FAKE_TEAM,
      is_restricted: true,
    });
    fake.users.set("U0SINGLE", {
      id: "U0SINGLE",
      name: "sue",
      real_name: "Sue Single",
      team_id: FAKE_TEAM,
      is_ultra_restricted: true,
    });
    fake.users.set("U0OTHER", {
      id: "U0OTHER",
      name: "ext",
      real_name: "Ext Org",
      team_id: "T0OTHER",
    });
    fake.users.set(FAKE_BOT_USER, {
      id: FAKE_BOT_USER,
      name: "hive",
      is_bot: true,
      team_id: FAKE_TEAM,
    });
    fake.users.set("U0AGENT", {
      id: "U0AGENT",
      name: "otherbot",
      is_bot: true,
      team_id: FAKE_TEAM,
    });
    fake.http = createServer((request, response) => void fake.handle(request, response));
    fake.wss = new WebSocketServer({ noServer: true });
    fake.http.on("upgrade", (request, socket, head) => {
      fake.wss.handleUpgrade(request, socket, head, (ws) => {
        fake.clients.add(ws);
        ws.on("close", () => fake.clients.delete(ws));
        ws.on("message", (data) => {
          const parsed = JSON.parse(data.toString()) as { envelope_id?: string };
          if (parsed.envelope_id) fake.acks.push(parsed.envelope_id);
        });
        ws.send(JSON.stringify({ type: "hello", num_connections: fake.clients.size }));
      });
    });
    await new Promise<void>((resolve) => fake.http.listen(0, "127.0.0.1", resolve));
    fake.baseUrl = `http://127.0.0.1:${(fake.http.address() as AddressInfo).port}`;
    return fake;
  }

  get api(): string {
    return `${this.baseUrl}/api`;
  }

  get connections(): number {
    return this.clients.size;
  }

  /** apps.connections.open 被调用的次数（= 建立连接的次数） */
  get openCount(): number {
    return this.opens;
  }

  callsOf(method: string): FakeSlackCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  nextTs(): string {
    this.tsCounter += 1;
    return `1700000000.${String(this.tsCounter).padStart(6, "0")}`;
  }

  /** 推一个 envelope 给所有连着的客户端 */
  send(envelope: Record<string, unknown>): string {
    const id = `env-${this.nextTs()}`;
    const text = JSON.stringify({ envelope_id: id, accepts_response_payload: false, ...envelope });
    for (const client of this.clients) client.send(text);
    return id;
  }

  event(event: Record<string, unknown>): string {
    return this.send({
      type: "events_api",
      payload: { team_id: FAKE_TEAM, event_id: `Ev${this.nextTs()}`, event },
    });
  }

  /** 频道里有人发消息（带 @机器人 时同时发 app_mention，和真 Slack 一样） */
  channelMessage(input: {
    channel?: string;
    user: string;
    text: string;
    ts?: string;
    thread_ts?: string;
    files?: Array<Record<string, unknown>>;
    user_team?: string;
    mention?: boolean;
  }): string {
    const ts = input.ts ?? this.nextTs();
    const event = {
      channel: input.channel ?? "C0ROOM",
      channel_type: (input.channel ?? "C0ROOM").startsWith("G") ? "group" : "channel",
      user: input.user,
      text: input.text,
      ts,
      team: FAKE_TEAM,
      user_team: input.user_team ?? this.users.get(input.user)?.team_id ?? FAKE_TEAM,
      ...(input.thread_ts ? { thread_ts: input.thread_ts } : {}),
      ...(input.files ? { files: input.files, subtype: "file_share" } : {}),
    };
    this.event({ type: "message", ...event });
    if (input.mention ?? input.text.includes(`<@${FAKE_BOT_USER}>`)) {
      this.event({ type: "app_mention", ...event });
    }
    return ts;
  }

  /** 服务端要求换连接 */
  disconnect(reason = "refresh_requested"): void {
    for (const client of this.clients) {
      client.send(JSON.stringify({ type: "disconnect", reason }));
    }
  }

  /** 直接把连接掐断（网络断了） */
  drop(): void {
    for (const client of this.clients) client.terminate();
  }

  async stop(): Promise<void> {
    for (const client of this.clients) client.terminate();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    this.http.closeAllConnections();
    await new Promise<void>((resolve) => this.http.close(() => resolve()));
  }

  private async handle(request: IncomingMessage, response: import("node:http").ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    const url = new URL(request.url ?? "/", this.baseUrl);
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    const contentType = String(request.headers["content-type"] ?? "");
    const reply = (body: unknown, status = 200) => {
      response.statusCode = status;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(body));
    };
    if (url.pathname.startsWith("/upload/")) {
      this.uploads.set(url.pathname.slice("/upload/".length), raw);
      response.statusCode = 200;
      response.end("OK");
      return;
    }
    if (url.pathname.startsWith("/files/")) {
      const file = this.files.get(url.pathname.slice("/files/".length));
      if (!file || token !== FAKE_BOT_TOKEN) {
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/html");
        response.end("<html>sign in</html>");
        return;
      }
      response.setHeader("Content-Type", "application/octet-stream");
      response.end(file.data);
      return;
    }
    const method = url.pathname.replace(/^\/api\//, "");
    let body: Record<string, unknown> = {};
    if (contentType.includes("json")) body = JSON.parse(raw.toString() || "{}");
    else
      for (const [key, value] of new URLSearchParams(raw.toString())) {
        body[key] = value;
      }
    this.calls.push({ method, token, body, contentType });
    const forced = this.failures.get(method);
    if (forced) return reply({ ok: false, error: forced });
    const isApp = method === "apps.connections.open";
    if ((isApp && token !== FAKE_APP_TOKEN) || (!isApp && token !== FAKE_BOT_TOKEN)) {
      return reply({ ok: false, error: "invalid_auth" });
    }
    switch (method) {
      case "auth.test":
        return reply({
          ok: true,
          user_id: FAKE_BOT_USER,
          team_id: FAKE_TEAM,
          team: "Hive Inc",
          bot_id: FAKE_BOT_ID,
        });
      case "apps.connections.open":
        this.opens += 1;
        return reply({ ok: true, url: `${this.baseUrl.replace("http", "ws")}/link` });
      case "users.info": {
        const user = this.users.get(String(body.user));
        return user ? reply({ ok: true, user }) : reply({ ok: false, error: "user_not_found" });
      }
      case "conversations.info": {
        const channel = this.channels.find((item) => item.id === body.channel);
        return channel
          ? reply({ ok: true, channel })
          : reply({ ok: false, error: "channel_not_found" });
      }
      case "conversations.list":
        return reply({ ok: true, channels: this.channels, response_metadata: { next_cursor: "" } });
      case "conversations.replies":
        return reply({ ok: true, messages: this.threads.get(String(body.ts)) ?? [] });
      case "conversations.history":
        return reply({ ok: true, messages: this.history });
      case "chat.postMessage": {
        const target = String(body.channel);
        const channel = target.startsWith("U") ? `D${target.slice(1)}` : target;
        return reply({ ok: true, channel, ts: this.nextTs(), message: body });
      }
      case "chat.update":
      case "chat.postEphemeral":
      case "reactions.add":
      case "reactions.remove":
        return reply({ ok: true, ts: body.ts });
      case "files.getUploadURLExternal": {
        const id = `F${this.nextTs().replace(".", "")}`;
        return reply({ ok: true, file_id: id, upload_url: `${this.baseUrl}/upload/${id}` });
      }
      case "files.completeUploadExternal":
        return reply({ ok: true, files: (body.files as Array<{ id: string }>) ?? [] });
      case "files.info":
        return reply({
          ok: true,
          file: {
            id: body.file,
            name: "stub.txt",
            mimetype: "text/plain",
            url_private_download: `${this.baseUrl}/files/stub.txt`,
          },
        });
      default:
        return reply({ ok: false, error: "unknown_method" });
    }
  }
}
