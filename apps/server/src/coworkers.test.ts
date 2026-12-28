import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Coworker } from "@superhive/protocol";
import { buildApp } from "./app.js";
import { Peer } from "./test-peer.js";

const OWNER = { Authorization: "Bearer test-token", "Content-Type": "application/json" };

/** 「同事」卡片墙：GET /api/coworkers */
describe("GET /api/coworkers", () => {
  let close: (() => Promise<void>) | undefined;
  const peers: Peer[] = [];
  afterEach(async () => {
    for (const peer of peers.splice(0)) peer.socket.close();
    await close?.();
    close = undefined;
  });

  async function start() {
    const app = await buildApp({
      databasePath: ":memory:",
      token: "test-token",
      staticDir: "/definitely-not-present",
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    close = () => app.close();
    const port = (app.server.address() as AddressInfo).port;
    const api = async (method: string, url: string, body?: unknown, headers: object = OWNER) => {
      const plain = { ...(headers as Record<string, string>) };
      if (body === undefined) delete plain["Content-Type"];
      const response = await fetch(`http://127.0.0.1:${port}${url}`, {
        method,
        headers: plain,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: (await response.json()) as Record<string, any> };
    };
    const join = async (
      username: string,
      participantType: "human" | "agent",
      roomId: string,
      extra: object = {},
    ) => {
      const peer = await Peer.connect(`ws://127.0.0.1:${port}/ws`);
      peers.push(peer);
      peer.send({
        type: "participant.join",
        username,
        participantType,
        roomId,
        token: "test-token",
        ...extra,
      });
      await peer.next((event) => event.type === "room.snapshot");
      return peer;
    };
    const guest = async (roomId: string, username: string) => {
      const created = await api("POST", `/api/rooms/${roomId}/invites`, {
        expiresInMinutes: 60,
        allowAgents: false,
      });
      const redeemed = await api(
        "POST",
        "/api/invites/redeem",
        { token: created.body.token, username },
        { "Content-Type": "application/json" },
      );
      return { Authorization: `Bearer ${redeemed.body.token as string}` };
    };
    /** 人派一件活给 Agent，并让它报到 status */
    const work = async (human: Peer, agent: Peer, content: string, statuses: string[]) => {
      human.send({ type: "message.send", clientMessageId: content, content });
      const mention = await agent.next((event) => event.type === "agent.mentioned");
      const messageId = mention.type === "agent.mentioned" ? mention.message.id : "";
      for (const status of statuses) {
        agent.send({ type: "invocation.report", messageId, status });
        await human.next(
          (event) =>
            event.type === "invocation.updated" &&
            event.invocation.messageId === messageId &&
            event.invocation.status === status,
        );
      }
    };
    const wall = async (headers: object = OWNER) =>
      (await api("GET", "/api/coworkers", undefined, headers)).body.coworkers as Coworker[];
    return { api, join, guest, work, wall };
  }

  it("同一个 Agent 在几个房间里只算一个人，手上的和做完的都算在他身上", async () => {
    const { api, join, work, wall } = await start();
    await api("POST", "/api/rooms", { id: "other" });
    const here = await join("设计", "agent", "general", { persona: "出图、改稿" });
    const there = await join("设计", "agent", "other");
    const human = await join("rd", "human", "general");
    const humanThere = await join("rd", "human", "other");
    await work(human, here, "@设计 做海报", ["running", "completed"]);
    await work(humanThere, there, "@设计 做邀请函", ["running"]);

    const list = await wall();
    // 真人不在墙上
    expect(list.map((item) => item.name)).toEqual(["设计"]);
    const [designer] = list;
    expect(designer).toMatchObject({ persona: "出图、改稿", busyElsewhere: false, doneCount: 1 });
    expect([...designer!.roomIds].sort()).toEqual(["general", "other"]);
    expect(designer!.status).not.toBe("offline");
    expect(designer!.tasks.map((task) => [task.invocation.roomId, task.content])).toEqual([
      ["other", "@设计 做邀请函"],
    ]);
    expect(designer!.recent.map((item) => item.content)).toEqual(["@设计 做海报"]);
  });

  it("访客：没有共同房间的 Agent 不出现；别的房间里的事只说在忙，不带房间和内容", async () => {
    const { api, join, guest, work, wall } = await start();
    await api("POST", "/api/rooms", { id: "secret" });
    await join("设计", "agent", "general");
    const hidden = await join("设计", "agent", "secret");
    await join("财务", "agent", "secret");
    const human = await join("rd", "human", "secret");
    await work(human, hidden, "@设计 旧的机密", ["running", "completed"]);
    await work(human, hidden, "@设计 机密海报", ["running"]);

    const headers = await guest("general", "alice");
    const list = await wall(headers);
    expect(list.map((item) => item.name)).toEqual(["设计"]);
    expect(list[0]).toMatchObject({
      roomIds: ["general"],
      tasks: [],
      busyElsewhere: true,
      recent: [],
      doneCount: 0,
    });
    const raw = JSON.stringify(list);
    expect(raw).not.toContain("机密");
    expect(raw).not.toContain("secret");
    expect((await wall()).map((item) => item.name).sort()).toEqual(["设计", "财务"].sort());
    expect((await api("GET", "/api/coworkers", undefined, {})).status).toBe(401);
  });

  it("归档房间里的 Agent 不列；断线的显示离线", async () => {
    const { api, join, wall } = await start();
    await api("POST", "/api/rooms", { id: "old" });
    await join("旧人", "agent", "old");
    const agent = await join("设计", "agent", "general");
    await api("PATCH", "/api/rooms/old", { archived: true });
    expect((await wall()).map((item) => [item.name, item.status])).toEqual([["设计", "online"]]);
    agent.socket.close();
    await expect.poll(async () => (await wall())[0]?.status).toBe("offline");
  });
});
