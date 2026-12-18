import { describe, expect, it } from "vitest";
// 这个包不依赖 protocol；测试直接读源码核对两边的键和中文模板一致
import { serverTexts } from "../../protocol/src/server-text.js";
import { BRIDGE_TEXTS, BRIDGE_TEXTS_ZH_TW, bridgeText, said } from "./bridge-text.js";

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
});
