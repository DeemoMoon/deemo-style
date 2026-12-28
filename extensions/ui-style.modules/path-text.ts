/**
 * 路径文本工具（共享层）
 *
 * 路径显示与宿主文件路径解析均不读盘。
 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";

/** 路径大小写是否不敏感（Windows / macOS 默认卷）；Linux 上区分大小写。 */
export const CASE_INSENSITIVE_FS = process.platform === "win32" || process.platform === "darwin";

/**
 * home 目录：只解析一次。Windows 上 Node 的 homedir() 每次调用都要读环境变量，
 * 而路径缩写会在每个工具面板的**每一帧**被用到。
 */
export const HOME = homedir();

function expandPiLocalPath(input: string, windows: boolean): string {
	if (windows && !input.includes("\\")) {
		// Pi 接受 Git Bash、WSL、Cygwin 的盘符写法；不把 UNC 路径改成盘符。
		const drive = /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i.exec(input);
		if (drive) return `${drive[1]!.toUpperCase()}:\\${drive[2]?.replaceAll("/", "\\") ?? ""}`;
	}
	if (input === "~") return HOME;
	if (input.startsWith("~/") || (windows && input.startsWith("~\\"))) {
		return (windows ? win32 : posix).join(HOME, input.slice(2));
	}
	return input.startsWith("file://") ? fileURLToPath(input, { windows }) : input;
}

/** 镜像当前 Pi（1.12）的字面路径解析：展开 `~`、`file://` 与 Windows Git Bash / WSL / Cygwin 盘符写法，不检查文件存在性，也不尝试替代拼法。 */
export function resolvePiLocalPath(input: string, cwd: string): string {
	const windows = process.platform === "win32";
	const path = windows ? win32 : posix;
	const expanded = expandPiLocalPath(input, windows);
	return path.isAbsolute(expanded)
		? path.resolve(expanded)
		: path.resolve(expandPiLocalPath(cwd, windows), expanded);
}

/**
 * 大小写不敏感只在大小写不敏感的文件系统上启用（Windows / macOS 默认卷）。
 *
 * Linux 上 `/HOME/x` 是**另一个真实目录**，按 home 缩写会显示成 `~/x` 骗人。
 */
const CASE_INSENSITIVE_HOME = CASE_INSENSITIVE_FS;

/**
 * 去掉 home 前缀：命中返回 rest（可能为空串），不命中返回 undefined。
 *
 * 两个坑在这里一起堵住：
 *   1. **不能先 toLowerCase 再 startsWith**：`İ`.toLowerCase() 会变成 2 个码点，
 *      拿它做长度判断再用 `path.slice(HOME.length)` 截原串就会错位；
 *      这里改成「先按 HOME.length 切片，再比较切片本身」，长度天然对齐。
 *   2. **大小写只在对应平台忽略**（见 CASE_INSENSITIVE_HOME），Linux 上大小写
 *      不同就是不同目录。
 *
 * `caseInsensitive` 显式传入（而不是直接用常量）是为了两个分支都能单测。
 *
 * **保留导出**：这是唯一一处「只为单测开的口子」——降成私有就只能替身
 * `process.platform` 才能覆盖另一条分支（代价更大）。参数已显式化，不算泄漏内部实现。
 */
export function stripHomePrefix(
	path: string,
	home: string,
	caseInsensitive: boolean,
): string | undefined {
	if (!home) return undefined;
	// 盘符根（C:\ / C:/）不能去掉末尾分隔符，否则 base 会退化成 "C:"，
	// 把整个磁盘都当成 home。
	const driveRoot = /^[A-Za-z]:[\\/]$/u.test(home);
	// 去掉 home 末尾的分隔符（根目录 "/" 与盘符根除外），否则 "/home/u/" 和 "/home/u" 表现不一致。
	const base = driveRoot ? home : home.length > 1 ? home.replace(/[\\/]+$/u, "") : home;
	if (path.length < base.length) return undefined;
	const head = path.slice(0, base.length);
	const matched = caseInsensitive ? head.toLowerCase() === base.toLowerCase() : head === base;
	if (!matched) return undefined;
	const rest = path.slice(base.length);
	// home 是根目录 / 盘符根时，rest 天然不带前导分隔符，直接放行。
	if (base === "/" || driveRoot) return rest;
	// 其余情况 rest 必须为空或以分隔符开头：home 为 `C:\Users\x` 时不能把
	// `C:\Users\x2` 误缩成 `~/2`。
	return rest === "" || rest.startsWith("/") || rest.startsWith("\\") ? rest : undefined;
}

/**
 * 把 home 目录缩写成 `~`（Windows / macOS 大小写不敏感，Linux 敏感）。
 * `formatCwd` 与启动页共用。
 */
export function shortenHome(path: string): string {
	const rest = stripHomePrefix(path, HOME, CASE_INSENSITIVE_HOME);
	if (rest === undefined) return path;
	// home 是根目录时 rest 不带前导分隔符，补一个，保证缩写后仍是 `~/x` 形态。
	if (rest === "") return "~";
	return rest.startsWith("/") || rest.startsWith("\\") ? `~${rest}` : `~/${rest}`;
}

/** 把 home 目录缩写成 `~`，并统一成 `/`，让路径短一些（状态栏/信息面板共用）。 */
export function formatCwd(cwd: string): string {
	const short = shortenHome(cwd);
	// 不在 home 下也统一成 `/`：Windows 上正/反斜杠混用会让路径看起来比实际更长。
	if (short === cwd) return cwd.replace(/\\/g, "/");
	const rest = short.slice(1).replace(/^[\\/]+/, "").replace(/\\/g, "/");
	return rest ? `~/${rest}` : "~";
}

/**
 * 目录太长时从左边砍，保住末尾的项目名；连末尾都塞不下才硬截断。
 * `ellipsis` 默认用单个 “…”（比 "..." 省列）；调用方需要 ASCII 时可覆盖。
 */
export function shortenPathLine(path: string, budget: number, ellipsis = "…"): string {
	if (budget <= 0) return "";
	// 统一分隔符：调用方通常已经归一过，但这是导出工具，Windows 路径也不能退化成
	// “只保留头部”的硬截断（那会丢掉最关键的项目名）。
	const normalizedPath = path.replace(/\\/gu, "/");
	if (visibleWidth(normalizedPath) <= budget) return normalizedPath;

	const segments = normalizedPath.split("/").filter(Boolean);
	// 从右往左**一次**累加（保留末尾若干段），随时用 1 + 累计宽度 判断放不放得下，
	// 不再每轮 `slice(-keep).join("/") + visibleWidth`（长路径下是 O(n²)）。
	const budgetForSegments = budget - visibleWidth(ellipsis) - 1; // 减掉 "…/" 本身
	let used = 0;
	let kept = 0;
	for (let i = segments.length - 1; i >= 0; i--) {
		const segment = segments[i] ?? "";
		const width = visibleWidth(segment) + (kept > 0 ? 1 : 0); // 段间 "/"
		if (used + width > budgetForSegments) break;
		used += width;
		kept += 1;
	}
	if (kept > 0) return `${ellipsis}/${segments.slice(-kept).join("/")}`;
	return truncateToWidth(normalizedPath, budget, ellipsis);
}

