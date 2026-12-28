import { useCallback, useEffect, useRef, useState } from "react";
import type { Coworker, CoworkersResponse, MetaResponse } from "@superhive/protocol";
import { localizeServerPayload } from "./server-text";
import { t } from "./i18n";

const REFRESH_MS = 60_000;
const SETTLE_MS = 1_000;

/**
 * 「同事」卡片墙的数据（GET /api/coworkers）。只在面板开着时拉：打开时一次，
 * 任务有变化（changes 换了引用）后合并成一次，另外每分钟一次，跟上上线、离线和看不到的房间里的忙碌。
 */
export function useCoworkers({
  base,
  meta,
  authToken,
  open,
  changes,
}: {
  base: string;
  meta: MetaResponse | undefined;
  authToken: string | undefined;
  open: boolean;
  changes: unknown;
}) {
  const [coworkers, setCoworkers] = useState<readonly Coworker[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const request = useRef(0);

  const refresh = useCallback(async () => {
    if (!meta || !authToken) return;
    const id = ++request.current;
    // 失败后重试先回到读取中；已经有内容的照旧显示着
    setStatus((current) => (current === "ready" ? current : "loading"));
    try {
      const response = await fetch(`${base}/api/coworkers`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) throw new Error(t("请求失败 ({0})", { 0: response.status }));
      const payload = localizeServerPayload((await response.json()) as CoworkersResponse);
      if (id !== request.current) return;
      setCoworkers(payload.coworkers);
      setStatus("ready");
    } catch {
      if (id === request.current) setStatus((current) => (current === "ready" ? current : "error"));
    }
  }, [authToken, base, meta]);

  // 换了服务器、身份：手上的不能留给下一个人看
  useEffect(
    () => () => {
      request.current += 1;
      setCoworkers([]);
      setStatus("loading");
    },
    [refresh],
  );

  useEffect(() => {
    if (!open) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [open, refresh]);

  const seen = useRef(changes);
  useEffect(() => {
    if (seen.current === changes) return;
    seen.current = changes;
    if (!open) return;
    const timer = window.setTimeout(() => void refresh(), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [changes, open, refresh]);

  return { coworkers, status, refresh };
}
