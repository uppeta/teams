import {
  createContext,
  useContext,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { modelBadgeIcon, type Participant } from "@superhive/protocol";
import { ProviderLogo, providerLogoName } from "./provider-logos";

/** Agent 的图片头像和目前用的模型：消息、成员栏、@ 菜单这些只有名字的地方按名字查（服务端按成员算好下发） */
type AgentAppearance = { avatarUrl?: string | undefined; currentModel?: string | undefined };
const AgentAppearanceContext = createContext<ReadonlyMap<string, AgentAppearance>>(new Map());

export function AgentAppearanceProvider({
  participants,
  children,
}: {
  participants: readonly Pick<
    Participant,
    "type" | "username" | "avatarUrl" | "currentModel" | "lastModel"
  >[];
  children: ReactNode;
}) {
  const byName = useMemo(() => {
    const map = new Map<string, AgentAppearance>();
    for (const participant of participants) {
      if (participant.type !== "agent") continue;
      // 模型：和成员栏「在用的模型」同一份数据，这个房间上一轮实际用的（lastModel）优先；
      // 还没回复过时用服务端算好的 currentModel（设置里选的、运行时默认的）
      const currentModel = participant.lastModel?.id ?? participant.currentModel;
      if (!participant.avatarUrl && !currentModel) continue;
      map.set(participant.username.toLocaleLowerCase(), {
        avatarUrl: participant.avatarUrl,
        currentModel,
      });
    }
    return map;
  }, [participants]);
  return (
    <AgentAppearanceContext.Provider value={byName}>{children}</AgentAppearanceContext.Provider>
  );
}

export function avatarHue(name: string): number {
  let hash = 0;
  for (const char of name.toLocaleLowerCase()) {
    hash = (hash * 31 + char.charCodeAt(0)) % 360;
  }
  return hash;
}

/**
 * 头像内容：Agent 显示服务端下发的头像（设置里选的，或按模型认出的厂商），没有就显示运行时 CLI 的标识，
 * 都认不出时回退为 "AI"；人类显示名字首字母
 */
export function AvatarGlyph({
  type,
  name,
  provider,
  avatar,
  avatarUrl,
  currentModel,
  decorative = false,
}: {
  type: string;
  name: string;
  provider?: string | undefined;
  avatar?: string | undefined;
  /** 自订图片头像；省略时按名字取成员信息里的 */
  avatarUrl?: string | undefined;
  /** 目前用的模型（右下角徽章按它算）；省略时按名字取成员信息里的 */
  currentModel?: string | undefined;
  /** 行内头像的字母用 CSS 绘制，选中复制时只带走正文。 */
  decorative?: boolean;
}) {
  const known = useContext(AgentAppearanceContext).get(name.toLocaleLowerCase());
  const url = avatarUrl ?? known?.avatarUrl;
  // 加载失败的网址记下来：换了网址重新试
  const [failedUrl, setFailedUrl] = useState<string>();
  const label = type === "agent" ? "AI" : name.slice(0, 1).toUpperCase();
  const text = decorative ? <span aria-hidden="true" data-avatar-label={label} /> : <>{label}</>;
  if (type !== "agent") return text;
  const logo = providerLogoName(avatar) ?? providerLogoName(provider);
  const icon = logo ? <ProviderLogo provider={logo} /> : text;
  if (!url || failedUrl === url) return icon;
  const model = currentModel ?? known?.currentModel;
  return (
    <>
      <img
        className="avatar-image"
        src={url}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => setFailedUrl(url)}
      />
      <ModelBadgeMark model={model} fallbackLogo={logo} />
    </>
  );
}

/**
 * 头像右下角独立的小圆徽章：白底圆里放目前模型厂商的图标（Claude 系列是 Anthropic 的星芒、Gemini、OpenAI、智谱……），
 * 按模型即时算；认不出模型时改叠运行时的图标。大小跟着头像走（见 agent-avatar.css），太小的头像不显示
 */
function ModelBadgeMark({
  model,
  fallbackLogo,
}: {
  model: string | undefined;
  fallbackLogo: ReturnType<typeof providerLogoName>;
}) {
  const logo = providerLogoName(modelBadgeIcon(model)) ?? fallbackLogo;
  if (!logo) return null;
  return (
    <span className="avatar-badge" data-logo={logo} aria-hidden="true">
      <ProviderLogo provider={logo} />
    </span>
  );
}

/** 按名字查头像用的标识（消息、调用卡片只有名字）：服务端算好的头像优先，没有用 provider */
export function agentAvatarKey(participant: {
  avatar?: string | undefined;
  provider?: string | undefined;
}): string | undefined {
  return participant.avatar ?? participant.provider;
}

export function avatarHueStyle(name: string): CSSProperties {
  return { "--avatar-hue": avatarHue(name) } as CSSProperties;
}
