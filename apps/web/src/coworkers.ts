import type { Coworker, CoworkerTask, Invocation } from "@superhive/protocol";
import { needsAttention } from "./activity";
import { taskSection } from "./activity-tasks";

/** 「同事」卡片墙的判断：一个人现在算什么状态、手上是哪件、后面排着哪几件（界面见 coworker-wall.tsx） */
export type CoworkerState = "waiting" | "working" | "attention" | "idle" | "offline";

export const coworkerStates: readonly CoworkerState[] = [
  "waiting",
  "attention",
  "working",
  "idle",
  "offline",
];

export type CoworkerView = {
  coworker: Coworker;
  state: CoworkerState;
  /** 正在做、在等人、卡住的那一件；空闲、离线、只在看不到的房间里忙时没有 */
  current?: CoworkerTask;
  queue: CoworkerTask[];
};

/**
 * 等人回答最先；手上在跑就是在忙，之前失败没处理的不盖过它；都没有才算卡住。
 * 在线、只有排队的马上会开始，也算在忙；离线的排队等上线，照旧是离线。
 */
export function coworkerView(coworker: Coworker): CoworkerView {
  const { tasks, status } = coworker;
  const inSection = (section: ReturnType<typeof taskSection>) =>
    tasks.filter((task) => taskSection(task.invocation) === section);
  // 服务端给的是新的在前；排队按先来后到
  const queued = inSection("queued").reverse();
  const view = (state: CoworkerState, current?: CoworkerTask): CoworkerView => ({
    coworker,
    state,
    ...(current ? { current } : {}),
    queue: queued.filter((task) => task !== current),
  });
  const waiting = inSection("waiting")[0];
  if (waiting) return view("waiting", waiting);
  const running = inSection("running")[0];
  if (running) return view("working", running);
  const stuck = tasks.find((task) => needsAttention(task.invocation));
  if (stuck && !coworker.busyElsewhere) return view("attention", stuck);
  if (coworker.busyElsewhere || status === "busy") return view("working");
  if (status === "offline") return view("offline");
  return queued[0] ? view("working", queued[0]) : view("idle");
}

/** 等人的、卡住的排最前，同一种状态按名字 */
export function coworkerViews(coworkers: readonly Coworker[], roomId = ""): CoworkerView[] {
  return coworkers
    .filter((coworker) => !roomId || coworker.roomIds.includes(roomId))
    .map(coworkerView)
    .sort(
      (a, b) =>
        coworkerStates.indexOf(a.state) - coworkerStates.indexOf(b.state) ||
        a.coworker.name.localeCompare(b.coworker.name),
    );
}

/** 卡片上那个时间从什么时候算：做的从开始，等人、卡住从最近一次变化 */
export function taskSince(invocation: Invocation): string {
  return taskSection(invocation) === "running"
    ? (invocation.startedAt ?? invocation.createdAt)
    : taskSection(invocation) === "queued"
      ? invocation.createdAt
      : invocation.updatedAt;
}

/** 等人回答时显示的问题：提问消息的第一行，去掉开头的 @ 和 ❓、🔐；选项和操作说明在后面几行，不带 */
export function questionTitle(content: string): string {
  const line = content
    .split("\n")
    .map((part) => part.replace(/^(?:\s*(?:@[^\s@]+|❓|🔐))+\s*/u, "").trim())
    .find(Boolean);
  return (line ?? "").replace(/\*\*|__|`/g, "").slice(0, 160);
}

export type WorkKind =
  | "quotes"
  | "email"
  | "mail"
  | "locks"
  | "ledger"
  | "model"
  | "film"
  | "calendar"
  | "shots"
  | "chart"
  | "brand"
  | "poster"
  | "draft"
  | "sources"
  | "dispatch"
  | "code"
  | "board";

/** 从上往下第一个对上的算；简繁英都认。帐號、AI 模型这类容易误认的字不收 */
const KIND_WORDS: readonly (readonly [WorkKind, RegExp])[] = [
  // 说明是在改程式的字最先认：「修正统计」是写代码，不是做报表
  ["code", /修复|修復|修正|部署|\bbugs?\b/i],
  ["quotes", /比价|比價|报价|報價|估价|估價|采购|採購|打样|打樣|\bquotes?\b/i],
  ["ledger", /请款|請款|发票|發票|记账|記帳|对账|對帳|账务|帳務|财务|財務|付款|\binvoices?\b/i],
  ["email", /\bedm\b|电子报|電子報|邀请信|邀請信|newsletter/i],
  ["mail", /收件|信箱|信件|邮件|郵件|回信|\b(?:e-?mail|inbox)\b/i],
  ["locks", /资安|資安|漏洞|密钥|金鑰|权限|權限|\bsecurity\b/i],
  ["model", /3d|建模|算图|算圖|渲染|展位|攤位|摊位/i],
  ["film", /影片|视频|視頻|剪辑|剪輯|影像|动画|動畫|\bvideo\b/i],
  ["calendar", /贴文|貼文|社群|社交|小红书|小紅書|instagram|linkedin/i],
  ["shots", /测试|測試|验收|驗收|截图|截圖|\b(?:qa|tests?)\b/i],
  ["chart", /成效|报表|報表|数据|數據|广告|廣告|统计|統計|\b(?:ads?|analytics)\b/i],
  ["poster", /设计|設計|海报|海報|主视觉|主視覺|套印|figma|\bkv\b/i],
  ["brand", /品牌|识别|識別|\blogo\b/i],
  ["draft", /文案|新闻稿|新聞稿|提案|标题|標題|撰写|撰寫|草稿|业务|業務|\bcopy\b/i],
  ["sources", /研究|调研|調研|资料|資料|比较|比較|\bresearch\b/i],
  ["dispatch", /派工|分派|拆解|总管|總管|调度|調度/],
  [
    "code",
    /代码|代碼|程式|工程|修复|修復|修正|部署|维运|維運|主机|主機|开发|開發|\b(?:bugs?|api|pr|deploy|fix|code)\b/i,
  ],
];

/** 画哪种图：先看这件事写了什么，看不出来再看这个人是做什么的 */
export function workKind(title: string, coworker: Pick<Coworker, "name" | "persona">): WorkKind {
  for (const text of [title, coworker.name, coworker.persona ?? ""])
    for (const [kind, words] of KIND_WORDS) if (words.test(text)) return kind;
  return "board";
}
