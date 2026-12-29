import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 带模型徽章的头像需要自己定位，但这只是默认值：消息里的提及头像靠 position: absolute 排在名字左边，
 * 这里的选择器一旦和它一样具体（本文件排在 messages.css 后面），头像就会跑到名字上方。jsdom 不排版，按样式表守住。
 */
const css = readFileSync(path.join(import.meta.dirname, "agent-avatar.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

describe("带徽章头像的默认定位", () => {
  it("头像类名放在 :where() 里，不抬高优先级", () => {
    const selectors = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(
        ([, selector, body]) => selector!.includes(".avatar-badge") && /position:/.test(body!),
      )
      .map(([, selector]) => selector!.trim())
      .filter((selector) => selector.includes(":has("));
    expect(selectors).toEqual([
      ":where(.avatar, .mention-avatar, .identity-avatar):has(> .avatar-badge)",
    ]);
  });
});
