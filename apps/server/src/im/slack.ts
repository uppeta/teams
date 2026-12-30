import { serverText } from "@superhive/protocol";
import { imLocaleOf, imText, type ImLocale } from "./im-texts.js";
import { CARD_CALLBACKS_CONFIG, GROUP_ALL_MESSAGES_CONFIG } from "./types.js";
import {
  SLACK_DEAD_TOKEN_CODES,
  SlackApi,
  SlackApiError,
  type SlackApiOptions,
} from "./slack-api.js";
import { renderSlackRich, actionValueOf, formOfState, slackMrkdwn } from "./slack-blocks.js";
import { SlackSocket, type SlackSocketOptions, type SocketEnvelope } from "./slack-socket.js";
import type { ImConfig } from "./im-store.js";
import {
  ImHistoryDeniedError,
  ImTextError,
  USER_TARGET,
  type ImAction,
  type ImChannelDriver,
  type ImContext,
  type ImContextItem,
  type ImContextRequest,
  type ImInbound,
  type ImInboundFile,
  type ImLoginCallbacks,
  type ImLoginResult,
  type ImRich,
  type ImTransport,
  type ImTransportEvents,
} from "./types.js";

/**
 * Slack 渠道：Socket Mode（WebSocket，不需要公网回调地址）收事件，Web API 发消息。
 * 连接设置是贴两把令牌（bot token xoxb-、app-level token xapp-）加房主自己的成员 ID，没有扫码。
 * 回复一律贴回同一个讨论串（thread_ts）；富消息用顶层 text + blocks，永远不用 attachments（见 slack-blocks.ts）。
 *
 * 谁能叫 Agent：频道里所有「工作区正式成员」。访客（is_restricted / is_ultra_restricted）和
 * Slack Connect 外部组织的人（user 的 team_id 不是机器人所在工作区）发的消息一律静默忽略。
 * 非房主发起的任务照飞书群组的既有规则走（im-hub 里的访客机制），这里不放宽。
 */

export const SLACK_MAX_FILE_BYTES = 20 * 1024 * 1024;
const USER_TTL_MS = 10 * 60_000;
const SEEN_MAX = 2_000;

type SlackSecret = { botToken: string; appToken: string };

export function parseSlackSecret(secret: string): SlackSecret {
  try {
    const parsed = JSON.parse(secret) as Partial<SlackSecret>;
    if (typeof parsed.botToken === "string" && typeof parsed.appToken === "string") {
      return { botToken: parsed.botToken, appToken: parsed.appToken };
    }
  } catch {
    // 下面统一报
  }
  throw new ImTextError(serverText("error.im.slackNoCredentials"));
}

type SlackUser = {
  id: string;
  name?: string;
  real_name?: string;
  is_bot?: boolean;
  deleted?: boolean;
  is_restricted?: boolean;
  is_ultra_restricted?: boolean;
  is_stranger?: boolean;
  team_id?: string;
  profile?: { display_name?: string; real_name?: string };
};

type SlackFile = {
  id?: string;
  name?: string;
  title?: string;
  mimetype?: string;
  url_private?: string;
  url_private_download?: string;
  file_access?: string;
};

type SlackEvent = {
  type?: string;
  subtype?: string;
  channel?: string;
  channel_type?: string;
  user?: string;
  bot_id?: string;
  username?: string;
  bot_profile?: { name?: string };
  text?: string;
  ts?: string;
  thread_ts?: string;
  team?: string;
  user_team?: string;
  files?: SlackFile[];
  hidden?: boolean;
};

const IGNORED_SUBTYPES = new Set([
  "message_changed",
  "message_deleted",
  "message_replied",
  "channel_join",
  "channel_leave",
  "channel_topic",
  "channel_purpose",
  "channel_name",
  "channel_archive",
  "channel_unarchive",
  "group_join",
  "group_leave",
  "pinned_item",
  "unpinned_item",
  "reminder_add",
]);

/** 飞书风格的表情名（hub 里用的 Typing、DONE）换成 Slack 的表情短码 */
const REACTIONS: Record<string, string> = {
  Typing: "hourglass_flowing_sand",
  DONE: "white_check_mark",
};

export const slackDisplayName = (user: SlackUser | undefined, fallback: string): string =>
  user?.profile?.display_name?.trim() ||
  user?.profile?.real_name?.trim() ||
  user?.real_name?.trim() ||
  user?.name?.trim() ||
  fallback;

const isChannelId = (chatId: string) => /^[CGD][A-Z0-9]+$/.test(chatId);
const isDm = (chatId: string) => chatId.startsWith("D");

/** Slack 里的消息 ID：频道 ID + ts（externalId 要能单独定位一条消息，所以带上频道） */
export const slackExternalId = (channel: string, ts: string) => `${channel}:${ts}`;
function splitExternalId(externalId: string): { channel: string; ts: string } | undefined {
  const at = externalId.indexOf(":");
  if (at <= 0) return undefined;
  return { channel: externalId.slice(0, at), ts: externalId.slice(at + 1) };
}

export type SlackDriverOptions = {
  /** 测试里指向本地假 Slack：Web API 地址、WebSocket 重连参数 */
  apiBaseUrl?: string;
  fetch?: typeof fetch;
  socket?: Pick<SlackSocketOptions, "idleMs" | "backoffMs" | "createSocket">;
  /** start 等 hello 的时间 */
  helloTimeoutMs?: number;
  /** 连接断了多久还没恢复就在网页上标成出错 */
  reconnectGraceMs?: number;
};

class SlackTransport implements ImTransport {
  private readonly api: SlackApi;
  private readonly appApi: SlackApi;
  private socket: SlackSocket | undefined;
  private events: ImTransportEvents | undefined;
  private closed = false;
  private botUserId: string;
  private botId: string | undefined;
  private teamId: string;
  private readonly users = new Map<string, { at: number; user: SlackUser | undefined }>();
  private readonly seen = new Set<string>();
  /** 消息 → 它所在讨论串的根 ts：回复贴回同一个串 */
  private readonly threadRoots = new Map<string, string>();
  /** 用户 → 和机器人的私聊频道（chat.postMessage 发到用户 ID 时 Slack 回的） */
  private readonly dmOf = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();
  private graceTimer: NodeJS.Timeout | undefined;
  private reportedError = false;

  constructor(
    private readonly config: ImConfig,
    secret: string,
    private readonly locale: (() => ImLocale) | undefined,
    private readonly options: SlackDriverOptions,
  ) {
    const tokens = parseSlackSecret(secret);
    const base = {
      ...(options.apiBaseUrl ? { baseUrl: options.apiBaseUrl } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
    } satisfies Partial<SlackApiOptions>;
    this.api = new SlackApi({ token: tokens.botToken, ...base });
    this.appApi = new SlackApi({ token: tokens.appToken, ...base });
    this.botUserId = config.botUserId ?? "";
    this.botId = config.botId;
    this.teamId = config.teamId ?? "";
  }

  async start(events: ImTransportEvents): Promise<void> {
    this.events = events;
    // 重新确认令牌还有效、机器人是谁（config 里记的是连接时的值）
    const me = await this.call(() =>
      this.api.call<{ user_id?: string; team_id?: string; bot_id?: string }>("auth.test"),
    );
    this.botUserId = me.user_id ?? this.botUserId;
    this.teamId = me.team_id ?? this.teamId;
    this.botId = me.bot_id ?? this.botId;
    const socket = new SlackSocket({
      api: this.appApi,
      ...this.options.socket,
      onEnvelope: (envelope) => this.enqueue(envelope),
      onState: (state) => this.onSocketState(state),
    });
    this.socket = socket;
    await withTimeout(socket.start(), this.options.helloTimeoutMs ?? 20_000, () => {
      socket.close();
    }).catch((error: unknown) => {
      if (error instanceof SlackApiError && SLACK_DEAD_TOKEN_CODES.has(error.code)) {
        throw new ImTextError(serverText("error.im.slackAppToken", { error: error.code }));
      }
      throw error;
    });
  }

  /** 令牌被撤销这类错误转成要房主重新连接的提示 */
  private async call<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof SlackApiError && SLACK_DEAD_TOKEN_CODES.has(error.code)) {
        this.socket?.close();
        throw new ImTextError(serverText("error.im.slackRevoked"));
      }
      throw error;
    }
  }

  private onSocketState(state: "connected" | "reconnecting" | "fatal"): void {
    if (this.closed) return;
    if (state === "connected") {
      clearTimeout(this.graceTimer);
      this.graceTimer = undefined;
      if (this.reportedError) {
        this.reportedError = false;
        this.events?.onStatus("connected");
      }
      return;
    }
    if (state === "fatal") {
      this.reportedError = true;
      this.events?.onStatus("error", serverText("error.im.slackRevoked"));
      return;
    }
    // 重连是常态（Slack 每隔几小时会要求换连接）：短暂断开不显示成出错，久了才说
    if (this.graceTimer) return;
    this.graceTimer = setTimeout(() => {
      this.graceTimer = undefined;
      this.reportedError = true;
      this.events?.onStatus("error", serverText("error.im.slackSocketClosed"));
    }, this.options.reconnectGraceMs ?? 20_000);
    this.graceTimer.unref();
  }

  /* ---------- 入站 ---------- */

  /** 同一个连接上的事件按到达顺序一条条处理（查用户名字、下载上下文都是异步的，不能让后到的先进房间） */
  private enqueue(envelope: SocketEnvelope): void {
    this.queue = this.queue.then(() =>
      this.handleEnvelope(envelope).catch((error: unknown) => {
        console.warn(
          `[im] slack event failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }),
    );
  }

  private async handleEnvelope(envelope: SocketEnvelope): Promise<void> {
    const events = this.events;
    if (!events || this.closed) return;
    if (envelope.type === "interactive") {
      await this.handleInteractive(envelope.payload as Record<string, unknown>, events);
      return;
    }
    if (envelope.type !== "events_api") return;
    const payload = envelope.payload as { event_id?: string; event?: SlackEvent } | undefined;
    const event = payload?.event;
    if (!event || (event.type !== "message" && event.type !== "app_mention")) return;
    const inbound = await this.normalize(event, event.type === "app_mention");
    if (inbound) await this.deliver(inbound, events);
  }

  private remember(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > SEEN_MAX) this.seen.delete(this.seen.values().next().value!);
    return true;
  }

  /** 工作区正式成员才算：不是访客、不是外部组织的人。查不到用户信息时按不是处理（宁可漏、不放行） */
  private async isMember(userId: string, eventTeam?: string): Promise<boolean> {
    if (userId === this.config.ownerActorId) return true;
    if (eventTeam && this.teamId && eventTeam !== this.teamId) return false;
    const user = await this.user(userId);
    if (!user || user.deleted) return false;
    if (user.is_restricted || user.is_ultra_restricted || user.is_stranger) return false;
    if (user.team_id && this.teamId && user.team_id !== this.teamId) return false;
    return true;
  }

  private async user(userId: string): Promise<SlackUser | undefined> {
    const cached = this.users.get(userId);
    if (cached && Date.now() - cached.at < USER_TTL_MS) return cached.user;
    let user: SlackUser | undefined;
    try {
      user = (await this.api.call<{ user?: SlackUser }>("users.info", { user: userId })).user;
    } catch (error) {
      if (error instanceof SlackApiError && SLACK_DEAD_TOKEN_CODES.has(error.code)) throw error;
      user = undefined;
    }
    this.users.set(userId, { at: Date.now(), user });
    return user;
  }

  /** 把 Slack 事件变成中枢认的 ImInbound；不该处理的（自己说的以外的杂项、访客、外部人）返回 undefined */
  private async normalize(event: SlackEvent, mentioned: boolean): Promise<ImInbound | undefined> {
    if (!event.channel || !event.ts) return undefined;
    if (event.subtype && IGNORED_SUBTYPES.has(event.subtype)) return undefined;
    if (event.hidden) return undefined;
    const fromBotMessage =
      event.subtype === "bot_message" || (!event.user && Boolean(event.bot_id));
    const senderId = event.user ?? event.bot_id;
    if (!senderId) return undefined;
    // 同一条消息会同时以 message 和 app_mention 到：只处理先到的
    if (!this.remember(`${event.channel}:${event.ts}`)) return undefined;
    const fromSelf =
      senderId === this.botUserId || (Boolean(this.botId) && event.bot_id === this.botId);
    let fromBot = fromBotMessage;
    let senderName = event.username ?? event.bot_profile?.name;
    if (!fromSelf && !fromBotMessage) {
      if (!(await this.isMember(senderId, event.user_team))) return undefined;
      const sender = await this.user(senderId);
      if (sender?.is_bot) {
        fromBot = true;
        senderName = slackDisplayName(sender, senderId);
      }
    }
    const chatType = event.channel_type === "im" || isDm(event.channel) ? "p2p" : "group";
    const raw = event.text ?? "";
    const botMention = `<@${this.botUserId}>`;
    const mentionIds = [...raw.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)].map(
      (match) => match[1]!,
    );
    const names = new Map<string, string>();
    const mentionedList: NonNullable<ImInbound["mentioned"]> = [];
    for (const id of new Set(mentionIds)) {
      if (id === this.botUserId) continue;
      const user = await this.user(id);
      const name = slackDisplayName(user, id);
      names.set(id, name);
      mentionedList.push({ id, name, ...(user?.is_bot ? { bot: true } : {}) });
    }
    const text = plainText(raw.split(botMention).join(""), names).trim();
    const files = await this.filesOf(event);
    const root = event.thread_ts && event.thread_ts !== event.ts ? event.thread_ts : undefined;
    const externalId = slackExternalId(event.channel, event.ts);
    // 回复贴回这条消息所在的串：串里的消息贴根，不在串里的以它自己为根（私聊里不开串）
    if (root) this.threadRoots.set(externalId, root);
    this.limitMap(this.threadRoots);
    const inbound: ImInbound = {
      externalId,
      chatId: event.channel,
      chatType,
      senderId,
      text,
      mentionsBot: mentioned || raw.includes(botMention),
      ...(root
        ? {
            threadId: root,
            replyToExternalId: slackExternalId(event.channel, root),
            rootExternalId: slackExternalId(event.channel, root),
          }
        : {}),
      ...(files.length ? { files } : {}),
      ...(!text && !files.length ? { unsupported: true } : {}),
      ...(mentionedList.length
        ? { mentionedIds: mentionedList.map((item) => item.id), mentioned: mentionedList }
        : {}),
      ...(mentionedList.some((item) => item.bot) ? { mentionsOtherBot: true } : {}),
      ...(fromBot ? { fromBot: true } : {}),
      ...(fromSelf ? { fromSelf: true, fromBot: true } : {}),
      ...(senderName ? { senderName } : {}),
      sentAt: new Date(Number(event.ts) * 1000).toISOString(),
    };
    return inbound;
  }

  private limitMap(map: Map<string, string>): void {
    if (map.size > SEEN_MAX) map.delete(map.keys().next().value!);
  }

  private async filesOf(event: SlackEvent): Promise<ImInboundFile[]> {
    const files: ImInboundFile[] = [];
    for (const file of event.files ?? []) {
      let full = file;
      // 只有 id、没有下载地址（file_access 要查）：补一次 files.info
      if (!full.url_private && !full.url_private_download && full.id) {
        try {
          full =
            (await this.api.call<{ file?: SlackFile }>("files.info", { file: full.id })).file ??
            full;
        } catch {
          continue;
        }
      }
      const url = full.url_private_download ?? full.url_private;
      if (!url) continue;
      files.push({
        key: url,
        kind: full.mimetype?.startsWith("image/") ? "image" : "file",
        ...(full.name || full.title ? { name: full.name ?? full.title! } : {}),
      });
    }
    return files;
  }

  private async deliver(inbound: ImInbound, events: ImTransportEvents): Promise<void> {
    if (!inbound.fromSelf) {
      const wanted = events.contextWanted?.(inbound);
      if (wanted) {
        const context = await this.contextOf(inbound, wanted, events).catch(() => undefined);
        if (context) inbound.context = context;
      }
    }
    events.onMessage(inbound);
  }

  /** 讨论串里的上下文：根消息和串里最近几条（需要 channels:history / groups:history） */
  private async contextOf(
    inbound: ImInbound,
    request: ImContextRequest,
    events: ImTransportEvents,
  ): Promise<ImContext | undefined> {
    const root = inbound.threadId;
    if (!root) return undefined;
    const channel = inbound.chatId;
    let replies: SlackEvent[];
    try {
      const result = await this.api.call<{ messages?: SlackEvent[] }>("conversations.replies", {
        channel,
        ts: root,
        limit: 30,
      });
      replies = result.messages ?? [];
    } catch (error) {
      if (error instanceof SlackApiError)
        return { items: [], unavailable: error.code === "missing_scope" ? "denied" : "failed" };
      throw error;
    }
    const current = inbound.externalId.slice(channel.length + 1);
    const items: ImContextItem[] = [];
    for (const message of replies) {
      if (!message.ts || message.ts === current) continue;
      const isRoot = message.ts === root;
      const relation = isRoot
        ? request.root || request.parent
          ? "root"
          : undefined
        : request.thread
          ? "thread"
          : undefined;
      if (!relation) continue;
      const senderId = message.user ?? message.bot_id ?? "";
      const fromSelf =
        senderId === this.botUserId || (Boolean(this.botId) && message.bot_id === this.botId);
      const known = events.nameOf?.(senderId);
      const sender =
        known ??
        (message.user
          ? slackDisplayName(await this.user(message.user), "")
          : (message.username ?? ""));
      items.push({
        externalId: slackExternalId(channel, message.ts),
        relation,
        sender,
        ...(senderId ? { senderId } : {}),
        ...(fromSelf ? { fromSelf: true } : {}),
        sentAt: new Date(Number(message.ts) * 1000).toISOString(),
        text: plainText(message.text ?? "", new Map()),
      });
    }
    const limit = request.thread ?? 0;
    const rootItems = items.filter((item) => item.relation === "root");
    const threadItems = items.filter((item) => item.relation === "thread");
    const kept = threadItems.slice(-limit || undefined);
    return {
      items: [...rootItems, ...(limit ? kept : [])],
      ...(limit && threadItems.length > kept.length
        ? { omitted: threadItems.length - kept.length }
        : {}),
    };
  }

  /** 卡片上的按钮：Slack 要求先 ack（socket 层已做），这里处理完用 chat.update 换成新内容 */
  private async handleInteractive(
    payload: Record<string, unknown>,
    events: ImTransportEvents,
  ): Promise<void> {
    if (payload.type !== "block_actions") return;
    const user = (payload.user as { id?: string; team_id?: string } | undefined) ?? {};
    const channel = (payload.channel as { id?: string } | undefined)?.id;
    const message = payload.message as { ts?: string } | undefined;
    const action = (
      payload.actions as Array<{ value?: string; selected_option?: { value?: string } }> | undefined
    )?.[0];
    const value = actionValueOf(action?.value ?? action?.selected_option?.value);
    if (!user.id || !channel || !message?.ts || !value) return;
    if (!(await this.isMember(user.id, user.team_id))) return;
    const form = value.do === "answer_form" ? formOfState(payload.state) : undefined;
    const imAction: ImAction = {
      externalId: slackExternalId(channel, message.ts),
      chatId: channel,
      operatorId: user.id,
      value,
      ...(form ? { form } : {}),
    };
    const result = events.onAction?.(imAction);
    if (!result) return;
    if (result.rich) {
      await this.updateRich(imAction.externalId, result.rich).catch(() => undefined);
    }
    if (result.toast && (!result.rich || result.toast.type !== "success")) {
      await this.api
        .call("chat.postEphemeral", { channel, user: user.id, text: result.toast.text }, true)
        .catch(() => undefined);
    }
  }

  /* ---------- 出站 ---------- */

  /** 发送目标：user:U… 发到这个人的私聊（Slack 允许 chat.postMessage 直接填用户 ID） */
  private target(chatId: string): string {
    return chatId.startsWith(USER_TARGET) ? chatId.slice(USER_TARGET.length) : chatId;
  }

  /** 回复贴到哪个串：被回复消息所在串的根，没有串就以它自己为根；私聊里没有串时不开串 */
  private threadFor(chatId: string, replyTo: string | undefined): string | undefined {
    if (!replyTo) return undefined;
    const parts = splitExternalId(replyTo);
    if (!parts) return undefined;
    const root = this.threadRoots.get(replyTo);
    if (root) return root;
    return isDm(parts.channel) ? undefined : parts.ts;
  }

  private async post(
    chatId: string,
    body: Record<string, unknown>,
    replyTo: string | undefined,
  ): Promise<string | undefined> {
    const thread = this.threadFor(chatId, replyTo);
    const result = await this.call(() =>
      this.api.call<{ channel?: string; ts?: string }>(
        "chat.postMessage",
        {
          channel: this.target(chatId),
          ...body,
          ...(thread ? { thread_ts: thread } : {}),
          unfurl_links: false,
          unfurl_media: false,
        },
        true,
      ),
    );
    if (!result.channel || !result.ts) return undefined;
    if (chatId.startsWith(USER_TARGET)) this.dmOf.set(this.target(chatId), result.channel);
    const externalId = slackExternalId(result.channel, result.ts);
    if (thread) this.threadRoots.set(externalId, thread);
    this.limitMap(this.threadRoots);
    return externalId;
  }

  async sendText(chatId: string, text: string, replyTo?: string): Promise<string | undefined> {
    // 飞书写法的提及 <at user_id="U…">名字</at> 换成 Slack 的 <@U…>
    const withAt = text.replace(
      /<at user_id="([^"]+)">[^<]*<\/at>/g,
      (_w, id: string) => `<@${id.replace(/[^A-Za-z0-9]/g, "")}>`,
    );
    const parts = withAt.split(/(<@[A-Za-z0-9]+>)/);
    const body = parts
      .map((part) => (/^<@[A-Za-z0-9]+>$/.test(part) ? part : slackMrkdwn(part)))
      .join("");
    return this.post(chatId, { text: body.slice(0, 39_000) }, replyTo);
  }

  async sendRich(
    chatId: string,
    rich: ImRich,
    fallback: string,
    replyTo?: string,
    hooks?: { onImagesDropped?(): void },
  ): Promise<string | undefined> {
    const message = renderSlackRich(rich);
    try {
      return await this.post(chatId, { text: message.text, blocks: message.blocks }, replyTo);
    } catch (error) {
      if (error instanceof ImTextError) throw error;
      console.warn(
        `[im] Slack 的 blocks 消息发送失败，已改发文字：${error instanceof Error ? error.message : String(error)}`,
      );
      if (rich.images?.length) hooks?.onImagesDropped?.();
      return this.sendText(chatId, fallback, replyTo);
    }
  }

  async updateRich(externalId: string, rich: ImRich): Promise<void> {
    const parts = splitExternalId(externalId);
    if (!parts) return;
    const message = renderSlackRich(rich);
    await this.call(() =>
      this.api.call(
        "chat.update",
        { channel: parts.channel, ts: parts.ts, text: message.text, blocks: message.blocks },
        true,
      ),
    );
  }

  async react(externalId: string, emoji: string): Promise<string | undefined> {
    const parts = splitExternalId(externalId);
    if (!parts) return undefined;
    const name = REACTIONS[emoji] ?? emoji.toLowerCase();
    try {
      await this.api.call(
        "reactions.add",
        { channel: parts.channel, timestamp: parts.ts, name },
        true,
      );
    } catch (error) {
      if (!(error instanceof SlackApiError && error.code === "already_reacted")) throw error;
    }
    return name;
  }

  async unreact(externalId: string, reactionId: string): Promise<void> {
    const parts = splitExternalId(externalId);
    if (!parts) return;
    await this.api.call(
      "reactions.remove",
      { channel: parts.channel, timestamp: parts.ts, name: reactionId },
      true,
    );
  }

  async sendFile(
    chatId: string,
    file: { name: string; mime: string; kind: "image" | "file"; data: Buffer },
    replyTo?: string,
  ): Promise<string | undefined> {
    const user = this.target(chatId);
    const channel = chatId.startsWith(USER_TARGET) ? this.dmOf.get(user) : chatId;
    if (!channel || !isChannelId(channel))
      throw new SlackApiError("files.completeUploadExternal", "no_channel");
    const slot = await this.call(() =>
      this.api.call<{ upload_url: string; file_id: string }>("files.getUploadURLExternal", {
        filename: file.name,
        length: file.data.length,
      }),
    );
    await this.api.uploadBytes(slot.upload_url, file.data);
    const thread = this.threadFor(channel, replyTo);
    await this.call(() =>
      this.api.call(
        "files.completeUploadExternal",
        {
          files: [{ id: slot.file_id, title: file.name }],
          channel_id: channel,
          ...(thread ? { thread_ts: thread } : {}),
        },
        true,
      ),
    );
    return undefined;
  }

  async download(
    _externalId: string,
    file: ImInboundFile,
  ): Promise<{ name: string; data: Buffer }> {
    try {
      const data = await this.api.download(file.key, SLACK_MAX_FILE_BYTES);
      return { name: file.name ?? file.key.split("/").pop() ?? "slack-file", data };
    } catch (error) {
      if (error instanceof SlackApiError && error.method === "download") {
        throw new ImTextError(
          error.code === "too_large"
            ? serverText("error.im.fileTooLarge")
            : serverText("error.im.slackFile"),
        );
      }
      throw error;
    }
  }

  async chatType(chatId: string): Promise<"p2p" | "group" | undefined> {
    return chatId.startsWith(USER_TARGET) || isDm(chatId) ? "p2p" : "group";
  }

  async chatName(chatId: string): Promise<string | undefined> {
    const result = await this.api.call<{ channel?: { name?: string } }>("conversations.info", {
      channel: chatId,
    });
    return result.channel?.name;
  }

  async memberName(_chatId: string, userId: string): Promise<string | undefined> {
    const user = await this.user(userId);
    return user ? slackDisplayName(user, userId) : undefined;
  }

  /** 网页上选频道用：机器人看得到的公开频道和它所在的私有频道 */
  async listChats(): Promise<Array<{ id: string; name: string; private?: boolean }>> {
    const chats: Array<{ id: string; name: string; private?: boolean }> = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const result = await this.api.call<{
        channels?: Array<{
          id: string;
          name?: string;
          is_private?: boolean;
          is_member?: boolean;
          is_archived?: boolean;
        }>;
        response_metadata?: { next_cursor?: string };
      }>("conversations.list", {
        types: "public_channel,private_channel",
        exclude_archived: true,
        limit: 200,
        ...(cursor ? { cursor } : {}),
      });
      for (const channel of result.channels ?? []) {
        if (channel.name && channel.is_member) {
          chats.push({
            id: channel.id,
            name: channel.name,
            ...(channel.is_private ? { private: true } : {}),
          });
        }
      }
      cursor = result.response_metadata?.next_cursor || undefined;
      if (!cursor) break;
    }
    return chats;
  }

  async groupHistory(chatId: string, sinceMs: number, limit: number): Promise<ImInbound[]> {
    let messages: SlackEvent[];
    try {
      const result = await this.api.call<{ messages?: SlackEvent[] }>("conversations.history", {
        channel: chatId,
        oldest: (sinceMs / 1000).toFixed(6),
        limit: Math.min(limit, 200),
      });
      messages = result.messages ?? [];
    } catch (error) {
      if (
        error instanceof SlackApiError &&
        ["missing_scope", "not_in_channel", "channel_not_found"].includes(error.code)
      ) {
        throw new ImHistoryDeniedError(error.code);
      }
      throw error;
    }
    const inbound: ImInbound[] = [];
    // Slack 返回新的在前
    for (const message of messages.reverse()) {
      const normalized = await this.normalize(
        { ...message, channel: chatId, channel_type: "channel" },
        false,
      );
      if (normalized && !normalized.fromSelf) inbound.push(normalized);
    }
    return inbound.slice(-limit);
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.graceTimer);
    this.socket?.close();
    this.socket = undefined;
  }
}

/** Slack 文本里的 <…> 转成纯文字：提及换成名字，链接写成「文字 (地址)」，再还原 &lt; &gt; &amp; */
export function plainText(raw: string, names: Map<string, string>): string {
  return raw
    .replace(
      /<@([UW][A-Z0-9]+)(?:\|([^>]*))?>/g,
      (_w, id: string, label?: string) => `@${names.get(id) ?? label ?? id}`,
    )
    .replace(/<#([A-Z0-9]+)(?:\|([^>]*))?>/g, (_w, id: string, name?: string) =>
      name ? `#${name}` : `#${id}`,
    )
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, "@$1")
    .replace(/<!subteam\^[A-Z0-9]+(?:\|([^>]*))?>/g, (_w, label?: string) => label ?? "@group")
    .replace(/<((?:https?:|mailto:)[^>|]+)\|([^>]*)>/g, (_w, url: string, label: string) =>
      label === url ? url : `${label} (${url})`,
    )
    .replace(/<((?:https?:|mailto:)[^>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(new Error("slack: 连接超时，没收到 hello"));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

const TOKEN_BOT = /^xoxb-[A-Za-z0-9-]{10,}$/;
const TOKEN_APP = /^xapp-[A-Za-z0-9-]{10,}$/;
const MEMBER_ID = /^[UW][A-Z0-9]{2,}$/;

export function createSlackDriver(options: SlackDriverOptions = {}): ImChannelDriver {
  const apiOptions = (token: string): SlackApiOptions => ({
    token,
    ...(options.apiBaseUrl ? { baseUrl: options.apiBaseUrl } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  return {
    channel: "slack",
    // 纯文字单条别太长；blocks 里每段正文有 3000 字的上限，hub 按 richTextLength 先裁
    maxTextLength: 3500,
    richTextLength: 2800,
    capabilities: [GROUP_ALL_MESSAGES_CONFIG, CARD_CALLBACKS_CONFIG],
    async login(callbacks: ImLoginCallbacks): Promise<ImLoginResult> {
      const input = callbacks.slack;
      if (!input) throw new ImTextError(serverText("error.im.slackNoCredentials"));
      const botToken = input.botToken.trim();
      const appToken = input.appToken.trim();
      const ownerUserId = input.ownerUserId.trim().toUpperCase();
      if (!TOKEN_BOT.test(botToken) || !TOKEN_APP.test(appToken)) {
        throw new ImTextError(serverText("error.im.slackBadToken"));
      }
      if (!MEMBER_ID.test(ownerUserId)) {
        throw new ImTextError(serverText("error.im.slackOwner", { id: ownerUserId }));
      }
      const api = new SlackApi(apiOptions(botToken));
      let me: { user_id?: string; team_id?: string; team?: string; bot_id?: string };
      try {
        me = await api.call("auth.test");
      } catch (error) {
        throw new ImTextError(
          serverText("error.im.slackAuthFailed", {
            error: error instanceof SlackApiError ? error.code : "network",
          }),
        );
      }
      if (!me.user_id || !me.team_id) {
        throw new ImTextError(
          serverText("error.im.slackAuthFailed", { error: "invalid_response" }),
        );
      }
      try {
        await new SlackApi(apiOptions(appToken)).call("apps.connections.open");
      } catch (error) {
        throw new ImTextError(
          serverText("error.im.slackAppToken", {
            error: error instanceof SlackApiError ? error.code : "network",
          }),
        );
      }
      let owner: SlackUser | undefined;
      try {
        owner = (await api.call<{ user?: SlackUser }>("users.info", { user: ownerUserId })).user;
      } catch {
        owner = undefined;
      }
      if (!owner || owner.deleted || owner.is_bot) {
        throw new ImTextError(serverText("error.im.slackOwner", { id: ownerUserId }));
      }
      if (
        owner.is_restricted ||
        owner.is_ultra_restricted ||
        (owner.team_id && owner.team_id !== me.team_id)
      ) {
        throw new ImTextError(serverText("error.im.slackOwnerGuest"));
      }
      const team = me.team ?? me.team_id;
      return {
        ownerActorId: ownerUserId,
        label: imText(imLocaleOf(callbacks.locale), "im.slack.label", { team }),
        config: {
          teamId: me.team_id,
          teamName: team,
          botUserId: me.user_id,
          ...(me.bot_id ? { botId: me.bot_id } : {}),
          identity: `${me.team_id}:${me.user_id}`,
          ownerActorId: ownerUserId,
          [GROUP_ALL_MESSAGES_CONFIG]: "1",
          [CARD_CALLBACKS_CONFIG]: "1",
        } satisfies ImConfig,
        secret: JSON.stringify({ botToken, appToken } satisfies SlackSecret),
        identityKey: "identity",
      };
    },
    createTransport({ config, secret, locale }) {
      return new SlackTransport(config, secret, locale, options);
    },
  };
}

export const slackDriver = createSlackDriver();
