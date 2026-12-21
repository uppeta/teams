import {
  createContext,
  useContext,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { modelBadge, type Participant } from "@superhive/protocol";
import { ProviderLogo, providerLogoName } from "./provider-logos";

/** Agent 的图片头像和目前用的模型：消息、成员栏、@ 菜单这些只有名字的地方按名字查（服务端按成员算好下发） */
type AgentAppearance = { avatarUrl?: string | undefined; currentModel?: string | undefined };
const AgentAppearanceContext = createContext<ReadonlyMap<string, AgentAppearance>>(new Map());

export function AgentAppearanceProvider({
  participants,
  children,
}: {
  participants: readonly Pick<Participant, "type" | "username" | "avatarUrl" | "currentModel">[];
  children: ReactNode;
}) {
  const byName = useMemo(() => {
    const map = new Map<string, AgentAppearance>();
    for (const participant of participants) {
      if (participant.type !== "agent") continue;
      if (!participant.avatarUrl && !participant.currentModel) continue;
      map.set(participant.username.toLocaleLowerCase(), {
        avatarUrl: participant.avatarUrl,
        currentModel: participant.currentModel,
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
}: {
  type: string;
  name: string;
  provider?: string | undefined;
  avatar?: string | undefined;
  /** 自订图片头像；省略时按名字取成员信息里的 */
  avatarUrl?: string | undefined;
  /** 目前用的模型（右下角徽章按它算）；省略时按名字取成员信息里的 */
  currentModel?: string | undefined;
}) {
  const known = useContext(AgentAppearanceContext).get(name.toLocaleLowerCase());
  const url = avatarUrl ?? known?.avatarUrl;
  // 加载失败的网址记下来：换了网址重新试
  const [failedUrl, setFailedUrl] = useState<string>();
  if (type !== "agent") return <>{name.slice(0, 1).toUpperCase()}</>;
  const logo = providerLogoName(avatar) ?? providerLogoName(provider);
  const icon = logo ? <ProviderLogo provider={logo} /> : <>AI</>;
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
 * 头像右下角独立的小圆徽章：按目前的模型即时算（Opus 的 O、Sonnet 的 S…），认不出的模型改叠厂商 / 运行时的小图标。
 * 大小跟着头像走（见 agent-avatar.css），太小的头像不显示
 */
function ModelBadgeMark({
  model,
  fallbackLogo,
}: {
  model: string | undefined;
  fallbackLogo: ReturnType<typeof providerLogoName>;
}) {
  const badge = modelBadge(model);
  if (badge) {
    return (
      <span
        className="avatar-badge"
        data-model={badge.label}
        style={{ "--badge-color": badge.color } as CSSProperties}
        aria-hidden="true"
      >
        {badge.letter}
      </span>
    );
  }
  if (!fallbackLogo) return null;
  return (
    <span className="avatar-badge avatar-badge-logo" aria-hidden="true">
      <ProviderLogo provider={fallbackLogo} />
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
