// hive join --avatar-url：自订图片头像网址。规则和 @superhive/protocol 的 isAgentAvatarUrl 一致
// （Bridge 不依赖 protocol 包）：只收 https://，不带账号密码，最长 500 个字符。Server 收到时还会再校验一次。
export const AVATAR_URL_MAX = 500;

export function parseAvatarUrl(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const invalid = () =>
    new Error(`--avatar-url 必须是 https:// 开头的图片网址（最长 ${AVATAR_URL_MAX} 个字符）。`);
  if (trimmed.length > AVATAR_URL_MAX || /\s/.test(trimmed)) throw invalid();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw invalid();
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname) throw invalid();
  return trimmed;
}
