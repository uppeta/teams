import WebSocket from "ws";
import { SLACK_DEAD_TOKEN_CODES, SlackApiError, type SlackApi } from "./slack-api.js";

/**
 * Slack Socket Mode 的连接：用 app-level token 调 apps.connections.open 拿一次性 wss 地址，
 * 连上后收 envelope、先 ack 再处理；断线、Slack 要求换连接（disconnect 事件）、长时间没动静都自动重连。
 * 只依赖已有的 ws 包，不引 @slack/socket-mode。
 */

export type SocketEnvelope = {
  envelope_id?: string;
  type?: string;
  payload?: unknown;
  retry_attempt?: number;
  reason?: string;
  [key: string]: unknown;
};

export type SlackSocketOptions = {
  /** 用 app token 建的 API（只用 apps.connections.open） */
  api: SlackApi;
  onEnvelope(envelope: SocketEnvelope): void;
  /** connected：收到 hello；reconnecting：断了、稍后重连；fatal：令牌失效这类重连也没用的错 */
  onState(state: "connected" | "reconnecting" | "fatal", error?: unknown): void;
  /** 多久没收到任何消息 / ping 就当连接死了（Slack 约每 30 秒一次 ping） */
  idleMs?: number;
  /** 重连等待：第 n 次失败等多久（毫秒）；默认 1s 起翻倍到 30s */
  backoffMs?: (attempt: number) => number;
  /** 测试替换 */
  createSocket?: (url: string) => WebSocket;
};

export class SlackSocket {
  private socket: WebSocket | undefined;
  private closed = false;
  private attempt = 0;
  private idleTimer: NodeJS.Timeout | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  /** 第一次 hello 到了才算 start 成功 */
  private firstHello: { resolve(): void; reject(error: unknown): void } | undefined;

  constructor(private readonly options: SlackSocketOptions) {}

  /** 连上并收到 hello 才返回；令牌不对、连不上直接抛错（之后的断线才自动重连） */
  start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.firstHello = { resolve, reject };
      void this.open().catch((error: unknown) => this.failFirst(error));
    });
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.idleTimer);
    this.detach();
  }

  private failFirst(error: unknown): void {
    const first = this.firstHello;
    this.firstHello = undefined;
    if (first) {
      this.close();
      first.reject(error);
    }
  }

  private detach(): void {
    const socket = this.socket;
    this.socket = undefined;
    if (!socket) return;
    socket.removeAllListeners();
    // 之后仍可能有迟到的 error 事件，留一个空处理免得变成未捕获异常
    socket.on("error", () => undefined);
    try {
      socket.terminate();
    } catch {
      // 已经关了
    }
  }

  private async open(): Promise<void> {
    if (this.closed) return;
    const result = await this.options.api.call<{ url?: string }>("apps.connections.open");
    if (this.closed) return;
    if (!result.url) throw new SlackApiError("apps.connections.open", "no_url");
    const socket = (this.options.createSocket ?? ((url) => new WebSocket(url)))(result.url);
    this.detach();
    this.socket = socket;
    socket.on("message", (data: WebSocket.RawData) => this.onMessage(socket, data.toString()));
    socket.on("ping", () => this.touch());
    socket.on("error", () => {
      // close 事件随后会来，重连在那里处理
    });
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.lost();
    });
    this.touch();
  }

  private touch(): void {
    clearTimeout(this.idleTimer);
    if (this.closed) return;
    this.idleTimer = setTimeout(() => {
      // 太久没动静：当它死了
      this.detach();
      this.lost();
    }, this.options.idleMs ?? 90_000);
    this.idleTimer.unref();
  }

  private onMessage(socket: WebSocket, raw: string): void {
    if (this.socket !== socket) return;
    this.touch();
    let envelope: SocketEnvelope;
    try {
      envelope = JSON.parse(raw) as SocketEnvelope;
    } catch {
      return;
    }
    // 先 ack：Slack 几秒内没收到会重发
    if (envelope.envelope_id) {
      try {
        socket.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
      } catch {
        // 连接已断，Slack 会在新连接上重发
      }
    }
    if (envelope.type === "hello") {
      this.attempt = 0;
      const first = this.firstHello;
      this.firstHello = undefined;
      first?.resolve();
      this.options.onState("connected");
      return;
    }
    if (envelope.type === "disconnect") {
      // warning：Slack 过一会儿要断这条连接，到时候 refresh_requested 再换；其余原因立刻换
      if (envelope.reason === "warning") return;
      this.detach();
      this.lost(true);
      return;
    }
    try {
      this.options.onEnvelope(envelope);
    } catch {
      // 处理出错不影响连接；调用方自己记日志
    }
  }

  /** 连接丢了：隔一会儿重连（Slack 要求换连接时立刻连） */
  private lost(immediate = false): void {
    if (this.closed) return;
    clearTimeout(this.idleTimer);
    this.options.onState("reconnecting");
    const wait = immediate
      ? 0
      : (this.options.backoffMs?.(this.attempt) ?? Math.min(1_000 * 2 ** this.attempt, 30_000));
    this.attempt += 1;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      void this.open().catch((error: unknown) => {
        if (error instanceof SlackApiError && SLACK_DEAD_TOKEN_CODES.has(error.code)) {
          this.close();
          this.options.onState("fatal", error);
          return;
        }
        this.lost();
      });
    }, wait);
    this.retryTimer.unref();
  }
}
