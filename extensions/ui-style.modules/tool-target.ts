/**
 * 工具正文里的「目标」（纯逻辑）：这次调用作用在什么对象上。
 *
 * 取数与格式化都在这里，视图只负责排版：
 *   - 读 / 写 / 编辑 / 列目录 → 路径（home 缩写 + 长路径左省略保末尾）；
 *   - 执行类（bash / powershell / codemode）→ 命令首行；
 *   - 搜索类（grep / find）→ pattern；
 *   - 未知工具（MCP / 其它扩展）→ 首个非空字符串参数；
 *   - web_search / web_fetch → 由 panels.ts 的工具配置取 query/URL，进同一个正文窗口。
 *
 * 依赖只有字符串与 `path-text.ts`（`shortenHome` / `shortenPathLine`）与主题色板
 * （工具类别色），不 import 任何视图模块。
 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { stripAnsi } from "./ansi.ts";
import { PALETTE_TOOL_CORE, PALETTE_TOOL_REGISTERED } from "./theme.ts";
import type { Rgb } from "./theme.ts";
import { shortenHome, shortenPathLine } from "./path-text.ts";

/** 目标的排版方式：路径（左省略）还是自由文本（折叠空白 + 右截断）。 */
type TargetKind = "path" | "text";

export interface ToolTarget {
	kind: TargetKind;
	text: string;
}

/**
 * 内置工具族（`PALETTE_TOOL_CORE`）：pi 自带能力。
 *
 * 其余一律算注册工具族（`PALETTE_TOOL_REGISTERED`）：codemode、web、MCP、其它
 * 扩展注册的工具。表里没写到的工具名（含未知 MCP 工具）都落到注册族。
 */
const CORE_TOOL_NAMES = new Set(["bash", "powershell", "read", "write", "edit", "grep", "find", "ls"]);

const TOOL_DISPLAY_NAMES: Record<string, string> = {
	bash: "Bash",
	powershell: "PowerShell",
	read: "Read",
	write: "Write",
	edit: "Edit",
	grep: "Grep",
	find: "Find",
	ls: "Ls",
	codemode: "Codemode",
	web_search: "Search",
	web_fetch: "Fetch",
};

/** 已知工具的统一显示名；MCP / 未知工具保留 Pi 推送的原名。 */
export function toolDisplayName(toolName: string): string {
	return TOOL_DISPLAY_NAMES[toolName.toLowerCase()] ?? toolName;
}

export function isCoreTool(toolName: string): boolean {
	return CORE_TOOL_NAMES.has(toolName.toLowerCase());
}

/** 工具类别色：内置工具一色、注册工具另一色（标题与后续块共用）。 */
export function toolAccent(toolName: string): Rgb {
	return isCoreTool(toolName) ? PALETTE_TOOL_CORE : PALETTE_TOOL_REGISTERED;
}

/** 读 / 写 / 编辑 / 列目录类工具取路径的字段名（pi 各工具历史上用过好几种）。 */
const PATH_FIELDS = ["file_path", "path", "filePath", "file", "directory", "dir"] as const;
/** 执行类工具取命令的字段名。 */
const COMMAND_FIELDS = ["command", "cmd"] as const;
/** 搜索类工具取 pattern 的字段名。 */
const PATTERN_FIELDS = ["pattern", "query", "regex"] as const;

/** 首行最多看多少字符：codemode 的 code 可能有几十 KB，别每帧全量扫描换行。 */
const FIRST_LINE_SCAN = 400;

/** 取首个非空字符串字段（按给定顺序）。 */
function pickString(args: unknown, fields: readonly string[]): string | undefined {
	if (!args || typeof args !== "object") return undefined;
	const record = args as Record<string, unknown>;
	for (const field of fields) {
		const value = record[field];
		if (typeof value === "string" && value.trim() !== "") return value;
	}
	return undefined;
}

/** 首个非空字符串参数（未知工具的兜底口径）。 */
function firstStringArg(args: unknown): string | undefined {
	if (!args || typeof args !== "object") return undefined;
	for (const value of Object.values(args as Record<string, unknown>)) {
		if (typeof value === "string" && value.trim() !== "") return value;
	}
	return undefined;
}

/**
 * 参数值 → 标题可用的单行纯文本：只留首行（扫描量有上限），剥掉控制序列。
 *
 * 剥 ANSI 有两个原因：目标要进入 `⎿` 内容窗口，参数里带的颜色会打断统一正文色；
 * 而且 `shortenPathLine` / `truncateToWidth` 的兜底分支会插 `\x1b[0m` 复位。
 */
function cleanValue(raw: string): string {
	const head = raw.slice(0, FIRST_LINE_SCAN);
	const breakAt = head.search(/[\r\n]/u);
	return stripAnsi(breakAt === -1 ? head : head.slice(0, breakAt)).trim();
}

/** 看起来像路径（绝对路径 / home / 相对路径 / 盘符），用来给未知工具的字符串参数分类。 */
function looksLikePath(text: string): boolean {
	if (/[\r\n]/u.test(text)) return false;
	return /^\s*(?:~[\\/]|[\\/]|[A-Za-z]:[\\/]|\.{1,2}[\\/])/u.test(text);
}

/**
 * 目标字符串按路径还是文本排版（供已提取 target 的进度行等调用，与 toolTarget 同一套工具分类）：
 * bash/powershell/codemode 命令与 grep/find 模式永远按文本；读/写/编辑/ls 按路径；未知工具看字符串形状。
 */
export function isPathTarget(toolName: string, text: string): boolean {
	const name = toolName.toLowerCase();
	if (name === "bash" || name === "powershell" || name === "codemode" || name === "grep" || name === "find") return false;
	if (isCoreTool(name)) return true;
	return looksLikePath(text);
}

/**
 * 一次工具调用的目标；没有可用目标时返回 undefined（标题与正文都不追加目标）。
 *
 * web 工具显式返回 undefined：`site:… lang:…` 这类 query 和 URL 可能很长，
 * 它们仍在第二行 `⎿`，不进标题（见契约三、3）。
 */
export function toolTarget(toolName: string, args: unknown): ToolTarget | undefined {
	const name = toolName.toLowerCase();
	if (name === "web_search" || name === "web_fetch") return undefined;

	const fromField = (fields: readonly string[], kind: TargetKind): ToolTarget | undefined => {
		const raw = pickString(args, fields);
		if (raw === undefined) return undefined;
		const text = cleanValue(raw);
		return text === "" ? undefined : { kind, text };
	};

	if (name === "bash" || name === "powershell") return fromField(COMMAND_FIELDS, "text");
	if (name === "codemode") return fromField(["code"] as const, "text");
	if (name === "grep" || name === "find") return fromField(PATTERN_FIELDS, "text");
	if (isCoreTool(name)) return fromField(PATH_FIELDS, "path");

	// 未知工具（MCP / 其它扩展）：首个非空字符串参数；像路径就按路径排版。
	const raw = firstStringArg(args);
	if (raw === undefined) return undefined;
	const text = cleanValue(raw);
	if (text === "") return undefined;
	return { kind: looksLikePath(text) ? "path" : "text", text };
}

/**
 * 目标按宽度排版：
 *   - 路径 → home 缩写 + 长路径从左侧省略、保住末尾文件名；
 *   - 自由文本 → 折叠空白（含换行）+ 超宽从右侧截断、保住开头的动词；
 *   - `budget <= 0` → undefined（调用方据此把目标整个去掉）。
 *
 * 返回值保证 `visibleWidth(result) <= budget`。
 */
export function targetText(target: ToolTarget, budget: number): string | undefined {
	if (budget <= 0) return undefined;
	if (target.kind === "path") {
		// 路径显示的唯一出处（home 缩写 + 从左侧砍、保住末尾）复用 `path-text.ts`；
		// 它自己的兜底分支走 pi 的 `truncateToWidth`（会插复位序列），这里剥掉。
		return stripAnsi(shortenPathLine(shortenHome(target.text), budget));
	}
	const collapsed = target.text.replace(/\s+/gu, " ").trim();
	if (collapsed === "") return undefined;
	if (visibleWidth(collapsed) <= budget) return collapsed;
	return stripAnsi(truncateToWidth(collapsed, budget, "…"));
}
