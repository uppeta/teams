import { describe, expect, it } from "vitest";
import { parseAvatarUrl } from "./avatar-url.js";
import { relaunchArgs } from "./remote-join-tracker.js";

describe("parseAvatarUrl", () => {
  it("没给就是没设", () => {
    expect(parseAvatarUrl(undefined)).toBeUndefined();
    expect(parseAvatarUrl("  ")).toBeUndefined();
  });

  it("收 https 网址并去掉首尾空白", () => {
    expect(parseAvatarUrl(" https://f.uppmkt.com/cat.png ")).toBe("https://f.uppmkt.com/cat.png");
  });

  it.each([
    "http://f.uppmkt.com/cat.png",
    "data:image/png;base64,AAAA",
    "javascript:alert(1)",
    "https://user:pass@f.uppmkt.com/cat.png",
    "https://f.uppmkt.com/a b.png",
    "f.uppmkt.com/cat.png",
    `https://f.uppmkt.com/${"a".repeat(500)}.png`,
  ])("拒绝 %s", (value) => {
    expect(() => parseAvatarUrl(value)).toThrow("--avatar-url");
  });

  it("hive agents start 重新上线时 --avatar-url 照样带上（记下来的启动参数不过滤它）", () => {
    expect(
      relaunchArgs([
        "join",
        "--name",
        "a",
        "--avatar-url",
        "https://f.uppmkt.com/cat.png",
        "--token",
        "s",
      ]),
    ).toEqual(["join", "--name", "a", "--avatar-url", "https://f.uppmkt.com/cat.png"]);
  });
});
