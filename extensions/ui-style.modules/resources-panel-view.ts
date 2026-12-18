/** Alt+R 的分支用量与当前资源：只消费宿主可核实的证据。 */
import { createHash } from "node:crypto";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { isRecord } from "./pi-shapes.ts";
import type { McpToolSource } from "./resources-evidence.ts";
import { advertisedSkillNames, loadedSkillName } from "./skill-status.ts";
import { fitToWidth } from "./text.ts";
import { oneLine } from "./text-preview.ts";
import { fg24, PALETTE_OK } from "./theme.ts";

interface ResourcePanelInput {
	entries: readonly unknown[] | undefined;
	systemPrompt: string | undefined;
	/** 仅列能从当前运行时核实的扩展，不能当作完整名单。 */
	extensions: readonly string[];
	/** `null` 表示当前注册来源不是 Pi 的 MCP 加载器；缺项才用历史结果证据。 */
	mcpSources?: ReadonlyMap<string, McpToolSource | null>;
}

interface CallCount {
	name: string;
	count: number;
}

interface ResourcePanelModel {
	tools?: CallCount[];
	mcp?: { server: string; tools: CallCount[] }[];
	skills?: { name: string; loaded: boolean }[];
	extensions: string[];
}

const byName = (a: string, b: string): number => a.localeCompare(b);

function codemodeChildren(message: Record<string, unknown>): Iterable<string> {
	const parent = message.toolCallId;
	if (typeof parent !== "string" || !parent) return [];
	const counted = new Map<string, string>();
	// 宿主记录为主；Codemode 结果可补有真实子工具 ID 的条目。进度占位和 models.* 不是子工具结果。
	for (const record of [message.nestedCalls, message.details]) {
		if (!isRecord(record) || !Array.isArray(record.calls)) continue;
		for (const call of record.calls) {
			if (!isRecord(call) || typeof call.id !== "string" || typeof call.name !== "string"
				|| !call.id.startsWith(`${parent}/`) || !/^\d+$/.test(call.id.slice(parent.length + 1))
				|| (call.status !== "ok" && call.status !== "error" && call.status !== "cancelled")
				|| counted.has(call.id)) continue;
			counted.set(call.id, call.name);
		}
	}
	return counted.values();
}

function sortedCalls(counts: ReadonlyMap<string, number>): CallCount[] {
	return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || byName(a.name, b.name));
}

/** 历史顶层 MCP 结果保留原服务/工具名，必须与 Pi 实际生成的调用名相符。 */
function recordedMcpSource(name: string, details: unknown): McpToolSource | undefined {
	if (!isRecord(details) || typeof details.server !== "string" || typeof details.tool !== "string"
		|| !details.server.trim() || !details.tool.trim()) return undefined;
	const { server, tool } = details;
	const prefix = `mcp__${server}__`.replace(/[^A-Za-z0-9_]/g, "_");
	const plain = prefix + tool.replace(/[^A-Za-z0-9_]/g, "_");
	if (plain !== name) {
		if (name.length > 64 || !/^mcp__[A-Za-z0-9_]+_[a-f0-9]{8}$/.test(name)) return undefined;
		// Pi 在超长或重名冲突时用前 55 列和由原名生成的 8 位哈希。
		const hash = createHash("sha256").update(`${server}\0${tool}`).digest("hex").slice(0, 8);
		if (name !== `${plain.slice(0, 55)}_${hash}`) return undefined;
	}
	return { server, member: name.startsWith(prefix) ? name.slice(prefix.length) : tool };
}

export function buildResourcesPanelModel({ entries, systemPrompt, extensions, mcpSources }: ResourcePanelInput): ResourcePanelModel {
	const tools = new Map<string, number>();
	const mcp = new Map<string, Map<string, number>>();
	const loaded = new Set<string>();
	const countCall = (rawName: string, details?: unknown): void => {
		const name = oneLine(rawName);
		if (!name) return;
		const registeredSource = mcpSources?.get(rawName);
		const source = registeredSource === undefined ? recordedMcpSource(rawName, details) : registeredSource;
		if (source) {
			const { server, member } = source;
			const counts = mcp.get(server) ?? new Map<string, number>();
			counts.set(member, (counts.get(member) ?? 0) + 1);
			mcp.set(server, counts);
		} else {
			tools.set(name, (tools.get(name) ?? 0) + 1);
		}
	};
	for (const entry of entries ?? []) {
		if (!isRecord(entry) || entry.type !== "message" || !isRecord(entry.message)) continue;
		const message = entry.message;
		const skill = loadedSkillName(entry);
		if (skill) loaded.add(skill);
		if (message.role !== "toolResult" || typeof message.toolName !== "string"
			|| typeof message.toolCallId !== "string" || !message.toolCallId) continue;
		countCall(message.toolName, message.details);
		if (message.toolName === "codemode") for (const name of codemodeChildren(message)) countCall(name);
	}
	const advertised = advertisedSkillNames(systemPrompt);
	const skillNames = new Set<string>(advertised ?? []);
	for (const name of loaded) skillNames.add(name);
	const skillsKnown = advertised !== undefined || entries !== undefined;
	return {
		tools: entries && sortedCalls(tools),
		mcp: entries && [...mcp].sort(([a], [b]) => byName(a, b)).map(([server, counts]) => ({ server, tools: sortedCalls(counts) })),
		skills: skillsKnown ? [...skillNames].sort(byName).map((name) => ({ name, loaded: loaded.has(name) })) : undefined,
		extensions: [...new Set(extensions.map(oneLine).filter(Boolean))].sort(byName),
	};
}

const CELL_GAP = "  ";
const MIN_CELL_WIDTH = 16;
const MIN_INNER = 60;
const MAX_INNER = 88;
const SIDE_PAD = 2;

/** 短列只占实际内容宽，省下的空间给长列；不按弹窗宽硬撑满。 */
function columnWidths(wants: readonly number[], budget: number): number[] {
	const needs = wants.map((width, column) => ({ width, column })).sort((a, b) => a.width - b.width);
	const widths: number[] = [];
	for (const [i, { width, column }] of needs.entries()) {
		const limit = Math.min(width, Math.floor(budget / (needs.length - i)));
		widths[column] = limit;
		budget -= limit;
	}
	return widths;
}

/** 按行填列：每列宽取该列最长单元格，列间固定两空格；短项在列内补位，不拉伸。 */
function gridRows<T>(
	items: readonly T[],
	width: number,
	renderColumn: (items: readonly T[], cellWidth: number) => string[],
): string[] {
	if (!items.length) return [];
	const columns = Math.max(1, Math.min(items.length, 3,
		Math.floor((width + CELL_GAP.length) / (MIN_CELL_WIDTH + CELL_GAP.length))));
	const budget = width - CELL_GAP.length * (columns - 1);
	const groups = Array.from({ length: columns }, (_, column) => items.filter((_, i) => i % columns === column));
	const widest = (lines: readonly string[]) => lines.reduce((max, text) => Math.max(max, visibleWidth(text)), 0);
	const natural = groups.map((group) => renderColumn(group, budget));
	const wants = natural.map(widest);
	const widths = columnWidths(wants, budget);
	const cells = groups.map((group, i) => widths[i]! < wants[i]! ? renderColumn(group, widths[i]!) : natural[i]!);
	const rows: string[] = [];
	for (let i = 0; i < cells[0]!.length; i += 1) {
		const row = cells.flatMap((column, index) => column[i] === undefined ? [] : [{ text: column[i]!, column: index }]);
		rows.push(row.map((cell) => fitToWidth(cell.text, widths[cell.column]!)).join(CELL_GAP));
	}
	return rows;
}

function callColumn(calls: readonly CallCount[], width: number): string[] {
	return calls.map(({ name, count }) => {
		const suffix = `×${count}`;
		const nameBudget = width - visibleWidth(suffix) - 1;
		if (nameBudget < 1) return truncateToWidth(suffix, width, "…");
		return `${truncateToWidth(name, nameBudget, "…")} ${suffix}`;
	});
}

interface ResourceLine {
	text: string;
}

function resourcesLines(model: ResourcePanelModel, width: number, theme: Theme): ResourceLine[] {
	const { tools, mcp, skills, extensions } = model;
	const count = (list: readonly unknown[] | undefined) => list?.length ?? "--";
	const heading = (text: string): ResourceLine => ({ text });
	const items = (lines: string[], indent = "  "): ResourceLine[] => lines.map((text) => ({ text: `${indent}${text}` }));
	const itemWidth = Math.max(1, width - 2);
	const mcpItemWidth = Math.max(1, width - 4);
	const skillRows = gridRows(skills ?? [], itemWidth, (column, cellWidth) => column.map(({ name, loaded }) => {
		const text = truncateToWidth(name, cellWidth, "…");
		return loaded ? fg24(PALETTE_OK, text) : text;
	}));
	const extensionRows = gridRows(extensions, itemWidth, (column, cellWidth) => column.map((name) => truncateToWidth(name, cellWidth, "…")));
	return [
		heading(`工具 ${count(tools)}`),
		...items(gridRows(tools ?? [], itemWidth, callColumn)),
		heading(`技能 ${count(skills)}`),
		...items(skillRows),
		heading(extensions.length ? "扩展" : "扩展 未知"),
		...(extensions.length ? [heading(`  ${theme.fg("muted", "完整名单未知")} · 已核实 ${extensions.length}`), ...items(extensionRows)] : []),
		heading(`MCP ${count(mcp)}`),
		...(mcp ?? []).flatMap(({ server, tools }) => [heading(`  ${server}`), ...items(gridRows(tools, mcpItemWidth, callColumn), "    ")]),
	];
}

/** 从实际三列内容量宽，不用单项最长行乘倍数。 */
export function resourcesInnerWidth(model: ResourcePanelModel, theme: Theme): number {
	const content = resourcesLines(model, MAX_INNER - SIDE_PAD * 2, theme);
	const widest = content.reduce((max, { text }) => Math.max(max, visibleWidth(text)), 0);
	return Math.min(MAX_INNER, Math.max(MIN_INNER, widest + SIDE_PAD * 2));
}

export function renderResourcesPanelLines(model: ResourcePanelModel, width: number, theme: Theme): string[] {
	const contentWidth = Math.max(1, width - SIDE_PAD * 2);
	const lines = resourcesLines(model, contentWidth, theme);
	return ["", ...lines.flatMap(({ text }) => {
		const fitted = truncateToWidth(text, contentWidth, "…");
		return [fitToWidth(" ".repeat(SIDE_PAD) + fitted, width), ""];
	})];
}
