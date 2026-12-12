/**
 * 技能 / 扩展 / MCP 面板（`alt+r`）的纯逻辑与渲染。
 *
 * 数据来自三处：按 cwd 的技能扫描（名字、是否启用、描述体量）、当前分支里的
 * `<skill>` 块（已载技能及其正文体量）、以及工具全量清单（按来源归因扩展 / MCP）。
 * 这里只做「模型 → 行」，不碰 pi 运行时，方便单测。
 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { ACCENT_GREEN, fg24, MUTED, RESET_FG } from "./theme.ts";
import { formatTokens } from "./text.ts";

export type ResourceSkillState = "loaded" | "enabled" | "disabled";

/** 一条技能的输入：扫描清单条目（`descriptionChars` 缺省按 0）。 */
export interface ResourceSkillInput {
	name: string;
	enabled: boolean;
	descriptionChars?: number;
}

/** 工具清单里我们需要的字段（`pi.getAllTools()` 的子集）。 */
export interface ResourceToolLike {
	name: string;
	description?: string;
	parameters?: unknown;
	outputSchema?: unknown;
	sourceInfo?: { source?: string; path?: string };
	namespace?: unknown;
}

export interface ResourcePanelInput {
	skills: readonly ResourceSkillInput[];
	/** 已载技能的正文体量（字符）：name → `<skill>` 块长度。 */
	loadedChars: ReadonlyMap<string, number>;
	/** 已启用的扩展名（扫描口径）。 */
	extensionNames: readonly string[];
	/** 已连接的 MCP server 名。 */
	mcpNames: readonly string[];
	/** 工具全量清单；调用方拿不到时传空数组并把 `toolsKnown` 置 false。 */
	tools: readonly ResourceToolLike[];
	toolsKnown: boolean;
}

export interface ResourceSkillRow {
	name: string;
	/** 估算 token；`undefined` = 不显示大小（未启用，正文没进上下文）。 */
	sizeTokens?: number;
}

export interface ResourceExtraRow {
	name: string;
	toolCount?: number;
	sizeTokens?: number;
}

export interface ResourcePanelModel {
	counts: { total: number; loaded: number; enabled: number; disabled: number };
	loaded: ResourceSkillRow[];
	enabled: ResourceSkillRow[];
	disabled: ResourceSkillRow[];
	extensions: ResourceExtraRow[];
	mcp: ResourceExtraRow[];
}

const charsToTokens = (chars: number): number => Math.round(chars / 4);

/** 从分支条目里收集「已载技能 → `<skill>` 块字符数」。 */
export function collectLoadedSkillChars(entries: readonly unknown[]): Map<string, number> {
	const map = new Map<string, number>();
	const blockRe = /<skill\s+name="([^"]+)"[^>]*>[\s\S]*?<\/skill>/g;
	for (const entry of entries) {
		const message = (entry as { message?: { role?: string; content?: unknown } }).message;
		if (!message || message.role !== "user") continue;
		const texts: string[] = [];
		if (typeof message.content === "string") texts.push(message.content);
		else if (Array.isArray(message.content)) {
			for (const block of message.content) {
				const text = (block as { text?: unknown }).text;
				if (typeof text === "string") texts.push(text);
			}
		}
		for (const text of texts) {
			blockRe.lastIndex = 0;
			let match: RegExpExecArray | null;
			while ((match = blockRe.exec(text)) !== null) {
				const name = match[1];
				if (!name) continue;
				map.set(name, (map.get(name) ?? 0) + match[0].length);
			}
		}
	}
	return map;
}

interface ToolAgg {
	count: number;
	chars: number;
}

const toolDeclChars = (tool: ResourceToolLike): number =>
	JSON.stringify({
		description: tool.description ?? "",
		parameters: tool.parameters ?? null,
		outputSchema: tool.outputSchema ?? null,
	}).length;

const pathBasename = (path: string): string => {
	const file = path.split(/[\\/]/).pop() ?? path;
	return file.replace(/\.(?:ts|js|mts|cts)$/, "");
};
/** 扩展名在扫描里是 basename（含 `.ts`）；比较时两边都归一化掉扩展名。 */
const normalizeExt = (name: string): string => name.replace(/\.(?:ts|js|mts|cts)$/, "");

function aggregateTools(tools: readonly ResourceToolLike[]): {
	byExtension: Map<string, ToolAgg>;
	byServer: Map<string, ToolAgg>;
} {
	const byExtension = new Map<string, ToolAgg>();
	const byServer = new Map<string, ToolAgg>();
	for (const tool of tools) {
		const chars = toolDeclChars(tool);
		const name = tool.name ?? "";
		if (name.startsWith("mcp__")) {
			const server = name.split("__")[1] ?? name;
			const agg = byServer.get(server) ?? { count: 0, chars: 0 };
			agg.count += 1;
			agg.chars += chars;
			byServer.set(server, agg);
			continue;
		}
		const source = tool.sourceInfo;
		if (source?.source !== "extension") continue;
		const ext = normalizeExt(pathBasename(source.path ?? ""));
		if (!ext) continue;
		const agg = byExtension.get(ext) ?? { count: 0, chars: 0 };
		agg.count += 1;
		agg.chars += chars;
		byExtension.set(ext, agg);
	}
	return { byExtension, byServer };
}

/** 组装面板模型：技能三组全列、扩展与 MCP 汇总。 */
export function buildResourcesPanelModel(input: ResourcePanelInput): ResourcePanelModel {
	const loadedChars = input.loadedChars;
	const seen = new Set<string>();
	const loaded: ResourceSkillRow[] = [];
	const enabled: ResourceSkillRow[] = [];
	const disabled: ResourceSkillRow[] = [];

	const byName = [...input.skills].sort((a, b) => a.name.localeCompare(b.name));
	for (const skill of byName) {
		seen.add(skill.name);
		if (loadedChars.has(skill.name)) {
			loaded.push({ name: skill.name, sizeTokens: charsToTokens(loadedChars.get(skill.name) ?? 0) });
		} else if (skill.enabled) {
			enabled.push({ name: skill.name, sizeTokens: charsToTokens(skill.descriptionChars ?? 0) });
		} else {
			disabled.push({ name: skill.name });
		}
	}
	// 清单外却被 `/skill:name` 显式加载过的技能：补在已载组末尾，体量按块长算。
	for (const name of [...loadedChars.keys()].sort((a, b) => a.localeCompare(b))) {
		if (seen.has(name)) continue;
		loaded.push({ name, sizeTokens: charsToTokens(loadedChars.get(name) ?? 0) });
	}
	const { byExtension, byServer } = aggregateTools(input.tools);
	const extensions: ResourceExtraRow[] = [...input.extensionNames]
		.sort((a, b) => a.localeCompare(b))
		.map((name) => {
			const agg = byExtension.get(normalizeExt(name));
			if (!input.toolsKnown || agg === undefined || agg.count === 0) return { name };
			return { name, toolCount: agg.count, sizeTokens: charsToTokens(agg.chars) };
		});

	const serverNames = new Set<string>([...input.mcpNames, ...byServer.keys()]);
	const mcp: ResourceExtraRow[] = [...serverNames].sort((a, b) => a.localeCompare(b)).map((name) => {
		if (!input.toolsKnown) return { name };
		const agg = byServer.get(name);
		return {
			name,
			toolCount: agg?.count ?? 0,
			sizeTokens: charsToTokens(agg?.chars ?? 0),
		};
	});

	const sortRows = (rows: ResourceSkillRow[]) => rows.sort((a, b) => a.name.localeCompare(b.name));
	sortRows(loaded);
	sortRows(enabled);
	sortRows(disabled);

	return {
		counts: {
			total: loaded.length + enabled.length + disabled.length,
			loaded: loaded.length,
			enabled: enabled.length,
			disabled: disabled.length,
		},
		loaded,
		enabled,
		disabled,
		extensions,
		mcp,
	};
}

/** 把一组文本项按宽度换行：首行带前缀，续行用等宽缩进。 */
function wrapItems(items: readonly string[], firstIndent: string, contIndent: string, width: number): string[] {
	const lines: string[] = [];
	let current = firstIndent;
	let empty = true;
	const maxWidth = Math.max(firstIndent.length + 2, width);
	for (const rawItem of items) {
		const indent = empty ? firstIndent : contIndent;
		const avail = Math.max(1, maxWidth - visibleWidth(indent) - 2);
		const item = visibleWidth(rawItem) > avail ? truncateToWidth(rawItem, avail, "…") : rawItem;
		const candidate = empty ? `${current}${item}` : `${current}  ${item}`;
		if (!empty && candidate.length > maxWidth) {
			lines.push(current);
			current = `${contIndent}${item}`;
		} else {
			current = candidate;
		}
		empty = false;
	}
	lines.push(empty ? `${firstIndent}--` : current);
	return lines;
}

/** 渲染成行（不含浮层边框）。 */
export function renderResourcesPanelLines(model: ResourcePanelModel, width: number, theme: Theme): string[] {
	const lines: string[] = [];
	const { counts } = model;
	lines.push(
		`技能 ${counts.total} · 已载 ${counts.loaded} · 启用 ${counts.enabled} · 未启用 ${counts.disabled}`,
	);

	const groupLine = (label: string, rows: readonly ResourceSkillRow[], colorize: (text: string) => string) => {
		if (rows.length === 0) return;
		const pad = " ".repeat(Math.max(0, 8 - label.length));
		const items = rows.map((row) => {
			const text = row.sizeTokens === undefined ? row.name : `${row.name} ${formatTokens(row.sizeTokens)}`;
			return colorize(text);
		});
		lines.push(...wrapItems(items, `  ${label}${pad}`, " ".repeat(10), width));
	};
	const plain = (text: string) => text;
	groupLine("已载", model.loaded, (text) => fg24(ACCENT_GREEN, text));
	groupLine("启用", model.enabled, plain);
	groupLine("未启用", model.disabled, (text) => `${MUTED}${text}${RESET_FG}`);

	lines.push("");
	const extItems = model.extensions.map((row) =>
		row.toolCount && row.toolCount > 0
			? `${row.name} · ${row.toolCount} 工具 · ${formatTokens(row.sizeTokens ?? 0)}`
			: row.name,
	);
	const extPad = " ".repeat(Math.max(0, 7 - `扩展 ${model.extensions.length}`.length));
	lines.push(...wrapItems(extItems, `扩展 ${model.extensions.length}${extPad}`, " ".repeat(11), width));
	const mcpItems =
		model.mcp.length === 0
			? ["--"]
			: model.mcp.map((row) =>
					row.toolCount === undefined
						? row.name
						: `${row.name} · ${row.toolCount} 工具 · ${formatTokens(row.sizeTokens ?? 0)}`,
				);
	const mcpPad = " ".repeat(Math.max(0, 7 - `MCP ${model.mcp.length}`.length));
	lines.push(...wrapItems(mcpItems, `MCP ${model.mcp.length}${mcpPad}`, " ".repeat(11), width));

	return lines;
}
