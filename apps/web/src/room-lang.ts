import type { RoomLang, RoomSummary } from "@superhive/protocol";

/** 没设过语言的房间（以及旧 Server 发来的房间）按繁体中文，与 Server 的 DEFAULT_ROOM_LANG 一致 */
export function roomLangOf(room: Pick<RoomSummary, "lang">): RoomLang {
  return room.lang ?? "zh-TW";
}

/** 保存房间设置时要发的房间语言改动；没改就是空对象 */
export function langPatchOf(
  room: Pick<RoomSummary, "lang">,
  choice: RoomLang,
): { lang?: RoomLang } {
  return choice === roomLangOf(room) ? {} : { lang: choice };
}
