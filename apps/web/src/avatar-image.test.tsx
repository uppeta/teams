// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentAppearanceProvider, AvatarGlyph } from "./avatar";

afterEach(cleanup);

const CAT = "https://f.uppmkt.com/cat.png";

describe("AvatarGlyph with an image avatar", () => {
  it("looks exactly as before when no avatarUrl is set", () => {
    const { container } = render(<AvatarGlyph type="agent" name="Mimi" provider="claude" />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".avatar-badge")).toBeNull();
    expect(container.querySelector("svg.provider-logo")).not.toBeNull();
    // 有模型但没有图片头像：也不画徽章
    const withModel = render(
      <AvatarGlyph type="agent" name="Mimi" provider="claude" currentModel="claude-opus-5-5" />,
    );
    expect(withModel.container.querySelector(".avatar-badge")).toBeNull();
  });

  it.each([
    ["claude-opus-5-5[1m]", "O", "#B4532A"],
    ["claude-sonnet-4-5", "S", "#D97757"],
    ["claude-haiku-4-5", "H", "#C9A227"],
    ["gemini-3-pro", "G", "#3B6FE0"],
    ["gpt-5.5", "C", "#111111"],
    ["gpt-5.1-codex", "C", "#111111"],
  ])("shows the round image and a separate %s badge: %s", (model, letter, color) => {
    const { container } = render(
      <AvatarGlyph
        type="agent"
        name="Mimi"
        provider="claude"
        avatarUrl={CAT}
        currentModel={model}
      />,
    );
    const image = container.querySelector("img.avatar-image");
    expect(image?.getAttribute("src")).toBe(CAT);
    expect(image?.getAttribute("referrerpolicy")).toBe("no-referrer");
    const badge = container.querySelector(".avatar-badge");
    expect(badge?.textContent).toBe(letter);
    expect((badge as HTMLElement).style.getPropertyValue("--badge-color")).toBe(color);
    // 徽章是和图片并列的独立元素，不在图片里
    expect(badge?.parentElement).toBe(image?.parentElement);
    expect(badge).not.toBe(image);
  });

  it("changes the badge when the model changes (computed live, not stored)", () => {
    const { container, rerender } = render(
      <AvatarGlyph
        type="agent"
        name="Mimi"
        provider="claude"
        avatarUrl={CAT}
        currentModel="opus"
      />,
    );
    expect(container.querySelector(".avatar-badge")?.textContent).toBe("O");
    rerender(
      <AvatarGlyph
        type="agent"
        name="Mimi"
        provider="claude"
        avatarUrl={CAT}
        currentModel="sonnet"
      />,
    );
    expect(container.querySelector(".avatar-badge")?.textContent).toBe("S");
  });

  it("overlays the runtime or vendor icon on the badge when the model is not recognised", () => {
    const { container } = render(
      <AvatarGlyph
        type="agent"
        name="Mimi"
        provider="omp"
        avatar="zhipu"
        avatarUrl={CAT}
        currentModel="glm-5.4"
      />,
    );
    const badge = container.querySelector(".avatar-badge.avatar-badge-logo");
    expect(badge?.querySelector("svg.provider-logo")?.getAttribute("data-logo")).toBe("zhipu");
    expect(badge?.textContent).toBe("");
    // 连运行时都认不出：不画徽章，只有图片
    const bare = render(<AvatarGlyph type="agent" name="Mimi" avatarUrl={CAT} />);
    expect(bare.container.querySelector("img")).not.toBeNull();
    expect(bare.container.querySelector(".avatar-badge")).toBeNull();
  });

  it("falls back to the original icon, without a badge, when the image fails to load", () => {
    const { container, rerender } = render(
      <AvatarGlyph
        type="agent"
        name="Mimi"
        provider="claude"
        avatarUrl={CAT}
        currentModel="opus"
      />,
    );
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".avatar-badge")).toBeNull();
    expect(container.querySelector("svg.provider-logo")?.getAttribute("data-logo")).toBe("claude");
    // 换了网址重新试
    rerender(
      <AvatarGlyph
        type="agent"
        name="Mimi"
        provider="claude"
        avatarUrl="https://f.uppmkt.com/cat2.png"
        currentModel="opus"
      />,
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://f.uppmkt.com/cat2.png",
    );
  });

  it("looks up the image and model by name from the member list, and never decorates humans", () => {
    const { container } = render(
      <AgentAppearanceProvider
        participants={[
          { type: "agent", username: "Mimi", avatarUrl: CAT, currentModel: "claude-sonnet-4-5" },
          { type: "human", username: "Bob", avatarUrl: CAT, currentModel: "opus" },
        ]}
      >
        <span data-testid="agent">
          <AvatarGlyph type="agent" name="mimi" provider="claude" />
        </span>
        <span data-testid="human">
          <AvatarGlyph type="human" name="Bob" />
        </span>
        <span data-testid="other">
          <AvatarGlyph type="agent" name="Other" provider="codex" />
        </span>
      </AgentAppearanceProvider>,
    );
    const agent = container.querySelector('[data-testid="agent"]')!;
    expect(agent.querySelector("img")?.getAttribute("src")).toBe(CAT);
    expect(agent.querySelector(".avatar-badge")?.textContent).toBe("S");
    expect(container.querySelector('[data-testid="human"]')?.textContent).toBe("B");
    const other = container.querySelector('[data-testid="other"]')!;
    expect(other.querySelector("img")).toBeNull();
    expect(other.querySelector("svg.provider-logo")).not.toBeNull();
  });
});
