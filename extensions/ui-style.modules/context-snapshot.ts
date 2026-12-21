/**
 * 发送前 provider 请求快照的分类与估算。
 *
 * 这是 `/context` 的数据层：只读取已经交给 Pi provider 的载荷，不访问网络、
 * 不落盘，也不补写未发送的本地资源。估算遵循 Magpie 的字符口径，拿到服务商
 * 实报输入后再校准；校准是按比例分配，不是逐类实测。
 */
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
	CONTEXT_CATEGORY_LABELS,
	CONTEXT_CATEGORY_ORDER,
	type ContextCategoryKey,
} from "./context-contract.ts";
import { HOME } from "./path-text.ts";
import { isRecord } from "./pi-shapes.ts";

export interface SnapshotItem {
	label: string;
	tokens: number;
	unknown?: boolean;
}

export interface SnapshotCategory {
	key: ContextCategoryKey;
	label: string;
	tokens: number;
	items: SnapshotItem[];
	unknown?: boolean;
}

export interface ContextSnapshot {
	categories: SnapshotCategory[];
	estimatedTokens: number;
	countedInput?: number;
	calibrated: boolean;
	partial?: boolean;
}

export interface SnapshotOptions {
	api?: string;
	model?: string;
	cwd?: string;
	toolSnippets?: Record<string, string>;
	toolGuidelines?: Record<string, readonly string[]>;
	extensionSections?: readonly string[];
}

const KNOWN_SYSTEM_SECTIONS = new Set([
	"preamble",
	"tools",
	"rules",
	"docs",
	"project_context",
	"skills",
	"model",
	"cwd",
	"addendum",
]);

const READ_TOOLS = new Set(["Read", "read", "read_file", "ReadFile", "view", "View", "NotebookRead", "readFile", "open_file", "cat"]);
const SHELL_TOOLS = new Set(["bash", "Bash", "shell", "exec_command", "run_command", "powershell", "PowerShell"]);
const READ_COMMANDS = new Set(["cat", "head", "tail", "nl", "bat", "less", "more"]);

type JsonRecord = Record<string, unknown>;

function asString(value: unknown): string {
	return typeof value === "string" ? value : "";
}

/** Magpie `tokensOf` 的 JS 版本：ASCII 4 字符/token，其余 1 字符/token。 */
export function tokensOf(text: string): number {
	if (!text) return 0;
	let ascii = 0;
	let other = 0;
	for (const char of text) {
		if ((char.codePointAt(0) ?? 0) < 128) ascii += 1;
		else other += 1;
	}
	return Math.ceil(ascii / 4) + other;
}

function removeFirst(text: string, target: string): string {
	if (!target) return text;
	const at = text.indexOf(target);
	return at < 0 ? text : text.slice(0, at) + text.slice(at + target.length);
}

function replaceFirst(text: string, target: string, replacement: string): string {
	if (!target) return text;
	const at = text.indexOf(target);
	return at < 0 ? text : text.slice(0, at) + replacement + text.slice(at + target.length);
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function imageTokensFor(model: string | undefined): number | undefined {
	const id = (model ?? "").toLowerCase();
	if (!id) return undefined;
	if (id.includes("claude")) return 1600;
	if (id.includes("gpt") || id.includes("openai")) return 765;
	if (id.includes("gemini")) return 258;
	return undefined;
}

class SnapshotBuilder {
	private readonly items = new Map<ContextCategoryKey, Map<string, SnapshotItem>>();
	private images = 0;
	private readonly imageTokens: number | undefined;

	constructor(model: string | undefined) {
		this.imageTokens = imageTokensFor(model);
	}

	add(key: ContextCategoryKey, label: string, tokens: number, unknown = false): void {
		if (!label) return;
		const safe = Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0;
		if (safe === 0 && !unknown) return;
		let map = this.items.get(key);
		if (!map) {
			map = new Map();
			this.items.set(key, map);
		}
		const previous = map.get(label);
		if (previous) {
			previous.tokens += safe;
			previous.unknown = previous.unknown || unknown;
		} else {
			map.set(label, { label, tokens: safe, ...(unknown ? { unknown: true } : {}) });
		}
	}

	addImages(count: number): void {
		this.images += Math.max(0, count);
	}

	finish(): ContextSnapshot {
		if (this.images > 0) {
			const label = `图片 ×${this.images}`;
			if (this.imageTokens === undefined) this.add("files", label, 0, true);
			else this.add("files", label, this.images * this.imageTokens);
		}
		const categories: SnapshotCategory[] = CONTEXT_CATEGORY_ORDER.map((key) => {
			const entries = [...(this.items.get(key)?.values() ?? [])]
				.sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label));
			return {
				key,
				label: CONTEXT_CATEGORY_LABELS[key],
				tokens: entries.reduce((sum, item) => sum + item.tokens, 0),
				items: entries,
				...(entries.some((item) => item.unknown) ? { unknown: true } : {}),
			};
		});
		return {
			categories,
			estimatedTokens: categories.reduce((sum, category) => sum + category.tokens, 0),
			calibrated: false,
		};
	}
}

function contentText(content: unknown): { text: string; images: number; thinking: string } {
	if (typeof content === "string") return { text: content, images: 0, thinking: "" };
	if (!Array.isArray(content)) return { text: "", images: 0, thinking: "" };
	let text = "";
	let thinking = "";
	let images = 0;
	for (const block of content) {
		if (!isRecord(block)) continue;
		const type = asString(block.type);
		if (type === "text" || type === "input_text" || type === "output_text" || type === "summary_text") {
			text += asString(block.text);
		} else if (type === "thinking" || type === "reasoning" || type === "reasoning_text") {
			thinking += asString(block.thinking) || asString(block.text);
		} else if (type === "image" || type === "image_url" || type === "input_image" || type === "output_image") {
			images += 1;
		}
	}
	return { text, images, thinking };
}

function isSummaryText(text: string): "压缩摘要" | "分支摘要" | undefined {
	const trimmed = text.trimStart();
	if (trimmed.startsWith("The conversation history before this point was compacted into the following summary:")) return "压缩摘要";
	if (trimmed.startsWith("The following is a summary of a branch that this conversation came back from:")) return "分支摘要";
	return undefined;
}

function addText(builder: SnapshotBuilder, role: string, text: string): void {
	if (!text) return;
	const summary = isSummaryText(text);
	if (summary) {
		builder.add("other", summary, tokensOf(text));
		return;
	}
	if (role === "user") builder.add("messages", "用户消息", tokensOf(text));
	else if (role === "assistant") builder.add("messages", "助手回复", tokensOf(text));
	else builder.add("other", "其他消息", tokensOf(text));
}

function addImages(builder: SnapshotBuilder, count: number): void {
	if (count > 0) builder.addImages(count);
}

function argsObject(argsText: string): JsonRecord | undefined {
	try {
		const parsed: unknown = JSON.parse(argsText);
		return isRecord(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

function pathFromArgs(argsText: string): string | undefined {
	const args = argsObject(argsText);
	if (!args) return undefined;
	for (const key of ["path", "file_path", "filePath", "filename", "file"]) {
		const value = args[key];
		if (typeof value === "string" && value.trim()) return value;
	}
	return undefined;
}

function shellCommandFromArgs(argsText: string): string | undefined {
	const args = argsObject(argsText);
	if (!args) return undefined;
	const value = args.command ?? args.cmd;
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value.map((part) => String(part)).join(" ");
	return undefined;
}

function pureReadPath(command: string): string | undefined {
	const trimmed = command.trim();
	if (!trimmed || /[;&|>`]|\$\(/.test(trimmed)) return undefined;
	const parts = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map((part) => part.replace(/^["']|["']$/g, ""));
	if (!parts || parts.length < 2) return undefined;
	const [first, ...rest] = parts;
	let args = rest;
	if (first === "sed") {
		if (!args.includes("-n")) return undefined;
		args = args.filter((arg) => arg !== "-n");
	} else if (!READ_COMMANDS.has(first)) {
		return undefined;
	}
	const path = args.find((arg) => !arg.startsWith("-") && !/^\d+(?:,\d+)?p?$/.test(arg));
	return path || undefined;
}

function classifyToolResult(builder: SnapshotBuilder, name: string, argsText: string, text: string, images: number): void {
	addImages(builder, images);
	const tool = name || "tool";
	let path: string | undefined;
	if (READ_TOOLS.has(tool)) path = pathFromArgs(argsText);
	else if (SHELL_TOOLS.has(tool)) {
		const command = shellCommandFromArgs(argsText);
		if (command) path = pureReadPath(command);
	}
	if (path) {
		if (text) builder.add("files", path, tokensOf(text));
		return;
	}
	if (text) builder.add("toolResults", `${tool} 结果`, tokensOf(text));
}

type ToolCalls = Map<string, { name: string; argsText: string }>;

function addToolCall(builder: SnapshotBuilder, calls: ToolCalls, id: string, name: string, argsText: string): void {
	if (!name) return;
	builder.add("toolResults", `${name} 调用`, tokensOf(name) + tokensOf(argsText));
	if (id) calls.set(id, { name, argsText });
}

function addToolResult(builder: SnapshotBuilder, calls: ToolCalls, id: string, fallbackName: string, content: ReturnType<typeof contentText>): void {
	const call = calls.get(id);
	classifyToolResult(builder, call?.name ?? fallbackName, call?.argsText ?? "", content.text, content.images);
}

function addMessageContent(builder: SnapshotBuilder, role: string, content: ReturnType<typeof contentText>): void {
	addText(builder, role, content.text);
	if (content.thinking) builder.add("messages", "思考内容", tokensOf(content.thinking));
	addImages(builder, content.images);
}

function addToolDefinition(builder: SnapshotBuilder, name: string, description: string, inputStructure: unknown): void {
	if (!name) return;
	const tokens = tokensOf(name) + tokensOf(description) + (inputStructure === undefined ? 0 : tokensOf(JSON.stringify(inputStructure)));
	builder.add("tools", name, tokens);
}

function parseTools(builder: SnapshotBuilder, tools: unknown, names = new Set<string>()): Set<string> {
	if (!Array.isArray(tools)) return names;
	for (const entry of tools) {
		if (!isRecord(entry)) continue;
		const fn = isRecord(entry.function) ? entry.function : entry;
		const name = asString(fn.name) || asString(entry.name);
		if (!name) continue;
		const description = asString(fn.description) || asString(entry.description);
		const inputStructure = fn.parameters ?? fn.input_schema ?? entry.parameters ?? entry.input_schema
			?? (fn.type === "custom" ? fn.format : undefined);
		addToolDefinition(builder, name, description, inputStructure);
		names.add(name);
	}
	return names;
}

function sameOrInside(parent: string, child: string): boolean {
	const rel = relative(parent, child);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function agentDirPath(): string {
	const fromEnv = process.env.PI_CODING_AGENT_DIR?.trim();
	if (!fromEnv) return resolve(HOME, ".pi", "agent");
	if (fromEnv === "~") return resolve(HOME);
	if (fromEnv.startsWith("~/") || fromEnv.startsWith("~\\")) return resolve(HOME, fromEnv.slice(2));
	return resolve(fromEnv);
}

function instructionPath(path: string, cwd: string | undefined): string {
	return isAbsolute(path) ? resolve(path) : resolve(cwd ?? process.cwd(), path);
}

function parseSystem(builder: SnapshotBuilder, texts: readonly string[], options: SnapshotOptions, toolNames: Set<string>): void {
	let system = texts.filter((text) => text.length > 0).join("\n\n");
	if (!system) return;

	// 项目/用户 AGENTS.md：只把文件正文归入提示词，Pi 的标题和标签留在系统提示词。
	const agentDir = agentDirPath();
	const projectPattern = /<project_instructions\b[^>]*\bpath="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/project_instructions>/g;
	for (const match of [...system.matchAll(projectPattern)]) {
		const path = match[1] ?? "";
		const body = match[2] ?? "";
		if (!body.trim()) continue;
		const file = instructionPath(path, options.cwd);
		const isUserConfig = sameOrInside(agentDir, file) || /(?:^|[\\/])\.pi[\\/]agent[\\/]/.test(path);
		const cwd = options.cwd ? resolve(options.cwd) : undefined;
		const isProject = Boolean(!isUserConfig && cwd && (sameOrInside(cwd, file) || sameOrInside(dirname(file), cwd)));
		const base = path.split(/[\\/]/).pop() ?? path;
		const label = isProject ? `项目级 ${base}` : `用户级 ${base}`;
		builder.add("system", label, tokensOf(body));
		system = replaceFirst(system, match[0], match[0].replace(body, ""));
	}

	// 技能只计名称和描述；标签、location 路径和公共说明留在 Pi 系统提示词。
	const skillPattern = /<skill\b[^>]*>[\s\S]*?<\/skill>/g;
	for (const match of [...system.matchAll(skillPattern)]) {
		const block = match[0];
		const name = /<name>([\s\S]*?)<\/name>/.exec(block)?.[1] ?? "";
		const description = /<description>([\s\S]*?)<\/description>/.exec(block)?.[1] ?? "";
		if (name || description) {
			builder.add("skills", name.trim() || "（未命名技能）", tokensOf(name) + tokensOf(description));
		}
		let rest = block;
		if (name) rest = replaceFirst(rest, name, "");
		if (description) rest = replaceFirst(rest, description, "");
		system = replaceFirst(system, block, rest);
	}

	// 工具简介和专用规则：从系统提示中认领，剩下的通用规则归 Pi。
	const snippets = new Map<string, string>();
	for (const [name, snippet] of Object.entries(options.toolSnippets ?? {})) {
		if (snippet) snippets.set(name, snippet);
	}
	const toolSection = /<tools>([\s\S]*?)<\/tools>/.exec(system)?.[1] ?? "";
	for (const line of toolSection.split("\n")) {
		const match = /^- ([^:\n]+): (.*)$/.exec(line.trim());
		if (match && toolNames.has(match[1]!) && !snippets.has(match[1]!)) snippets.set(match[1]!, match[2]!);
	}
	for (const name of toolNames) {
		const snippet = snippets.get(name);
		if (snippet && system.includes(snippet)) {
			builder.add("tools", name, tokensOf(snippet));
			system = removeFirst(system, snippet);
		}
		for (const guideline of options.toolGuidelines?.[name] ?? []) {
			const text = guideline.trim();
			if (text && system.includes(text)) {
				builder.add("tools", name, tokensOf(text));
				system = removeFirst(system, text);
			}
		}
	}

	// 扩展注入的自定义 section：只把正文归扩展，包装标签留在 Pi。
	for (const name of options.extensionSections ?? []) {
		if (KNOWN_SYSTEM_SECTIONS.has(name)) continue;
		const match = new RegExp(`<${escapeRegExp(name)}>([\\s\\S]*?)</${escapeRegExp(name)}>`).exec(system);
		if (!match) continue;
		const body = match[1] ?? "";
		if (!body.trim()) continue;
		builder.add("system", `扩展 · ${name}`, tokensOf(body));
		system = replaceFirst(system, match[0], match[0].replace(body, ""));
	}

	builder.add("system", "Pi 内置系统提示词", tokensOf(system));
}

function parseChatPayload(builder: SnapshotBuilder, payload: JsonRecord, options: SnapshotOptions): boolean {
	if (!Array.isArray(payload.messages)) return false;
	const systemTexts: string[] = [];
	const calls: ToolCalls = new Map();
	for (const raw of payload.messages) {
		if (!isRecord(raw)) continue;
		const role = asString(raw.role);
		if (role === "system" || role === "developer") {
			systemTexts.push(contentText(raw.content).text);
			continue;
		}
		if (role === "assistant") {
			const content = contentText(raw.content);
			addMessageContent(builder, "assistant", content);
			const reasoning = asString(raw.reasoning_content) || asString(raw.reasoning) || asString(raw.thinking);
			if (reasoning) builder.add("messages", "思考内容", tokensOf(reasoning));
			if (Array.isArray(raw.tool_calls)) {
				for (const call of raw.tool_calls) {
					if (!isRecord(call)) continue;
					const fn = isRecord(call.function) ? call.function : call;
					const argsText = typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments ?? {});
					addToolCall(builder, calls, asString(call.id), asString(fn.name), argsText);
				}
			}
			continue;
		}
		if (role === "tool") {
			addToolResult(builder, calls, asString(raw.tool_call_id), asString(raw.name) || "tool", contentText(raw.content));
			continue;
		}
		const content = contentText(raw.content);
		if (role === "user") addMessageContent(builder, "user", content);
		else addMessageContent(builder, role || "other", content);
	}
	const toolNames = parseTools(builder, payload.tools);
	parseSystem(builder, systemTexts, options, toolNames);
	return true;
}

function parseResponsesPayload(builder: SnapshotBuilder, payload: JsonRecord, options: SnapshotOptions): boolean {
	if (payload.input === undefined) return false;
	const systemTexts: string[] = [];
	if (typeof payload.instructions === "string") systemTexts.push(payload.instructions);
	const toolNames = parseTools(builder, payload.tools);
	const calls: ToolCalls = new Map();
	const input = payload.input;
	const items = typeof input === "string" ? [{ role: "user", content: input }] : Array.isArray(input) ? input : [];
	for (const raw of items) {
		if (!isRecord(raw)) continue;
		const type = asString(raw.type);
		const role = asString(raw.role);
		if (type === "additional_tools" || type === "tool_search_output") {
			// Pi 可将声明只放在输入条目里。同名重复计占用，名称集合用于归属工具说明。
			parseTools(builder, raw.tools, toolNames);
			continue;
		}
		if (type === "function_call" || type === "custom_tool_call") {
			const argsText = typeof raw.arguments === "string" ? raw.arguments : asString(raw.input) || JSON.stringify(raw.arguments ?? {});
			addToolCall(builder, calls, asString(raw.call_id) || asString(raw.id), asString(raw.name), argsText);
			continue;
		}
		if (type === "function_call_output" || type === "custom_tool_call_output") {
			addToolResult(builder, calls, asString(raw.call_id), "tool", contentText(raw.output));
			continue;
		}
		if (type === "reasoning") {
			const visible = contentText(raw.summary).text || contentText(raw.content).text || asString(raw.text);
			if (visible) builder.add("messages", "思考内容", tokensOf(visible));
			if (typeof raw.encrypted_content === "string" && raw.encrypted_content) {
				builder.add("messages", "推理回放（加密）", 0, true);
			}
			continue;
		}
		if (role === "system" || role === "developer") {
			systemTexts.push(contentText(raw.content).text);
			continue;
		}
		addMessageContent(builder, role || "other", contentText(raw.content));
	}
	parseSystem(builder, systemTexts, options, toolNames);
	return true;
}

function parseAnthropicPayload(builder: SnapshotBuilder, payload: JsonRecord, options: SnapshotOptions): boolean {
	if (!Array.isArray(payload.messages)) return false;
	const systemTexts: string[] = [];
	if (typeof payload.system === "string") systemTexts.push(payload.system);
	else if (Array.isArray(payload.system)) {
		for (const block of payload.system) if (isRecord(block)) systemTexts.push(asString(block.text));
	}
	const calls: ToolCalls = new Map();
	for (const raw of payload.messages) {
		if (!isRecord(raw)) continue;
		const role = asString(raw.role);
		const blocks = typeof raw.content === "string" ? [{ type: "text", text: raw.content }] : Array.isArray(raw.content) ? raw.content : [];
		for (const block of blocks) {
			if (!isRecord(block)) continue;
			const type = asString(block.type);
			if (type === "text") addText(builder, role === "assistant" ? "assistant" : role === "user" ? "user" : role || "other", asString(block.text));
			else if (type === "thinking") builder.add("messages", "思考内容", tokensOf(asString(block.thinking)));
			else if (type === "redacted_thinking") builder.add("messages", "推理回放（加密）", 0, true);
			else if (type === "image") builder.addImages(1);
			else if (type === "tool_use") addToolCall(builder, calls, asString(block.id), asString(block.name), JSON.stringify(block.input ?? {}));
			else if (type === "tool_result") addToolResult(builder, calls, asString(block.tool_use_id), "tool", contentText(block.content));
		}
	}
	const toolNames = parseTools(builder, payload.tools);
	parseSystem(builder, systemTexts, options, toolNames);
	return true;
}

/** 解析发送前可见的 provider 载荷；不支持或无法识别的协议返回 undefined。 */
export function parseRequestSnapshot(payload: unknown, options: SnapshotOptions = {}): ContextSnapshot | undefined {
	if (!isRecord(payload)) return undefined;
	const builder = new SnapshotBuilder(options.model);
	const api = (options.api ?? "").toLowerCase();
	let ok = false;
	if (!api) {
		if (Array.isArray(payload.messages)) ok = payload.system !== undefined ? parseAnthropicPayload(builder, payload, options) : parseChatPayload(builder, payload, options);
		else if (payload.input !== undefined) ok = parseResponsesPayload(builder, payload, options);
	} else if (api.includes("anthropic")) {
		ok = parseAnthropicPayload(builder, payload, options);
	} else if (api.includes("responses")) {
		ok = parseResponsesPayload(builder, payload, options);
	} else if (api.includes("completions") || api.includes("chat") || api.includes("openai")) {
		if (payload.input !== undefined) ok = parseResponsesPayload(builder, payload, options);
		else if (Array.isArray(payload.messages)) ok = parseChatPayload(builder, payload, options);
	} else {
		return undefined;
	}
	if (!ok) return undefined;
	const snapshot = builder.finish();
	if (typeof payload.previous_response_id === "string" && payload.previous_response_id.length > 0) snapshot.partial = true;
	return snapshot;
}

function cloneSnapshot(snapshot: ContextSnapshot): ContextSnapshot {
	return {
		...snapshot,
		categories: snapshot.categories.map((category) => ({
			...category,
			items: category.items.map((item) => ({ ...item })),
		})),
	};
}

/** 用服务商实报输入校准分类；异常高出部分单列 upstream，不摊给 Pi 的各部分。 */
export function calibrateSnapshot(snapshot: ContextSnapshot, countedInput: number | undefined): ContextSnapshot {
	const copy = cloneSnapshot(snapshot);
	if (copy.partial || typeof countedInput !== "number" || !Number.isFinite(countedInput) || countedInput < 0) return copy;
	copy.countedInput = countedInput;
	if (countedInput === 0) {
		for (const category of copy.categories) {
			category.tokens = 0;
			for (const item of category.items) item.tokens = 0;
		}
		copy.calibrated = true;
		return copy;
	}
	if (copy.estimatedTokens <= 0) return copy;
	copy.countedInput = countedInput;
	const estimated = copy.estimatedTokens;
	if (countedInput >= estimated * 2 && countedInput - estimated >= 1024) {
		const extra = countedInput - estimated;
		copy.categories.push({
			key: "upstream",
			label: CONTEXT_CATEGORY_LABELS.upstream,
			tokens: extra,
			items: [{ label: "服务商/中间层额外输入", tokens: extra }],
		});
		copy.calibrated = true;
		return copy;
	}
	const scale = countedInput / estimated;
	let total = 0;
	for (const category of copy.categories) {
		category.tokens = Math.round(category.tokens * scale);
		for (const item of category.items) item.tokens = Math.round(item.tokens * scale);
		total += category.tokens;
	}
	const largest = copy.categories.reduce((best, category, index) =>
		category.tokens > (copy.categories[best]?.tokens ?? -1) ? index : best, 0);
	if (copy.categories[largest]) copy.categories[largest]!.tokens += countedInput - total;
	copy.calibrated = true;
	return copy;
}
