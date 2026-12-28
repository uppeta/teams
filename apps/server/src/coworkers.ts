import type {
  AgentAvatar,
  Coworker,
  CoworkerDone,
  CoworkersResponse,
  Invocation,
  Participant,
} from "@superhive/protocol";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { HiveDatabase } from "./database.js";

/** 近几天算「最近完成」 */
const DONE_DAYS = 7;
const RECENT_LIMIT = 3;
const TASK_LIMIT = 20;
/** 卡片只用开头认标题；提问也够看清在问什么 */
const CONTENT_LIMIT = 600;

/** 一条完成的调用：只取卡片要用的列 */
export type DoneInvocation = {
  id: string;
  roomId: string;
  messageId: string;
  agentName: string;
  finishedAt: string;
};

export type CoworkerSources = {
  /** 没归档房间里的 Agent 成员（已移出的不算） */
  agents: readonly Participant[];
  open: readonly Invocation[];
  /** 新的在前 */
  done: readonly DoneInvocation[];
  canAccess: (roomId: string) => boolean;
  isOnline: (participant: Participant) => boolean;
  content: (messageId: string) => string | undefined;
  avatarOf: (participant: Participant) => AgentAvatar | undefined;
  avatarUrlOf: (participant: Participant) => string | undefined;
  currentModelOf: (participant: Participant) => string | undefined;
};

const keyOf = (name: string) => name.toLocaleLowerCase();

function groupBy<T>(items: Iterable<T>, key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const list = groups.get(key(item));
    if (list) list.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

/**
 * 权限：和请求者没有共同房间的 Agent 整个不出现；有共同房间的，别的房间里的事只说「在忙」。
 * 消息正文只读看得到的房间的。
 */
export function buildCoworkers(sources: CoworkerSources): Coworker[] {
  const { canAccess } = sources;
  const open = groupBy(sources.open, (item) => keyOf(item.agentName));
  const done = groupBy(sources.done, (item) => keyOf(item.agentName));
  const coworkers: Coworker[] = [];
  for (const [key, members] of groupBy(sources.agents, (agent) => keyOf(agent.username))) {
    const visible = members
      .filter((member) => canAccess(member.roomId))
      .sort((a, b) =>
        (b.lastActiveAt ?? b.lastSeenAt).localeCompare(a.lastActiveAt ?? a.lastSeenAt),
      );
    const [primary] = visible;
    if (!primary) continue;
    const online = visible.filter(sources.isOnline);
    const mine = open.get(key) ?? [];
    const finished = (done.get(key) ?? []).filter((item) => canAccess(item.roomId));
    // 身份、头像各房间可以分别设：最近活跃的房间没设就用别的房间的
    const pick = <T>(read: (member: Participant) => T | undefined) =>
      visible.map(read).find((value) => value !== undefined);
    const persona = pick((member) => member.persona);
    const provider = pick((member) => member.provider);
    const avatar = pick(sources.avatarOf);
    const avatarUrl = pick(sources.avatarUrlOf);
    const currentModel = pick(sources.currentModelOf);
    coworkers.push({
      name: primary.username,
      status:
        online.length === 0
          ? "offline"
          : online.some((member) => member.status === "busy")
            ? "busy"
            : "online",
      ...(persona ? { persona } : {}),
      ...(provider ? { provider } : {}),
      ...(avatar ? { avatar } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      ...(currentModel ? { currentModel } : {}),
      roomIds: visible.map((member) => member.roomId),
      tasks: mine
        .filter((invocation) => canAccess(invocation.roomId))
        .slice(0, TASK_LIMIT)
        .map((invocation) => {
          const content = sources.content(
            (invocation.status === "waiting_human" ? invocation.questionMessageId : undefined) ??
              invocation.messageId,
          );
          return { invocation, ...(content ? { content } : {}) };
        }),
      busyElsewhere: mine.some(
        (invocation) => invocation.status === "running" && !canAccess(invocation.roomId),
      ),
      recent: finished.slice(0, RECENT_LIMIT).map((item): CoworkerDone => {
        const content = sources.content(item.messageId);
        return {
          invocationId: item.id,
          roomId: item.roomId,
          messageId: item.messageId,
          finishedAt: item.finishedAt,
          ...(content ? { content } : {}),
        };
      }),
      doneCount: finished.length,
    });
  }
  return coworkers;
}

/** GET /api/coworkers：房主看全部，访客只看和自己有共同房间的 Agent。只读 */
export function registerCoworkerRoutes<P>(
  app: FastifyInstance,
  options: {
    database: HiveDatabase;
    /** 没有凭证时已经回了错误，返回 undefined */
    guard: (request: FastifyRequest, reply: FastifyReply) => P | undefined;
    canAccessRoom: (principal: P, roomId: string) => boolean;
  } & Pick<CoworkerSources, "isOnline" | "avatarOf" | "avatarUrlOf" | "currentModelOf">,
): void {
  const { database, guard, canAccessRoom, ...looks } = options;
  app.get("/api/coworkers", async (request, reply): Promise<CoworkersResponse | typeof reply> => {
    const principal = guard(request, reply);
    if (!principal) return reply;
    const since = new Date(Date.now() - DONE_DAYS * 24 * 60 * 60_000).toISOString();
    return {
      coworkers: buildCoworkers({
        ...looks,
        agents: database.listActiveAgents(),
        open: database.listActiveInvocations(1000),
        done: database.listDoneInvocations(since),
        canAccess: (roomId) => canAccessRoom(principal, roomId),
        content: (messageId) => {
          const message = database.getMessage(messageId);
          return message && !message.deletedAt
            ? message.content.slice(0, CONTENT_LIMIT)
            : undefined;
        },
      }),
    };
  });
}
