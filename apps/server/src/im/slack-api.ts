/**
 * Slack Web API 的最小客户端：只用 fetch，不引 @slack/web-api（那个包带 axios、p-queue、retry 一整套，
 * 我们只用十来个方法，自己写几十行更好测，也不会把令牌留在第三方库的错误对象里）。
 * 令牌只放进 Authorization 请求头，错误信息里只带 Slack 的 error 代码，不带请求内容。
 */

export const SLACK_API_BASE = "https://slack.com/api";

/** Slack 回了 ok:false：code 是 Slack 的 error 字段（invalid_auth、channel_not_found、missing_scope…） */
export class SlackApiError extends Error {
  constructor(
    readonly method: string,
    readonly code: string,
    /** missing_scope 时 Slack 说缺哪个 scope */
    readonly needed?: string,
  ) {
    super(`slack ${method}: ${code}${needed ? ` (needed: ${needed})` : ""}`);
    this.name = "SlackApiError";
  }
}

/** 令牌已经不能用了：不用再重试，要房主重新连接 */
export const SLACK_DEAD_TOKEN_CODES = new Set([
  "invalid_auth",
  "token_revoked",
  "account_inactive",
  "token_expired",
  "not_authed",
  "app_uninstalled",
]);

export type SlackApiOptions = {
  token: string;
  /** 测试里指向本地假接口 */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** 429 时最多重试几次 */
  maxRetries?: number;
};

type Params = Record<string, unknown>;

export class SlackApi {
  private readonly base: string;
  private readonly doFetch: typeof fetch;

  constructor(private readonly options: SlackApiOptions) {
    this.base = (options.baseUrl ?? SLACK_API_BASE).replace(/\/$/, "");
    this.doFetch = options.fetch ?? fetch;
  }

  /**
   * 调一个方法。json=true 走 JSON 请求体（chat.postMessage / chat.update 这类要传 blocks 的）；
   * 否则表单（Slack 的读取类方法、files.getUploadURLExternal 都只认表单）
   */
  async call<T = Record<string, unknown>>(
    method: string,
    params: Params = {},
    json = false,
  ): Promise<T & { ok: true }> {
    const retries = this.options.maxRetries ?? 2;
    for (let attempt = 0; ; attempt += 1) {
      const response = await this.doFetch(`${this.base}/${method}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.token}`,
          "Content-Type": json
            ? "application/json; charset=utf-8"
            : "application/x-www-form-urlencoded; charset=utf-8",
        },
        body: json ? JSON.stringify(params) : formBody(params),
      });
      if (response.status === 429 && attempt < retries) {
        const wait = Math.min(Number(response.headers.get("retry-after")) || 1, 30);
        await new Promise((resolve) => setTimeout(resolve, wait * 1_000));
        continue;
      }
      let body: { ok?: boolean; error?: string; needed?: string } | undefined;
      try {
        body = (await response.json()) as typeof body;
      } catch {
        body = undefined;
      }
      if (!body?.ok) {
        throw new SlackApiError(
          method,
          body?.error ?? (response.ok ? "invalid_response" : `http_${response.status}`),
          body?.needed,
        );
      }
      return body as T & { ok: true };
    }
  }

  /** 把字节传到 files.getUploadURLExternal 给的一次性地址（不带令牌） */
  async uploadBytes(uploadUrl: string, data: Buffer): Promise<void> {
    const response = await this.doFetch(uploadUrl, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: new Uint8Array(data),
    });
    if (!response.ok) throw new SlackApiError("upload", `http_${response.status}`);
  }

  /** 下载 url_private：带 bot token；只允许 files.slack.com 这类 Slack 自己的域名，不跟着重定向到别处 */
  async download(url: string, maxBytes: number): Promise<Buffer> {
    const target = new URL(url);
    if (target.protocol !== "https:" && !this.isLocalBase(target)) {
      throw new SlackApiError("download", "bad_url");
    }
    if (!this.isLocalBase(target) && !/(^|\.)slack(-files)?\.com$/.test(target.hostname)) {
      throw new SlackApiError("download", "bad_host");
    }
    const response = await this.doFetch(target, {
      headers: { Authorization: `Bearer ${this.options.token}` },
      redirect: "manual",
    });
    if (!response.ok) throw new SlackApiError("download", `http_${response.status}`);
    const type = response.headers.get("content-type") ?? "";
    // 没权限时 Slack 会回一页登录 HTML 而不是文件
    if (type.startsWith("text/html")) throw new SlackApiError("download", "not_a_file");
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > maxBytes)
      throw new SlackApiError("download", "too_large");
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > maxBytes) throw new SlackApiError("download", "too_large");
    return data;
  }

  private isLocalBase(target: URL): boolean {
    // 测试时 baseUrl 是 http://127.0.0.1:端口：只有它指向本机时才放行同一主机的下载
    const base = new URL(this.base);
    return (
      ["127.0.0.1", "localhost"].includes(base.hostname) &&
      target.hostname === base.hostname &&
      target.port === base.port
    );
  }
}

function formBody(params: Params): string {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    form.set(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  return form.toString();
}
