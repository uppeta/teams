// @vitest-environment jsdom

import type { Coworker, CoworkerTask, Invocation, RoomSummary } from "@superhive/protocol";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoworkerWallPanel } from "./coworker-wall";
import { coworkerView, coworkerViews, workKind } from "./coworkers";

afterEach(cleanup);

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

function task(
  status: Invocation["status"],
  content: string,
  extra: Partial<Invocation> = {},
): CoworkerTask {
  return {
    content,
    invocation: {
      id: content,
      roomId: "build",
      messageId: `m-${content}`,
      agentId: "a",
      agentName: "设计",
      requesterName: "rd",
      requesterType: "human",
      status,
      attempts: 1,
      createdAt: at(30),
      updatedAt: at(10),
      ...(status === "running" ? { startedAt: at(12) } : {}),
      ...extra,
    } as Invocation,
  };
}

function person(name: string, extra: Partial<Coworker> = {}): Coworker {
  return {
    name,
    status: "online",
    roomIds: ["build"],
    tasks: [],
    busyElsewhere: false,
    recent: [],
    doneCount: 0,
    ...extra,
  };
}

const rooms = [
  { id: "build", name: "build" },
  { id: "design", name: "design" },
] as RoomSummary[];

function setup(coworkers: Coworker[], me = { username: "rd", isOwner: true }) {
  const handlers = {
    onOpenMessage: vi.fn(),
    onOpenRoom: vi.fn(),
    onRetry: vi.fn(),
    onClose: vi.fn(),
  };
  render(
    <CoworkerWallPanel
      coworkers={coworkers}
      status="ready"
      rooms={rooms}
      currentRoomId="build"
      me={me}
      {...handlers}
    />,
  );
  return handlers;
}

const card = (name: string) =>
  screen.getByRole("button", { name }).closest<HTMLElement>(".coworker-card")!;

describe("coworkerView", () => {
  it("等人回答 > 在忙 > 卡住 > 空闲；旧的失败不盖过手上正在做的", () => {
    const failed = task("failed", "旧的");
    const running = task("running", "新的");
    const waiting = task("waiting_human", "问题");
    const state = (tasks: CoworkerTask[], extra: Partial<Coworker> = {}) =>
      coworkerView(person("a", { tasks, ...extra })).state;
    expect(state([failed, running, waiting])).toBe("waiting");
    expect(state([failed, running])).toBe("working");
    expect(state([failed])).toBe("attention");
    expect(state([])).toBe("idle");
    expect(state([], { status: "offline" })).toBe("offline");
    expect(state([], { busyElsewhere: true })).toBe("working");
  });

  it("排队的按先来后到；在线时第一件算手上的，离线时都还排着", () => {
    const tasks = [task("queued", "后来的"), task("queued", "先来的")];
    const online = coworkerView(person("a", { tasks }));
    expect(online.current?.content).toBe("先来的");
    expect(online.queue.map((item) => item.content)).toEqual(["后来的"]);
    const offline = coworkerView(person("a", { tasks, status: "offline" }));
    expect(offline.state).toBe("offline");
    expect(offline.queue).toHaveLength(2);
  });

  it("等人的排最前；按房间筛选", () => {
    const list = [
      person("闲"),
      person("忙", { tasks: [task("running", "x")], roomIds: ["design"] }),
      person("等", { tasks: [task("waiting_human", "y")] }),
    ];
    expect(coworkerViews(list).map((view) => view.coworker.name)).toEqual(["等", "忙", "闲"]);
    expect(coworkerViews(list, "design").map((view) => view.coworker.name)).toEqual(["忙"]);
  });
});

describe("workKind", () => {
  it("先看写了什么，看不出来再看这个人做什么，都没有用看板", () => {
    expect(workKind("三家帆布袋比價", { name: "設計" })).toBe("quotes");
    expect(workKind("核對今天的帳務信件", { name: "財務" })).toBe("ledger");
    expect(workKind("修正短網址統計", { name: "工程" })).toBe("code");
    expect(workKind("把這個弄好", { name: "設計" })).toBe("poster");
    expect(workKind("把這個弄好", { name: "小明", persona: "寫程式、修 bug" })).toBe("code");
    expect(workKind("把這個弄好", { name: "小明" })).toBe("board");
  });
});

describe("CoworkerWallPanel", () => {
  it("等我回答：卡片上有「回答」，点了跳到提问那条，不打开详情", async () => {
    const asked = task("waiting_human", "@rd ❓ 要用哪一版？\n（单选）\nA. 甲\nB. 乙", {
      questionMessageId: "question",
      questionSeq: 9,
    });
    const { onOpenMessage } = setup([person("设计", { tasks: [asked] })]);
    expect(within(card("设计")).getByText("等你回答")).toBeTruthy();
    expect(within(card("设计")).getByText("要用哪一版？")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "回答 设计" }));
    expect(onOpenMessage).toHaveBeenCalledWith("build", "question", 9);
    expect(screen.queryByRole("dialog", { name: "设计" })).toBeNull();
  });

  it("在等别人回答：访客看得到在等谁，没有「回答」", () => {
    setup([person("设计", { tasks: [task("waiting_human", "要用哪一版？")] })], {
      username: "alice",
      isOwner: false,
    });
    expect(within(card("设计")).getByText("等 rd 回答")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "回答 设计" })).toBeNull();
  });

  it("只在看不到的房间里忙：说在忙，不写房间", () => {
    setup([person("设计", { busyElsewhere: true })]);
    const text = card("设计").textContent;
    expect(text).toContain("忙碌");
    expect(text).toContain("正在处理你看不到的房间里的工作");
    expect(text).not.toContain("#");
  });

  it("按状态筛选；点卡片打开详情，点一行跳到那条消息", async () => {
    const done = {
      invocationId: "d",
      roomId: "design",
      messageId: "m-done",
      finishedAt: at(60),
      content: "@闲 上週的海報",
    };
    const { onOpenMessage } = setup([
      person("忙", { tasks: [task("running", "做邀请函"), task("queued", "做名牌")] }),
      person("闲", { recent: [done], doneCount: 4 }),
    ]);
    expect(within(card("忙")).getByText("排队 1 件")).toBeTruthy();
    expect(within(card("闲")).getByText("上一件：上週的海報")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "空闲 1" }));
    expect(screen.queryByRole("button", { name: "忙" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "闲" }));
    const detail = screen.getByRole("dialog", { name: "闲" });
    await userEvent.click(within(detail).getByRole("button", { name: /上週的海報/ }));
    expect(onOpenMessage).toHaveBeenCalledWith("design", "m-done");
  });
});
