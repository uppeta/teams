import { describe, expect, it } from "vitest";
// 这个包不依赖 protocol；测试直接读源码核对两边的键和中文模板一致
import { serverTexts } from "../../protocol/src/server-text.js";
import { BRIDGE_TEXTS, BRIDGE_TEXTS_ZH_TW, bridgeText, bridgeTextZh, said } from "./bridge-text.js";

describe("bridge texts", () => {
  it("match the server text catalog, key for key", () => {
    const catalog = serverTexts as Record<string, { zh: string; en: string }>;
    for (const [key, zh] of Object.entries(BRIDGE_TEXTS)) {
      expect(catalog[key]?.zh, key).toBe(zh);
    }
  });

  it("keeps the Traditional table identical to the server zhTw, key for key", () => {
    const catalog = serverTexts as Record<string, { zh: string; zhTw?: string }>;
    expect(Object.keys(BRIDGE_TEXTS_ZH_TW).sort()).toEqual(Object.keys(BRIDGE_TEXTS).sort());
    for (const [key, zhTw] of Object.entries(BRIDGE_TEXTS_ZH_TW)) {
      expect(catalog[key]?.zhTw, key).toBe(zhTw);
    }
  });

  it("renders the detail in the room language, nested texts included", () => {
    const why = bridgeText("bridge.upstreamExhausted", { count: 2 });
    const text = bridgeText("bridge.upstreamFailed", { reason: "API Error: 429", why });
    expect(said(text, 500, "zh-TW").detail).toBe(
      "上游模型服務出錯：API Error: 429。已自動繼續 2 次仍未成功；點「繼續」會接著原會話從中斷處往下做，不需要了點「忽略」。",
    );
    expect(said(text, 500, "zh-TW").detailText).toEqual(text);
    expect(said(text).detail).toBe(said(text, 500, "zh-CN").detail);
  });

  it("reports the Chinese detail together with the structured text", () => {
    const why = bridgeText("bridge.upstreamExhausted", { count: 2 });
    expect(said(bridgeText("bridge.upstreamFailed", { reason: "API Error: 429", why }))).toEqual({
      detail:
        "上游模型服务出错：API Error: 429。已自动继续 2 次仍未成功；点「继续」会接着原会话从中断处往下做，不需要了点「忽略」。",
      detailText: { key: "bridge.upstreamFailed", params: { reason: "API Error: 429", why } },
    });
  });

  it("tells people why an uncertain turn stopped, that tools may have run, and what they can do", () => {
    const reason = "Claude Code 中途退出，没有给出原因。";
    expect(said(bridgeText("bridge.uncertain", { reason })).detail).toBe(
      "这一轮没做完就停了：Claude Code 中途退出，没有给出原因。 停下前可能已经执行过工具（改文件、跑命令等），所以没有自动重跑。点「继续」会接着原会话，先核对已做的再往下做；不需要了点「忽略」。",
    );
  });

  it("renders the runtime progress lines in the room language", () => {
    const keys = [
      "bridge.progress.starting",
      "bridge.progress.toolRunning",
      "bridge.progress.toolCompleted",
      "bridge.progress.working",
      "bridge.progress.model",
      "bridge.progress.providerError",
      "bridge.progress.recovered",
    ] as const;
    expect(keys.map((key) => said(bridgeText(key)).detail)).toEqual([
      "正在启动 Runtime",
      "Runtime 正在执行工具",
      "Runtime 工具已返回（不代表任务完成）",
      "收到 Runtime 执行事件",
      "收到模型响应事件",
      "API 异常，等待恢复证据",
      "收到模型恢复证据",
    ]);
    expect(keys.map((key) => said(bridgeText(key), 500, "zh-TW").detail)).toEqual([
      "正在啟動 Runtime",
      "Runtime 正在執行工具",
      "Runtime 工具已返回（不代表任務完成）",
      "收到 Runtime 執行事件",
      "收到模型回應事件",
      "API 異常，等待恢復證據",
      "收到模型恢復證據",
    ]);
  });
});

describe("心跳进度（uppeta/tickets#69）", () => {
  it("繁体房间的心跳一行整句是繁体", () => {
    const text = bridgeText("bridge.progress.heartbeat", {
      elapsed: "2分0秒",
      warning: bridgeText("bridge.progress.stale"),
      last: bridgeText("bridge.progress.last", { text: "執行命令" }),
    });
    expect(bridgeTextZh(text, "zh-TW")).toBe(
      "僅 Bridge 心跳；2分0秒未收到 Runtime 新進度，狀態待核實；上次：執行命令",
    );
    expect(bridgeTextZh(text)).toBe(
      "仅 Bridge 心跳；2分0秒未收到 Runtime 新进度，状态待核实；上次：執行命令",
    );
  });
});
