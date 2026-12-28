import { useEffect, useRef, useState } from "react";
import type { Coworker, CoworkerDone, CoworkerTask, RoomSummary } from "@superhive/protocol";
import { RoomPicker, roomPickerOptions } from "./activity-search";
import { taskElapsed, taskFrom, taskTitle } from "./activity-tasks";
import { AppDialog } from "./app-dialog";
import { answerAwaits, attentionKind, attentionLabels, awaitingAnswerLabel } from "./attention";
import { Icon } from "./app-icons";
import { AvatarGlyph, avatarHueStyle } from "./avatar";
import { Button } from "./button";
import { WorkArt, artGround, type ArtStage } from "./coworker-art";
import {
  coworkerStates,
  coworkerViews,
  questionTitle,
  taskSince,
  workKind,
  type CoworkerState,
  type CoworkerView,
  type WorkKind,
} from "./coworkers";
import { localized, t } from "./i18n";
import { Pressable } from "./pressable";
import { SheetPanel } from "./sheet-panel";
import { formatRelativeTime } from "./whiteboard";
import "./styles/coworkers.css";

/**
 * 「同事」大面板：每个 Agent 一张一样大的卡片，看得到谁在忙什么、谁在等人。
 * 身份（头像、名字、负责什么）和工作（图、状态、标题）是两个独立的组件：身份不随工作变，
 * 工作只看任务本身，不关心是谁在做。数据见 use-coworkers.ts，状态判断见 coworkers.ts。
 */

const stateLabels = localized((): Record<CoworkerState, string> => ({
  waiting: t("等人回答"),
  attention: t("卡住"),
  working: t("忙碌"),
  idle: t("空闲"),
  offline: t("离线"),
}));

type Me = { username: string; isOwner: boolean };
type OpenMessage = (roomId: string, messageId: string, messageSeq?: number) => void;

function titleOf(content: string | undefined): string {
  return (content && taskTitle(content).title) || t("没有留下说明的工作");
}

function taskTitleOf({ invocation, content }: CoworkerTask): string {
  const question =
    content && invocation.status === "waiting_human" && invocation.questionMessageId
      ? questionTitle(content)
      : "";
  return question || titleOf(content);
}

function Identity({ coworker, onOpen }: { coworker: Coworker; onOpen?: () => void }) {
  return (
    <div className="coworker-identity">
      <span className="avatar agent coworker-avatar" style={avatarHueStyle(coworker.name)}>
        <AvatarGlyph
          type="agent"
          name={coworker.name}
          provider={coworker.provider}
          avatar={coworker.avatar}
          avatarUrl={coworker.avatarUrl}
          currentModel={coworker.currentModel}
        />
      </span>
      <div>
        <h3>
          {onOpen ? (
            <Pressable className="coworker-open" aria-haspopup="dialog" onClick={onOpen}>
              {coworker.name}
            </Pressable>
          ) : (
            coworker.name
          )}
        </h3>
        {coworker.persona && <p>{coworker.persona}</p>}
      </div>
    </div>
  );
}

function Thumb({ kind, stage }: { kind: WorkKind; stage: ArtStage }) {
  return (
    <span
      className={`coworker-thumb ${stage}`}
      style={stage === "queued" ? undefined : { background: artGround(kind) }}
    >
      <WorkArt kind={kind} stage={stage} />
    </span>
  );
}

function RecentThumbs({ coworker }: { coworker: Coworker }) {
  return coworker.recent.map((item) => (
    <Thumb key={item.invocationId} kind={workKind(titleOf(item.content), coworker)} stage="done" />
  ));
}

/** 工作这一半要显示的字；卡片和详情用同一份 */
function describeWork(view: CoworkerView, me: Me, roomName: (id: string) => string, now: number) {
  const { coworker, state, current } = view;
  const last = coworker.recent[0];
  if (current) {
    const { invocation } = current;
    const kind = attentionKind(invocation);
    const progress = state === "working" ? invocation.progress?.trim() : undefined;
    return {
      label:
        state === "waiting"
          ? awaitingAnswerLabel(answerAwaits(invocation, me))
          : state === "attention" && kind
            ? attentionLabels[kind]
            : stateLabels[state],
      time: taskElapsed(now - Date.parse(taskSince(invocation))),
      title: taskTitleOf(current),
      meta: [progress, `# ${roomName(invocation.roomId)}`, taskFrom(invocation)]
        .filter(Boolean)
        .join(" · "),
    };
  }
  const lastDone = last ? t("上一件：{0}", { 0: titleOf(last.content) }) : "";
  return {
    label: stateLabels[state],
    time: state === "idle" && last ? formatRelativeTime(last.finishedAt, now) : "",
    title:
      state === "working"
        ? coworker.busyElsewhere
          ? t("正在处理你看不到的房间里的工作")
          : t("正在处理工作")
        : state === "offline"
          ? t("现在不在线，上线后会接着处理")
          : t("可以接新工作"),
    meta: state === "working" ? "" : lastDone,
  };
}

function Picture({ view }: { view: CoworkerView }) {
  const { coworker, state, current } = view;
  if (state === "idle" || state === "offline")
    return (
      <div className="coworker-picture resting">
        <RecentThumbs coworker={coworker} />
      </div>
    );
  const kind = current ? workKind(taskTitleOf(current), coworker) : "hidden";
  return (
    <div className="coworker-picture" style={{ background: artGround(kind) }}>
      <WorkArt kind={kind} stage="working" />
    </div>
  );
}

function openTask(onOpenMessage: OpenMessage, { invocation }: CoworkerTask) {
  if (invocation.status === "waiting_human" && invocation.questionMessageId)
    onOpenMessage(invocation.roomId, invocation.questionMessageId, invocation.questionSeq);
  else onOpenMessage(invocation.roomId, invocation.messageId);
}

function canAnswer({ state, current }: CoworkerView, me: Me): boolean {
  return state === "waiting" && Boolean(current && answerAwaits(current.invocation, me).me);
}

function StateLine({ state, label, time }: { state: CoworkerState; label: string; time: string }) {
  return (
    <div className="coworker-state">
      <span className={state}>{label}</span>
      {time && <span>{time}</span>}
    </div>
  );
}

function CoworkerCard({
  view,
  me,
  now,
  roomName,
  onSelect,
  onOpenMessage,
}: {
  view: CoworkerView;
  me: Me;
  now: number;
  roomName: (id: string) => string;
  onSelect: () => void;
  onOpenMessage: OpenMessage;
}) {
  const { coworker, state, current, queue } = view;
  const work = describeWork(view, me, roomName, now);
  const counts = [
    queue.length ? t("排队 {0} 件", { 0: queue.length }) : "",
    coworker.doneCount ? t("7 天完成 {0} 件", { 0: coworker.doneCount }) : "",
  ].filter(Boolean);
  return (
    <li className={`coworker-card ${state}`} data-coworker={coworker.name}>
      <Identity coworker={coworker} onOpen={onSelect} />
      <div className="coworker-work">
        <StateLine state={state} label={work.label} time={work.time} />
        <Picture view={view} />
        <p className="coworker-title">{work.title}</p>
        <p className="coworker-meta">{work.meta}</p>
        <div className="coworker-foot">
          {current && canAnswer(view, me) ? (
            <Button
              variant="primary"
              className="coworker-answer"
              onClick={() => openTask(onOpenMessage, current)}
            >
              {t("回答 {0}", { 0: coworker.name })}
            </Button>
          ) : (
            <>
              <span>{counts.join(" · ")}</span>
              {state !== "idle" && state !== "offline" && (
                <span className="coworker-thumbs">
                  <RecentThumbs coworker={coworker} />
                </span>
              )}
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function WorkRow({
  coworker,
  title,
  stage,
  note,
  onOpen,
}: {
  coworker: Coworker;
  title: string;
  stage: ArtStage;
  note: string;
  onOpen: () => void;
}) {
  return (
    <li>
      <Pressable className="coworker-row" onClick={onOpen}>
        <Thumb kind={workKind(title, coworker)} stage={stage} />
        <span>{title}</span>
        <small>{note}</small>
      </Pressable>
    </li>
  );
}

function CoworkerDetail({
  view,
  me,
  now,
  roomName,
  onOpenMessage,
  onOpenRoom,
  onClose,
}: {
  view: CoworkerView;
  me: Me;
  now: number;
  roomName: (id: string) => string;
  onOpenMessage: OpenMessage;
  onOpenRoom: (roomId: string) => void;
  onClose: () => void;
}) {
  const { coworker, state, current, queue } = view;
  const work = describeWork(view, me, roomName, now);
  const room = coworker.roomIds[0];
  // 手上那件之外还要人处理的：在忙时不显示在卡片上，这里要看得到
  const pending = coworker.tasks.filter(
    (task) => task !== current && attentionKind(task.invocation) !== undefined,
  );
  const doneRow = (item: CoworkerDone) => (
    <WorkRow
      key={item.invocationId}
      coworker={coworker}
      title={titleOf(item.content)}
      stage="done"
      note={formatRelativeTime(item.finishedAt, now)}
      onOpen={() => onOpenMessage(item.roomId, item.messageId)}
    />
  );
  return (
    <AppDialog
      size="md"
      title={coworker.name}
      className="coworker-detail"
      onClose={onClose}
      footer={
        <>
          {room && (
            <Button onClick={() => onOpenRoom(room)}>
              {t("到 # {0} 交办工作", { 0: roomName(room) })}
            </Button>
          )}
          {current && (
            <Button variant="primary" onClick={() => openTask(onOpenMessage, current)}>
              {canAnswer(view, me) ? t("回答 {0}", { 0: coworker.name }) : t("看这件工作")}
            </Button>
          )}
        </>
      }
    >
      <Identity coworker={coworker} />
      <div className="coworker-work">
        <StateLine state={state} label={work.label} time={work.time} />
        {state !== "idle" && state !== "offline" && <Picture view={view} />}
        <p className="coworker-title">{work.title}</p>
        {work.meta && <p className="coworker-meta">{work.meta}</p>}
      </div>
      {pending.length > 0 && (
        <section>
          <h4>{t("还要人处理")}</h4>
          <ul>
            {pending.map((task) => (
              <WorkRow
                key={task.invocation.id}
                coworker={coworker}
                title={taskTitleOf(task)}
                stage="working"
                note={attentionLabels[attentionKind(task.invocation)!]}
                onOpen={() => openTask(onOpenMessage, task)}
              />
            ))}
          </ul>
        </section>
      )}
      {queue.length > 0 && (
        <section>
          <h4>{t("排队中")}</h4>
          <ul>
            {queue.map((task) => (
              <WorkRow
                key={task.invocation.id}
                coworker={coworker}
                title={taskTitleOf(task)}
                stage="queued"
                note={t("还没开始")}
                onOpen={() => openTask(onOpenMessage, task)}
              />
            ))}
          </ul>
        </section>
      )}
      {coworker.recent.length > 0 && (
        <section>
          <h4>{t("最近完成")}</h4>
          <ul>{coworker.recent.map(doneRow)}</ul>
        </section>
      )}
    </AppDialog>
  );
}

export function CoworkerWallPanel({
  coworkers,
  status,
  rooms,
  currentRoomId,
  me,
  onOpenMessage,
  onOpenRoom,
  onRetry,
  onClose,
}: {
  coworkers: readonly Coworker[];
  status: "loading" | "ready" | "error";
  rooms: readonly RoomSummary[];
  currentRoomId?: string | undefined;
  me: Me;
  onOpenMessage: OpenMessage;
  onOpenRoom: (roomId: string) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const [roomId, setRoomId] = useState("");
  const [filter, setFilter] = useState<CoworkerState>();
  const [selected, setSelected] = useState<string>();
  const [now, setNow] = useState(() => Date.now());
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  // 刚拉到的数据可能比上一次走表新
  useEffect(() => setNow(Date.now()), [coworkers]);

  const names = new Map(rooms.map((room) => [room.id, room.name]));
  const roomName = (id: string) => names.get(id) ?? id;
  const views = coworkerViews(coworkers, roomId);
  const shown = filter ? views.filter((view) => view.state === filter) : views;
  const detail = views.find((view) => view.coworker.name === selected);
  const picker = roomPickerOptions(rooms, currentRoomId, roomId);

  return (
    <>
      <SheetPanel
        storageKey="hive-coworkers"
        className="coworker-sheet"
        icon={<Icon name="users" size={16} />}
        title={t("同事")}
        closeLabel={t("关闭同事")}
        panelRef={panelRef}
        onClose={onClose}
        headerExtra={
          !picker.hidden && (
            <RoomPicker options={picker.options} roomId={roomId} onRoomChange={setRoomId} />
          )
        }
      >
        <div className="coworker-scroll">
          {coworkers.length === 0 ? (
            status === "error" ? (
              <div className="coworker-empty" role="alert">
                <p>{t("没能读到同事的状态。")}</p>
                <Button size="sm" onClick={onRetry}>
                  {t("重试")}
                </Button>
              </div>
            ) : (
              <p className="coworker-empty" role="status">
                {status === "loading" ? t("正在读取同事的状态…") : t("你的房间里还没有 Agent。")}
              </p>
            )
          ) : (
            <>
              <div className="coworker-filters" role="group" aria-label={t("按状态筛选")}>
                {[undefined, ...coworkerStates].map((state) => (
                  <Pressable
                    key={state ?? "all"}
                    className="coworker-filter"
                    aria-pressed={filter === state}
                    onClick={() => setFilter(state)}
                  >
                    {state ? stateLabels[state] : t("全部")}{" "}
                    {state ? views.filter((view) => view.state === state).length : views.length}
                  </Pressable>
                ))}
              </div>
              {shown.length === 0 ? (
                <p className="coworker-empty">{t("这个条件下没有同事。")}</p>
              ) : (
                <ul className="coworker-wall">
                  {shown.map((view) => (
                    <CoworkerCard
                      key={view.coworker.name}
                      view={view}
                      me={me}
                      now={now}
                      roomName={roomName}
                      onSelect={() => setSelected(view.coworker.name)}
                      onOpenMessage={onOpenMessage}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </SheetPanel>
      {detail && (
        <CoworkerDetail
          view={detail}
          me={me}
          now={now}
          roomName={roomName}
          onOpenMessage={onOpenMessage}
          onOpenRoom={onOpenRoom}
          onClose={() => setSelected(undefined)}
        />
      )}
    </>
  );
}
