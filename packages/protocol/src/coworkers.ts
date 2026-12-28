import type { Invocation, Participant } from "./index.js";

/**
 * 「同事」卡片墙（GET /api/coworkers）：每个 Agent 一条，身份和手上的工作分开。
 * 同一个 Agent 在每个房间各有一条成员记录，这里按名字（不分大小写）并成一个人。
 */
export type CoworkerTask = {
  invocation: Invocation;
  /** 派活的那条消息；在等人回答时是提问本身。撤回、已清理的没有 */
  content?: string;
};

export type CoworkerDone = {
  invocationId: string;
  roomId: string;
  messageId: string;
  finishedAt: string;
  content?: string;
};

export type Coworker = {
  name: string;
  status: Participant["status"];
  persona?: string;
  provider?: Participant["provider"];
  avatar?: Participant["avatar"];
  avatarUrl?: Participant["avatarUrl"];
  currentModel?: string;
  /** 请求者看得到、它也在的房间，最近活跃的在前 */
  roomIds: string[];
  /** 请求者看得到的房间里还没结束、或需要人处理的调用，新的在前 */
  tasks: CoworkerTask[];
  /** 正在请求者看不到的房间里忙：只说在忙，不说哪个房间、什么事 */
  busyElsewhere: boolean;
  /** 最近完成的几件，新的在前 */
  recent: CoworkerDone[];
  /** 近 7 天完成的件数，只算请求者看得到的房间 */
  doneCount: number;
};

export type CoworkersResponse = { coworkers: Coworker[] };
