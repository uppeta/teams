/**
 * Bridge 上报给服务端的调用说明：除了中文 detail（旧服务端、Agent 都读它），再带一份结构化文案
 * detailText，网页按用户语言渲染。键和中文模板必须与 @superhive/protocol 的 server-text.ts 一致
 * （bridge-text.test.ts 核对）；英文只在那边维护。这个包不依赖 protocol，所以这里只放中文。
 */
export const BRIDGE_TEXTS = {
  "bridge.worktreeCleaned": "任务目录已被清理，本轮无需继续执行：{path}",
  "bridge.worktreeFocusDropped":
    "上次用的任务目录 {path} 不能再用（{reason}），这次没有沿用，在默认工作目录开工；已提醒 Agent 改代码前先用 hive_worktree_create 建新任务目录",
  "bridge.worktreeCheckBeforeContinue":
    "已绑定目录 {path}，但本轮已有其它副作用（{step}）；未自动续跑，请核对原目录的操作后再继续",
  "bridge.worktreeHandoff": "已切到独立目录 {path}，开新会话继续；旧会话不迁移",
  "bridge.worktreeBusy":
    "暂时没能确认这次该在哪个任务目录里干活（{reason}），已自动重试仍未成功；这一轮还没开始执行，稍后点「重试」即可",
  "bridge.transientFailed":
    "暂时没成功：{reason}。已自动重试 {count} 次；这一轮还没开始执行，稍后点「重试」即可。",
  "bridge.unsafe": "已停下，不会自动重试：{reason}。先按原因处理，再决定是否重试。",
  "bridge.worktreeSteerQueued": "这条消息绑定了另一个工作目录 {path}，不能引导当前任务，已排队",
  "bridge.crashedMidTurn":
    "Agent 在处理途中意外退出，结果未知；未自动重跑，需先核对原执行与工具进程。",
  "bridge.beyondCatchUp": "Agent 首次加入时这条提及已超出补拉范围，未处理；可手动重试。",
  "bridge.reconnectedGone":
    "Agent 重新连接时这次处理已不在进行，结果未知；需先核对原执行与工具进程。",
  "bridge.cancelledBeforeRun": "任务在执行前被取消",
  "bridge.notSteeredQueued": "当前没有正在执行、能引导的任务，已排队",
  "bridge.steerUnsupported": "这个运行时不支持引导，已排队",
  "bridge.steering": "正在引导",
  "bridge.steerUnconfirmed": "消息已尝试注入但未获确认；禁止退回队列或自动重放。",
  "bridge.steerRemoved": "未注入的排队任务已移除",
  "bridge.steerCancelRace": "取消与注入并发，执行结果需核对",
  "bridge.steerEndRace": "消息注入与回合结束并发，结果待核实；禁止自动重放。",
  "bridge.steered": "已并入当前任务（#{seq}）",
  "bridge.steerLate": "没能引导当前任务（这一轮已经收尾），已排队",
  "bridge.stoppedWhileWaiting": "等待自动继续时被停止",
  "bridge.cancelNotPersisted": "无法持久化取消结果，需核对",
  "bridge.queuedRemoved": "尚未执行的排队任务已移除",
  "bridge.alreadyEnded":
    "这一轮在 Agent 这边早已结束，没有在跑的回合；当初的结果仍未知，请先核对再决定是否重试。",
  "bridge.stoppedNoReply": "本轮已结束，已停止的触发消息未发送回复",
  "bridge.stopDeferred":
    "已请求停止，但同一轮还在处理其它没停的消息，这一轮会继续；这条不再回复，这一轮结束后标为已停止",
  "bridge.noReply": "无需回复",
  "bridge.uncertain":
    "这一轮没做完就停了：{reason} 停下前可能已经执行过工具（改文件、跑命令等），所以没有自动重跑。点「继续」会接着原会话，先核对已做的再往下做；不需要了点「忽略」。",
  "bridge.offline": "Agent 已下线，本轮被中断；可在界面中重试",
  "bridge.failedRepeatedly": "连续失败 {attempts} 次：{reason}",
  "bridge.upstreamFailed":
    "上游模型服务出错：{reason}。{why}；点「继续」会接着原会话从中断处往下做，不需要了点「忽略」。",
  "bridge.upstreamMutated": "这一轮已经做过改动，不自动重跑",
  "bridge.upstreamExhausted": "已自动继续 {count} 次仍未成功",
  "bridge.fix.login":
    "凭证无效或没有登录，等多久都不会好，没有自动重试；先在这台电脑上重新登录这个 Agent 的 CLI 或检查 API key",
  "bridge.fix.quota":
    "用量额度用完了，到重置时间才会恢复，没有自动重试；等额度恢复或换个账号后再处理，也可以点「换个模型重试」",
  "bridge.fix.billing": "账户余额不足或欠费，没有自动重试；先充值或检查账单",
  "bridge.fix.context":
    "对话超出了模型的上下文长度，没有自动重试；接着原会话多半还会超，建议开个新话题再派，或点「换个模型重试」换上下文更长的模型",
  "bridge.fix.refused":
    "模型拒绝回答，原样重试结果一样，没有自动重试；可以换个说法重新派，或点「换个模型重试」",
  "bridge.fix.request":
    "模型服务拒绝了这次请求，原样重试结果一样，没有自动重试；多半是运行时或模型配置的问题，先检查配置",
  "bridge.sessionRetrying": "会话已失效（{reason}），已开新会话重试",
  "bridge.sessionInvalid": "会话已失效：{reason}。{why}；点「重试」会开新会话。",
  "bridge.sessionExecuted": "这一轮已经开始执行工具，不自动重跑",
  "bridge.sessionRetried": "开了新会话还是失败",
  "bridge.modelFailed":
    "模型用不了：{reason}。等多久都不会好，点「换个模型重试」选别的模型，或者在 Agent 设置里改模型。",
  "bridge.usingModel": "这次用 {model} 重试",
  "bridge.usingEffort": "这次用 {effort} 思考强度重试",
  "bridge.usingModelEffort": "这次用 {model}（思考强度 {effort}）重试",
  "bridge.effortUnsupported":
    "当前模型不支持 {effort} 思考强度（可选：{options}），这一轮按 CLI 配置的强度跑",
  "bridge.compacted": "上下文已自动压缩（{before} → {after} token）",
  "bridge.sessionRenewed": "房间主对话已约 {tokens} token，换了一段新对话，附上了交接摘要",
  "bridge.crashResumed":
    "Agent 中途意外退出，这一轮还没做过任何改动，已自动重新执行（第 {count}/{limit} 次）",
  "bridge.crashResumedDone": "中途意外退出后已自动恢复 {count} 次",
  "bridge.crashResumedNoReply": "无需回复（中途意外退出后已自动恢复 {count} 次）",
  "bridge.crashedAfterResume":
    "Agent 在处理途中再次意外退出（已自动恢复过 {count} 次），结果未知；不再自动重跑，需先核对原执行与工具进程。",
  "bridge.crashedIrreversible":
    "Agent 在处理途中意外退出，中断时正在执行：{step}；它做没做完不确定，确认后点「继续」，Agent 会先核对再往下做。",
  "bridge.crashedRuntimeAlive":
    "Agent 在处理途中意外退出，原运行时进程还没退出、可能仍在执行；未自动重跑，需先核对原执行与工具进程。",
  "bridge.crashResumeStopped": "Agent 中途意外退出后、自动恢复前已被停止，未重新执行",
  "bridge.progress.starting": "正在启动 Runtime",
  "bridge.progress.toolRunning": "Runtime 正在执行工具",
  "bridge.progress.toolCompleted": "Runtime 工具已返回（不代表任务完成）",
  "bridge.progress.working": "收到 Runtime 执行事件",
  "bridge.progress.model": "收到模型响应事件",
  "bridge.progress.providerError": "API 异常，等待恢复证据",
  "bridge.progress.recovered": "收到模型恢复证据",
  "bridge.progress.heartbeat": "仅 Bridge 心跳；{elapsed}未收到 Runtime 新进度{warning}{last}",
  "bridge.progress.stale": "，状态待核实",
  "bridge.progress.last": "；上次：{text}",
} as const;

/** 繁体中文版：与 @superhive/protocol server-text.ts 的 zhTw 逐条一致（bridge-text.test.ts 核对） */
export const BRIDGE_TEXTS_ZH_TW: Record<keyof typeof BRIDGE_TEXTS, string> = {
  "bridge.worktreeCleaned": "任務資料夾已被清理，本輪無需繼續執行：{path}",
  "bridge.worktreeFocusDropped":
    "上次用的任務資料夾 {path} 不能再用（{reason}），這次沒有沿用，在預設工作資料夾開工；已提醒 Agent 改程式碼前先用 hive_worktree_create 建新任務資料夾",
  "bridge.worktreeCheckBeforeContinue":
    "已繫結資料夾 {path}，但本輪已有其他副作用（{step}）；未自動續跑，請核對原資料夾的操作後再繼續",
  "bridge.worktreeHandoff": "已切到獨立資料夾 {path}，開新會話繼續；舊會話不遷移",
  "bridge.worktreeBusy":
    "暫時沒能確認這次該在哪個任務資料夾裡幹活（{reason}），已自動重試仍未成功；這一輪還沒開始執行，稍後點「重試」即可",
  "bridge.transientFailed":
    "暫時沒成功：{reason}。已自動重試 {count} 次；這一輪還沒開始執行，稍後點「重試」即可。",
  "bridge.unsafe": "已停下，不會自動重試：{reason}。先按原因處理，再決定是否重試。",
  "bridge.worktreeSteerQueued": "這條訊息綁定了另一個工作資料夾 {path}，不能引導目前任務，已排隊",
  "bridge.crashedMidTurn":
    "Agent 在處理途中意外退出，結果未知；未自動重跑，需先核對原執行與工具行程。",
  "bridge.beyondCatchUp": "Agent 首次加入時這條提及已超出補拉範圍，未處理；可手動重試。",
  "bridge.reconnectedGone":
    "Agent 重新連線時這次處理已不在進行，結果未知；需先核對原執行與工具行程。",
  "bridge.cancelledBeforeRun": "任務在執行前被取消",
  "bridge.notSteeredQueued": "目前沒有正在執行、能引導的任務，已排隊",
  "bridge.steerUnsupported": "這個執行時不支援引導，已排隊",
  "bridge.steering": "正在引導",
  "bridge.steerUnconfirmed": "訊息已嘗試注入但未獲確認；禁止退回佇列或自動重放。",
  "bridge.steerRemoved": "未注入的排隊任務已移除",
  "bridge.steerCancelRace": "取消與注入同時發生，執行結果需核對",
  "bridge.steerEndRace": "訊息注入與回合結束同時發生，結果待核實；禁止自動重放。",
  "bridge.steered": "已併入目前任務（#{seq}）",
  "bridge.steerLate": "沒能引導目前任務（這一輪已經收尾），已排隊",
  "bridge.stoppedWhileWaiting": "等待自動繼續時被停止",
  "bridge.cancelNotPersisted": "無法持久化取消結果，需核對",
  "bridge.queuedRemoved": "尚未執行的排隊任務已移除",
  "bridge.alreadyEnded":
    "這一輪在 Agent 這邊早已結束，沒有在跑的回合；當初的結果仍未知，請先核對再決定是否重試。",
  "bridge.stoppedNoReply": "本輪已結束，已停止的觸發訊息未傳送回覆",
  "bridge.stopDeferred":
    "已請求停止，但同一輪還在處理其他沒停的訊息，這一輪會繼續；這條不再回復，這一輪結束後標為已停止",
  "bridge.noReply": "無需回覆",
  "bridge.uncertain":
    "這一輪沒做完就停了：{reason} 停下前可能已經執行過工具（改檔案、跑命令等），所以沒有自動重跑。點「繼續」會接著原會話，先核對已做的再往下做；不需要了點「忽略」。",
  "bridge.offline": "Agent 已下線，本輪被中斷；可在介面中重試",
  "bridge.failedRepeatedly": "連續失敗 {attempts} 次：{reason}",
  "bridge.upstreamFailed":
    "上游模型服務出錯：{reason}。{why}；點「繼續」會接著原會話從中斷處往下做，不需要了點「忽略」。",
  "bridge.upstreamMutated": "這一輪已經做過改動，不自動重跑",
  "bridge.upstreamExhausted": "已自動繼續 {count} 次仍未成功",
  "bridge.fix.login":
    "憑證無效或沒有登入，等多久都不會好，沒有自動重試；先在這台電腦上重新登入這個 Agent 的 CLI 或檢查 API key",
  "bridge.fix.quota":
    "用量額度用完了，到重置時間才會恢復，沒有自動重試；等額度恢復或換個帳號後再處理，也可以點「換個模型重試」",
  "bridge.fix.billing": "帳戶餘額不足或欠費，沒有自動重試；先充值或檢查帳單",
  "bridge.fix.context":
    "對話超出了模型的上下文長度，沒有自動重試；接著原會話多半還會超，建議開個新話題再派，或點「換個模型重試」換上下文更長的模型",
  "bridge.fix.refused":
    "模型拒絕回答，原樣重試結果一樣，沒有自動重試；可以換個說法重新派，或點「換個模型重試」",
  "bridge.fix.request":
    "模型服務拒絕了這次請求，原樣重試結果一樣，沒有自動重試；多半是執行時或模型設定的問題，先檢查設定",
  "bridge.sessionRetrying": "會話已失效（{reason}），已開新會話重試",
  "bridge.sessionInvalid": "會話已失效：{reason}。{why}；點「重試」會開新會話。",
  "bridge.sessionExecuted": "這一輪已經開始執行工具，不自動重跑",
  "bridge.sessionRetried": "開了新會話還是失敗",
  "bridge.modelFailed":
    "模型用不了：{reason}。等多久都不會好，點「換個模型重試」選別的模型，或者在 Agent 設定裡改模型。",
  "bridge.usingModel": "這次用 {model} 重試",
  "bridge.usingEffort": "這次用 {effort} 思考強度重試",
  "bridge.usingModelEffort": "這次用 {model}（思考強度 {effort}）重試",
  "bridge.effortUnsupported":
    "目前模型不支援 {effort} 思考強度（可選：{options}），這一輪按 CLI 設定的強度跑",
  "bridge.compacted": "上下文已自動壓縮（{before} → {after} token）",
  "bridge.sessionRenewed": "房間主對話已約 {tokens} token，換了一段新對話，附上了交接摘要",
  "bridge.crashResumed":
    "Agent 中途意外退出，這一輪還沒做過任何改動，已自動重新執行（第 {count}/{limit} 次）",
  "bridge.crashResumedDone": "中途意外退出後已自動恢復 {count} 次",
  "bridge.crashResumedNoReply": "無需回覆（中途意外退出後已自動恢復 {count} 次）",
  "bridge.crashedAfterResume":
    "Agent 在處理途中再次意外退出（已自動恢復過 {count} 次），結果未知；不再自動重跑，需先核對原執行與工具行程。",
  "bridge.crashedIrreversible":
    "Agent 在處理途中意外退出，中斷時正在執行：{step}；它做沒做完不確定，確認後點「繼續」，Agent 會先核對再往下做。",
  "bridge.crashedRuntimeAlive":
    "Agent 在處理途中意外退出，原執行時行程還沒退出、可能仍在執行；未自動重跑，需先核對原執行與工具行程。",
  "bridge.crashResumeStopped": "Agent 中途意外退出後、自動恢復前已被停止，未重新執行",
  "bridge.progress.starting": "正在啟動 Runtime",
  "bridge.progress.toolRunning": "Runtime 正在執行工具",
  "bridge.progress.toolCompleted": "Runtime 工具已返回（不代表任務完成）",
  "bridge.progress.working": "收到 Runtime 執行事件",
  "bridge.progress.model": "收到模型回應事件",
  "bridge.progress.providerError": "API 異常，等待恢復證據",
  "bridge.progress.recovered": "收到模型恢復證據",
  "bridge.progress.heartbeat": "僅 Bridge 心跳；{elapsed}未收到 Runtime 新進度{warning}{last}",
  "bridge.progress.stale": "，狀態待核實",
  "bridge.progress.last": "；上次：{text}",
};

export type BridgeTextKey = keyof typeof BRIDGE_TEXTS;
export type BridgeText = {
  key: BridgeTextKey;
  params?: Record<string, string | number | BridgeText>;
};

/** 房间语言：zh-TW 渲染繁体，其余（含没给）渲染简体 */
export type BridgeTextLang = "zh-TW" | "zh-CN";

function render(text: BridgeText, lang: BridgeTextLang = "zh-CN"): string {
  const template = lang === "zh-TW" ? BRIDGE_TEXTS_ZH_TW[text.key] : BRIDGE_TEXTS[text.key];
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = text.params?.[name];
    if (value === undefined) return "";
    return typeof value === "object" ? render(value, lang) : String(value);
  });
}

export function bridgeText(
  key: BridgeTextKey,
  params?: Record<string, string | number | BridgeText>,
): BridgeText {
  return params ? { key, params } : { key };
}

/** 中文正文（日志、进度一行） */
export function bridgeTextZh(text: BridgeText, lang: BridgeTextLang = "zh-CN"): string {
  return render(text, lang);
}

/** 上报用：detail 是中文（截到 limit），detailText 是结构化文案 */
export function said(
  text: BridgeText,
  limit = 500,
  lang: BridgeTextLang = "zh-CN",
): { detail: string; detailText: BridgeText } {
  return { detail: render(text, lang).slice(0, limit), detailText: text };
}
