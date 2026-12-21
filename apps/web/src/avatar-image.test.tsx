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
    ["claude-opus-5-5[1m]", "anthropic"],
    ["claude-sonnet-4-5", "anthropic"],
    ["claude-haiku-4-5", "anthropic"],
    ["gemini-3-pro", "gemini"],
    ["gpt-5.5", "openai"],
    ["gpt-5.1-codex", "openai"],
    ["glm-5.4", "zhipu"],
  ])("shows the round image and a separate badge with the vendor icon: %s → %s", (model, logo) => {
    const { container } = render(
      <AvatarGlyph type="agent" name="Mimi" provider="omp" avatarUrl={CAT} currentModel={model} />,
    );
    const image = container.querySelector("img.avatar-image");
    expect(image?.getAttribute("src")).toBe(CAT);
    expect(image?.getAttribute("referrerpolicy")).toBe("no-referrer");
    const badge = container.querySelector(".avatar-badge");
    // 徽章里是厂商图标，不是字母
    expect(badge?.querySelector("svg.provider-logo")?.getAttribute("data-logo")).toBe(logo);
    expect(badge?.textContent).toBe("");
    // 徽章是和图片并列的独立元素，不在图片里
    expect(badge?.parentElement).toBe(image?.parentElement);
    expect(badge).not.toBe(image);
  });

  it("changes the badge icon when the model changes (computed live, not stored)", () => {
    const logoOf = (container: HTMLElement) =>
      container.querySelector(".avatar-badge svg")?.getAttribute("data-logo");
    const { container, rerender } = render(
      <AvatarGlyph type="agent" name="Mimi" provider="omp" avatarUrl={CAT} currentModel="opus" />,
    );
    expect(logoOf(container)).toBe("anthropic");
    rerender(
      <AvatarGlyph
        type="agent"
        name="Mimi"
        provider="omp"
        avatarUrl={CAT}
        currentModel="gemini-3-pro"
      />,
    );
    expect(logoOf(container)).toBe("gemini");
  });

  it("overlays the runtime icon on the badge when the model is not recognised", () => {
    const { container } = render(
      <AvatarGlyph
        type="agent"
        name="Mimi"
        provider="codex"
        avatarUrl={CAT}
        currentModel="llama-4-maverick"
      />,
    );
    const badge = container.querySelector(".avatar-badge");
    expect(badge?.querySelector("svg.provider-logo")?.getAttribute("data-logo")).toBe("codex");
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

  it("prefers the model the agent actually used last in this room (same data as the member list)", () => {
    const { container } = render(
      <AgentAppearanceProvider
        participants={[
          {
            type: "agent",
            username: "Mimi",
            avatarUrl: CAT,
            currentModel: "claude-opus-5-5",
            lastModel: { id: "gemini-3-pro", at: "2026-01-01T00:00:00.000Z" },
          },
        ]}
      >
        <AvatarGlyph type="agent" name="Mimi" provider="omp" />
      </AgentAppearanceProvider>,
    );
    expect(container.querySelector(".avatar-badge svg")?.getAttribute("data-logo")).toBe("gemini");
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
    expect(agent.querySelector(".avatar-badge svg")?.getAttribute("data-logo")).toBe("anthropic");
    expect(container.querySelector('[data-testid="human"]')?.textContent).toBe("B");
    const other = container.querySelector('[data-testid="other"]')!;
    expect(other.querySelector("img")).toBeNull();
    expect(other.querySelector("svg.provider-logo")).not.toBeNull();
  });
});
