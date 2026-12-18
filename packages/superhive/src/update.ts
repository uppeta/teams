import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { superhiveHome } from "./home-dir.js";
import { shellQuote } from "./service.js";

/** 更新只认 uppeta/teams 的 GitHub Releases，不再看 npm 上的 superhive，也不看上游仓库 */
export const RELEASE_REPO = { owner: "uppeta", name: "teams" } as const;
/** 白名单：安装包和发布页的地址都必须在这个前缀下 */
export const RELEASES_URL_PREFIX = `https://github.com/${RELEASE_REPO.owner}/${RELEASE_REPO.name}/releases/`;
export const LATEST_RELEASE_API = `https://api.github.com/repos/${RELEASE_REPO.owner}/${RELEASE_REPO.name}/releases/latest`;
/**
 * Release 资产命名（发版流程要照这个产出，见 packages/superhive 里 npm pack 的结果）：
 * - 安装包：superhive-<版本>.tgz（npm pack 的默认文件名）
 * - 校验值：superhive-<版本>.tgz.sha256（内容是 64 位十六进制，后面可以跟「  文件名」）
 * 版本 = Release 的 tag 去掉开头的 v，格式 <上游版本>-uppeta.<n>，例如 0.9.9-uppeta.1。
 */
export const tgzAssetName = (version: string) => `superhive-${version}.tgz`;
export const sha256AssetName = (version: string) => `${tgzAssetName(version)}.sha256`;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/;
/** 每次在终端运行 hive 时查新版最多等这么久；查不到不影响命令本身 */
export const QUICK_CHECK_TIMEOUT_MS = 1_500;
/** 查到的结果缓存这么久，连着敲几个命令不用每次都等网络 */
export const CHECK_CACHE_MS = 60 * 60 * 1000;
/** 网页里点「检查更新」时最多等这么久：人在等结果，比终端里顺手查宽一些 */
export const MANUAL_CHECK_TIMEOUT_MS = 8_000;

/** 这份 superhive 是怎么装的，决定 hive update 用哪个包管理器 */
export type InstallKind =
  | { kind: "npm"; prefix: string }
  | { kind: "pnpm" }
  | { kind: "bun" }
  | { kind: "yarn" }
  | { kind: "npx" }
  | { kind: "source" };

/**
 * 按这份 superhive 的真实位置判断安装方式（参考 cc-switch 按路径认安装来源）：
 * npx 缓存、bun / pnpm / yarn 的全局目录、npm 全局（<prefix>/lib/node_modules/superhive，
 * Windows 是 <prefix>/node_modules/superhive）；都不是就当源码运行（pnpm link、仓库里 tsx）。
 */
export function detectInstall(
  packageRoot: string,
  platform: NodeJS.Platform = process.platform,
): InstallKind {
  const p = packageRoot.replace(/\\/g, "/");
  const lower = p.toLowerCase();
  if (lower.includes("/_npx/")) return { kind: "npx" };
  if (!lower.endsWith("/node_modules/superhive")) return { kind: "source" };
  if (lower.includes("/.bun/install/global/")) return { kind: "bun" };
  if (lower.includes("/pnpm/global/") || lower.includes("/.pnpm/")) return { kind: "pnpm" };
  if (lower.includes("/yarn/global/")) return { kind: "yarn" };
  const paths = platform === "win32" ? path.win32 : path.posix;
  const parent = paths.dirname(paths.dirname(packageRoot));
  if (platform === "win32") return { kind: "npm", prefix: parent };
  // <prefix>/lib/node_modules/superhive
  if (paths.basename(parent) !== "lib") return { kind: "source" };
  return { kind: "npm", prefix: paths.dirname(parent) };
}

/** 升级要跑的命令（给人看的整行 + 实际执行的程序和参数） */
export function upgradeCommand(
  install: InstallKind,
  options: {
    execPath?: string;
    platform?: NodeJS.Platform;
    exists?: (file: string) => boolean;
    /** 要装的安装包：本地 .tgz 路径（更新时已下载并核对过 sha256），或 https 地址（只用来显示手动命令） */
    spec?: string;
  } = {},
): { display: string; file: string; args: string[] } | undefined {
  const platform = options.platform ?? process.platform;
  const exists = options.exists ?? existsSync;
  const spec = options.spec ?? "superhive.tgz";
  const win = platform === "win32";
  switch (install.kind) {
    case "npm": {
      // 用跑 hive 的这份 node 旁边的 npm，并锁定到这份 superhive 所在的全局目录，不会装到别处去
      const dir = path.dirname(options.execPath ?? process.execPath);
      const sibling = path.join(dir, win ? "npm.cmd" : "npm");
      const npm = exists(sibling) ? sibling : win ? "npm.cmd" : "npm";
      const args = ["install", "-g", "--prefix", install.prefix, spec];
      return {
        display: [npm, ...args].map((part) => shellQuote(part, platform)).join(" "),
        file: npm,
        args,
      };
    }
    case "pnpm":
      return {
        display: `pnpm add -g ${spec}`,
        file: win ? "pnpm.cmd" : "pnpm",
        args: ["add", "-g", spec],
      };
    case "bun":
      return { display: `bun add -g ${spec}`, file: "bun", args: ["add", "-g", spec] };
    case "yarn":
      return {
        display: `yarn global add ${spec}`,
        file: win ? "yarn.cmd" : "yarn",
        args: ["global", "add", spec],
      };
    default:
      return undefined;
  }
}

/** 版本号后缀 -uppeta.<n> 是我们在上游版本上的修订号：比同号上游正式版新，n 越大越新 */
const FORK_SUFFIX = /^uppeta\.(\d+)$/;

/** a 比 b 新返回正数；带预发布后缀的比同号正式版旧，但 -uppeta.<n> 修订比同号正式版新 */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const [core = "", pre] = value.trim().replace(/^v/, "").split("-", 2);
    const fork = pre ? FORK_SUFFIX.exec(pre) : null;
    return {
      parts: core.split(".").map((part) => Number.parseInt(part, 10) || 0),
      pre,
      fork: fork ? Number(fork[1]) : undefined,
    };
  };
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < 3; index += 1) {
    const diff = (left.parts[index] ?? 0) - (right.parts[index] ?? 0);
    if (diff !== 0) return diff;
  }
  if (left.fork !== undefined || right.fork !== undefined) {
    // 无后缀 = 修订 0；其他预发布后缀比正式版旧
    const rank = (v: typeof left) => (v.fork !== undefined ? v.fork : v.pre ? -1 : 0);
    const diff = rank(left) - rank(right);
    if (diff !== 0) return diff;
    return 0;
  }
  if (left.pre && !right.pre) return -1;
  if (!left.pre && right.pre) return 1;
  return (left.pre ?? "").localeCompare(right.pre ?? "");
}

/** 只放行 https://github.com/uppeta/teams/releases/ 下的地址（安装包、校验值、发布页） */
export function isAllowedReleaseUrl(input: unknown): input is string {
  if (typeof input !== "string") return false;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com") return false;
  if (url.username || url.password || url.port) return false;
  if (/%2f|%5c/i.test(url.pathname)) return false;
  return url.pathname.toLowerCase().startsWith(new URL(RELEASES_URL_PREFIX).pathname.toLowerCase());
}

export type UpdateRelease = {
  version: string;
  tgzUrl: string;
  sha256Url: string;
  pageUrl: string;
};

/** 从 GitHub「最新 Release」的 API 返回里挑出版本和两个资产；格式不对、资产不全、地址不在白名单都返回 undefined */
export function parseRelease(body: unknown): UpdateRelease | undefined {
  if (!body || typeof body !== "object") return undefined;
  const release = body as {
    tag_name?: unknown;
    draft?: unknown;
    prerelease?: unknown;
    assets?: unknown;
  };
  if (release.draft === true || release.prerelease === true) return undefined;
  if (typeof release.tag_name !== "string") return undefined;
  const version = release.tag_name.replace(/^v/, "");
  if (!VERSION_PATTERN.test(version) || !Array.isArray(release.assets)) return undefined;
  const find = (name: string): string | undefined => {
    for (const asset of release.assets as Array<{
      name?: unknown;
      browser_download_url?: unknown;
    }>) {
      if (asset?.name === name && isAllowedReleaseUrl(asset.browser_download_url))
        return asset.browser_download_url;
    }
    return undefined;
  };
  const tgzUrl = find(tgzAssetName(version));
  const sha256Url = find(sha256AssetName(version));
  if (!tgzUrl || !sha256Url) return undefined;
  return { version, tgzUrl, sha256Url, pageUrl: `${RELEASES_URL_PREFIX}tag/v${version}` };
}

/** 查 uppeta/teams 最新正式 Release；断网、限流、没有安装包资产都安静返回 undefined */
export async function fetchLatestRelease(
  timeoutMs: number,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<UpdateRelease | undefined> {
  try {
    const response = await (options.fetchImpl ?? fetch)(LATEST_RELEASE_API, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/vnd.github+json" },
    });
    if (!response.ok) return undefined;
    return parseRelease(await response.json());
  } catch {
    return undefined;
  }
}

export async function fetchLatestVersion(
  timeoutMs: number,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<string | undefined> {
  return (await fetchLatestRelease(timeoutMs, options))?.version;
}

/** 校验值文件：第一个 64 位十六进制就是 sha256（兼容 sha256sum 的「<hex>  <文件名>」格式） */
export function parseSha256(text: string): string | undefined {
  const match = /^\s*([0-9a-f]{64})(?:\s|$)/i.exec(text);
  return match ? match[1]!.toLowerCase() : undefined;
}

/** 下载安装包到 directory 并核对 sha256；地址不在白名单、下载失败、校验不符都抛错，不会留下没验过的文件 */
export async function downloadVerifiedTarball(
  release: UpdateRelease,
  directory: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<string> {
  if (!isAllowedReleaseUrl(release.tgzUrl) || !isAllowedReleaseUrl(release.sha256Url))
    throw new Error("安装包地址不在 uppeta/teams 的 Releases 下，已拒绝。");
  const doFetch = options.fetchImpl ?? fetch;
  const timeout = options.timeoutMs ?? 5 * 60_000;
  const get = async (url: string) => {
    const response = await doFetch(url, {
      signal: AbortSignal.timeout(timeout),
      redirect: "follow",
    });
    if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）：${url}`);
    return Buffer.from(await response.arrayBuffer());
  };
  const expected = parseSha256((await get(release.sha256Url)).toString("utf8"));
  if (!expected) throw new Error("sha256 校验文件格式不对。");
  const data = await get(release.tgzUrl);
  const actual = createHash("sha256").update(data).digest("hex");
  if (actual !== expected)
    throw new Error("安装包 sha256 与 Release 里的校验值不一致，已放弃安装。");
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, tgzAssetName(release.version));
  writeFileSync(file, data);
  return file;
}

type CheckCache = { checkedAt: number; latest: string | null };

function cachePath(): string {
  return path.join(superhiveHome(), "update-check.json");
}

function readCache(file: string): CheckCache | undefined {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as Partial<CheckCache>;
    return typeof value.checkedAt === "number" &&
      (typeof value.latest === "string" || value.latest === null)
      ? { checkedAt: value.checkedAt, latest: value.latest }
      : undefined;
  } catch {
    return undefined;
  }
}

/** 有没有比当前更新的版本：1 小时内查过就用缓存，否则联网查（限时），查不到返回 undefined */
export async function checkLatest(
  current: string,
  options: {
    now?: number;
    file?: string;
    timeoutMs?: number;
    fetchLatest?: (timeoutMs: number) => Promise<string | undefined>;
  } = {},
): Promise<string | undefined> {
  const now = options.now ?? Date.now();
  const file = options.file ?? cachePath();
  const cached = readCache(file);
  const fresh = cached && now - cached.checkedAt >= 0 && now - cached.checkedAt < CHECK_CACHE_MS;
  let latest = fresh ? (cached.latest ?? undefined) : undefined;
  if (!fresh) {
    latest = await (options.fetchLatest ?? fetchLatestVersion)(
      options.timeoutMs ?? QUICK_CHECK_TIMEOUT_MS,
    );
    writeCache(file, { checkedAt: now, latest: latest ?? null });
  }
  return latest && compareVersions(latest, current) > 0 ? latest : undefined;
}

function writeCache(file: string, cache: CheckCache) {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(cache)}\n`);
  } catch {
    // 写不了缓存下次再查
  }
}

/**
 * 网页里点「检查更新」：不看缓存，马上联网查（限时）。查到了顺手更新缓存；
 * 没查到时 failed=true（不能当成「已是最新」），并退回缓存里上次查到的新版，缓存不动。
 */
export async function refreshLatest(
  current: string,
  options: {
    now?: number;
    file?: string;
    timeoutMs?: number;
    fetchLatest?: (timeoutMs: number) => Promise<string | undefined>;
  } = {},
): Promise<{ latest?: string; failed: boolean }> {
  const file = options.file ?? cachePath();
  const newer = (version: string | null | undefined) =>
    version && compareVersions(version, current) > 0 ? version : undefined;
  const latest = await (options.fetchLatest ?? fetchLatestVersion)(
    options.timeoutMs ?? MANUAL_CHECK_TIMEOUT_MS,
  );
  if (!latest) {
    const previous = newer(readCache(file)?.latest);
    return { ...(previous ? { latest: previous } : {}), failed: true };
  }
  writeCache(file, { checkedAt: options.now ?? Date.now(), latest });
  const found = newer(latest);
  return { ...(found ? { latest: found } : {}), failed: false };
}

/** 终端里给人看的才查：管道、CI、关掉提示时不查，不拖慢脚本 */
export function shouldCheckForUpdate(
  env: NodeJS.ProcessEnv = process.env,
  isTTY = Boolean(process.stdout.isTTY),
): boolean {
  if (!isTTY) return false;
  if (env.CI || env.NO_UPDATE_NOTIFIER || env.SUPERHIVE_NO_UPDATE_CHECK) return false;
  return true;
}

export function updateNotice(current: string, latest: string, install: InstallKind): string {
  const how =
    install.kind === "npx"
      ? `npx 临时运行的没法自动更新：从 ${RELEASES_URL_PREFIX} 下载 superhive-<版本>.tgz，npm install -g <tgz> 全局安装后用 hive update`
      : install.kind === "source"
        ? "当前是源码运行，git pull 后重启即可"
        : "运行 hive update 更新（会自动用新版本重启正在运行的 Server）";
  return `\n[hive] SuperHive 有新版本：${current} → ${latest}\n[hive] ${how}\n`;
}

/** npx 提示记在数据目录里：每个版本只提一次（升了一版再提一次） */
export function npxNoticePath(): string {
  return path.join(superhiveHome(), "npx-notice.json");
}

/**
 * 用 npx 临时跑 superhive 的提示：npx 缓存里那份不会自己更新，长驻服务更不会。只在终端里提一次，
 * 建议全局安装（装好以后 hive update 升级、hive autostart on 开机自启）；不是 npx 跑的不提。
 * 记在 npx-notice.json 里，写不下来下次再提
 */
export function npxInstallNotice(
  install: InstallKind,
  options: { file?: string; version: string },
): string | undefined {
  if (install.kind !== "npx") return undefined;
  const file = options.file ?? npxNoticePath();
  try {
    const seen = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown };
    if (seen.version === options.version) return undefined;
  } catch {
    // 还没提示过
  }
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ version: options.version })}\n`);
  } catch {
    // 写不了：下次再提
  }
  return `\n[hive] 当前是用 npx 临时运行的 superhive：npx 缓存不会自动升级，当长驻服务建议全局安装。\n[hive]   从 ${RELEASES_URL_PREFIX} 下载 superhive-<版本>.tgz 后运行 npm install -g <tgz>    （装好以后用 hive update 升级、hive autostart on 开机自启）\n`;
}

export function packageRootOf(moduleFile: string): string {
  // dist/update.js 或 src/update.ts 的上一级就是包根目录；跟随符号链接拿真实位置
  const root = path.dirname(path.dirname(moduleFile));
  try {
    return realpathSync(root);
  } catch {
    return root;
  }
}

function runInherit(file: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: "inherit",
      shell: process.platform === "win32",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

const updateUsage = `
用法：
  hive update [选项]

说明：
  查 uppeta/teams 的 GitHub Releases 里的最新版，下载安装包并核对 sha256，用你安装 superhive 时的那个包管理器（npm / pnpm / bun / yarn 全局）装到最新版；
  装到最新版；Hive Server 正在运行时自动用新版本重启，沿用原来的启动配置。
  重启时本机 Agent 不下线，正在跑的任务继续做完（见 hive restart --help）。

选项：
  --check           只检查有没有新版本，不安装
  --force           已是最新版也重新安装一遍
  --wait            重启交接不了时不问，等本机 Agent 手上的任务做完再重启
  --force-restart   重启交接不了时不问也不等，立即重启（会中断正在跑的任务）
  --data-dir PATH   沿用这个数据目录里的 Server 配置更新并重启
`;

/** hive update 装好新版后调 hive restart 带的参数 */
export function restartArgsFor(options: {
  wait?: boolean;
  "force-restart"?: boolean;
  "data-dir"?: string;
}): string[] {
  return [
    "restart",
    ...(options["force-restart"] ? ["--force"] : options.wait ? ["--wait"] : []),
    ...(options["data-dir"] ? ["--data-dir", options["data-dir"]] : []),
  ];
}

export async function updateCommand(
  args: string[],
  context: {
    version: string;
    packageRoot: string;
    serviceRunning: (dataDir?: string) => boolean;
  },
): Promise<void> {
  const parsed = parseArgs({
    args,
    options: {
      check: { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      wait: { type: "boolean", default: false },
      "force-restart": { type: "boolean", default: false },
      "data-dir": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (parsed.values.help) {
    console.log(updateUsage);
    return;
  }
  const install = detectInstall(context.packageRoot);
  console.log(`[hive] 当前版本 ${context.version}，正在查询最新版…`);
  const release = await fetchLatestRelease(10_000);
  const latest = release?.version;
  if (!release || !latest) {
    throw new Error(
      `查不到 ${RELEASES_URL_PREFIX} 里可安装的最新版（没有发布、没有安装包或网络不通），请稍后重试。`,
    );
  }
  const newer = compareVersions(latest, context.version) > 0;
  if (!newer && !parsed.values.force) {
    console.log(`[hive] 已经是最新版 ${context.version}。`);
    return;
  }
  if (parsed.values.check) {
    console.log(`[hive] 有新版本：${context.version} → ${latest}，运行 hive update 安装。`);
    return;
  }
  if (install.kind === "npx") {
    throw new Error(
      `当前是用 npx 临时运行的，没有全局安装可更新。从 ${release.pageUrl} 下载 ${tgzAssetName(release.version)}，npm install -g 全局安装后用 hive。`,
    );
  }
  if (install.kind === "source") {
    throw new Error(
      `当前是源码运行（${context.packageRoot}），不是 npm 全局安装的，git pull 后重新构建即可。`,
    );
  }
  const downloadDir = mkdtempSync(path.join(tmpdir(), "hive-update-"));
  let tarball: string;
  try {
    tarball = await downloadVerifiedTarball(release, downloadDir);
  } catch (error) {
    rmSync(downloadDir, { recursive: true, force: true });
    throw error;
  }
  const command = upgradeCommand(install, { spec: tarball })!;
  console.log(
    `[hive] ${newer ? `更新 ${context.version} → ${latest}` : `重新安装 ${latest}`}：${command.display}`,
  );
  let code: number;
  try {
    code = await runInherit(command.file, command.args);
  } catch (error) {
    rmSync(downloadDir, { recursive: true, force: true });
    throw new Error(
      `没能运行 ${command.file}：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  rmSync(downloadDir, { recursive: true, force: true });
  if (code !== 0) {
    throw new Error(
      `安装失败（退出码 ${code}）。` +
        (install.kind === "npm"
          ? "如果是权限不足（EACCES），不要用 sudo，参考 https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally 把全局目录改到自己的目录。"
          : ""),
    );
  }
  console.log(`[hive] 已更新到 ${latest}。`);
  if (!context.serviceRunning(parsed.values["data-dir"])) {
    console.log("[hive] Hive Server 没在运行，下次 hive 启动时就是新版本。");
    return;
  }
  // 当前进程还是旧代码：起一个新的 hive 进程（新版本）来重启 Server
  console.log("[hive] 正在用新版本重启 Hive Server…");
  // npm 全局装的直接用那个全局目录里的 hive，其他包管理器用 PATH 里的 hive
  const win = process.platform === "win32";
  const anchored =
    install.kind === "npm"
      ? path.join(install.prefix, win ? "hive.cmd" : path.join("bin", "hive"))
      : undefined;
  const hive = anchored && existsSync(anchored) ? anchored : win ? "hive.cmd" : "hive";
  const restartArgs = restartArgsFor(parsed.values);
  const restart = await runInherit(hive, restartArgs).catch(() =>
    runInherit(process.execPath, [process.argv[1]!, ...restartArgs]),
  );
  if (restart !== 0)
    throw new Error("新版本已装好，但 Server 没有重启（原因见上面），稍后手动运行 hive restart。");
}
