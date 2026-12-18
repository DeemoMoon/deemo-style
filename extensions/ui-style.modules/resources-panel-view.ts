/** Alt+R 的分支用量与当前资源：只消费宿主可核实的证据。 */
import { createHash } from "node:crypto";
import { parseSkillBlock, type Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { isRecord } from "./pi-shapes.ts";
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

export interface McpToolSource {
	server: string;
	member: string;
}

interface CallCount {
	name: string;
	count: number;
}

interface ResourcePanelModel {
	tools?: CallCount[];
	mcp?: { server: string; tools: CallCount[] }[];
	loaded?: string[];
	enabled?: string[];
	extensions: string[];
}

const byName = (a: string, b: string): number => a.localeCompare(b);
const xmlNames: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function enabledSkills(prompt: string): Set<string> {
	const names = new Set<string>();
	for (const section of prompt.matchAll(/<available_skills>([\s\S]*?)<\/available_skills>/g)) {
		for (const entry of (section[1] ?? "").matchAll(/<skill>\s*<name>([^<>]+)<\/name>\s*<description>[\s\S]+?<\/description>\s*<location>[^<>]+<\/location>\s*<\/skill>/g)) {
			const name = oneLine((entry[1] ?? "").replace(/&(amp|lt|gt|quot|apos);/g, (entity, key: string) => xmlNames[key] ?? entity));
			if (name) names.add(name);
		}
	}
	return names;
}

function userSkill(text: unknown): string | undefined {
	const content = typeof text === "string" ? text : Array.isArray(text)
		? text.flatMap((part) => isRecord(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : []).join("\n")
		: "";
	return parseSkillBlock(content)?.name;
}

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
		if (message.role === "user") {
			const name = oneLine(userSkill(message.content) ?? "");
			if (name) loaded.add(name);
		}
		if (message.role !== "toolResult" || typeof message.toolName !== "string"
			|| typeof message.toolCallId !== "string" || !message.toolCallId) continue;
		countCall(message.toolName, message.details);
		if (message.toolName === "codemode") for (const name of codemodeChildren(message)) countCall(name);
	}
	const enabled = systemPrompt === undefined ? undefined : enabledSkills(systemPrompt);
	for (const name of loaded) enabled?.delete(name);
	return {
		tools: entries && sortedCalls(tools),
		mcp: entries && [...mcp].sort(([a], [b]) => byName(a, b)).map(([server, counts]) => ({ server, tools: sortedCalls(counts) })),
		loaded: entries && [...loaded].sort(byName),
		enabled: enabled && [...enabled].sort(byName),
		extensions: [...new Set(extensions.map(oneLine).filter(Boolean))].sort(byName),
	};
}

function callLines(calls: readonly CallCount[], indent: string, width: number): string[] {
	if (!calls.length) return [];
	let nameWidth = 0;
	let countWidth = 0;
	for (const { name, count } of calls) {
		nameWidth = Math.max(nameWidth, visibleWidth(name));
		countWidth = Math.max(countWidth, String(count).length + 1);
	}
	const names = Math.min(nameWidth, width - indent.length - countWidth - 2);
	return calls.map(({ name, count }) => {
		const suffix = `×${count}`.padStart(countWidth);
		if (names < 1) return truncateToWidth(suffix.trimStart(), width, "…");
		const fitted = truncateToWidth(name, names, "…");
		return `${indent}${fitted}${" ".repeat(names - visibleWidth(fitted) + 2)}${suffix}`;
	});
}

export function renderResourcesPanelLines(model: ResourcePanelModel, width: number, theme: Theme): string[] {
	const { tools, mcp, loaded, enabled, extensions } = model;
	const count = (list: readonly unknown[] | undefined) => list?.length ?? "--";
	const lines = [
		`工具 ${count(tools)}`,
		...callLines(tools ?? [], "  ", width),
		"技能",
		`  已载 ${count(loaded)}`,
		...(loaded ?? []).map((name) => fg24(PALETTE_OK, `    ${name}`)),
		`  启用 ${count(enabled)}`,
		...(enabled ?? []).map((name) => `    ${name}`),
		extensions.length ? "扩展" : "扩展 未知",
		...(extensions.length ? [`  ${theme.fg("muted", "完整名单未知")} · 已核实 ${extensions.length}`, ...extensions.map((name) => `  ${name}`)] : []),
		`MCP ${count(mcp)}`,
		...(mcp ?? []).flatMap(({ server, tools }) => [`  ${server}`, ...callLines(tools, "    ", width)]),
	];
	return ["", ...lines.flatMap((line) => [truncateToWidth(line, width, "…"), ""])];
}
