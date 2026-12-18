/** 工具 / 技能 / 扩展 / MCP 面板：打开时从当前分支和运行时各取一次快照。 */
import { isAbsolute } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { openOverlay } from "./overlay.ts";
import { buildResourcesPanelModel, renderResourcesPanelLines, type McpToolSource } from "./resources-panel-view.ts";

type RegisteredTool = ReturnType<ExtensionAPI["getAllTools"]>[number];

const TITLE = "工具 / 技能 / 扩展 / MCP";
const MAX_INNER = 74;
const MIN_INNER = 40;
const fallbackTheme = { fg: (_token: string, text: string): string => text } as unknown as Theme;

function registeredTools(pi: ExtensionAPI): readonly RegisteredTool[] {
	try {
		return pi.getAllTools();
	} catch {
		return [];
	}
}

/** 仅接受 Pi 的 MCP 加载器注册并带服务 namespace 的工具；前缀不能证明来源。 */
function registeredMcpSources(tools: readonly RegisteredTool[]): ReadonlyMap<string, McpToolSource | null> {
	const sources = new Map<string, McpToolSource | null>();
	for (const { name, sourceInfo, namespace } of tools) {
		if (!name.startsWith("mcp__") || !sourceInfo?.path) continue;
		if (sourceInfo.path !== "builtin:mcp") {
			sources.set(name, null);
			continue;
		}
		if (!namespace?.name.startsWith("mcp__")) continue;
		const prefix = `${namespace.name}__`;
		if (!name.startsWith(prefix)) continue;
		const member = name.slice(prefix.length);
		const server = namespace.aliases?.[0] ?? namespace.name.slice("mcp__".length);
		if (server && member) sources.set(name, { server, member });
	}
	return sources;
}

/** 能确认来源的扩展子集；Pi 的公开会话上下文不暴露完整运行时名单。 */
function verifiedExtensionNames(pi: ExtensionAPI, tools: readonly RegisteredTool[]): string[] {
	const paths = new Set<string>();
	try {
		for (const command of pi.getCommands()) {
			if (command.source === "extension" && command.sourceInfo?.path) paths.add(command.sourceInfo.path);
		}
	} catch { /* 另一个证据源仍可用。 */ }
	for (const tool of tools) {
		const path = tool.sourceInfo?.path;
		// 普通内置工具和 SDK 工具用合成路径。文件路径来自运行时加载的扩展。
		if (path && (isAbsolute(path) || path.startsWith("<inline:"))) paths.add(path);
	}
	const byPath = [...paths].map((path) => {
		const parts = path.split(/[\\/]/);
		const file = parts.pop() ?? path;
		const name = /^index\.[cm]?[jt]s$/i.test(file) ? parts.at(-1) || file : file.replace(/\.[cm]?[jt]s$/i, "");
		return { path, name };
	});
	const seen = new Set<string>();
	const ambiguous = new Set<string>();
	for (const { name } of byPath) {
		if (seen.has(name)) ambiguous.add(name);
		seen.add(name);
	}
	return byPath.map(({ name, path }) => ambiguous.has(name) ? path : name);
}

function branchEntries(ctx: ExtensionContext): readonly unknown[] | undefined {
	try {
		const entries = ctx.sessionManager.getBranch();
		return Array.isArray(entries) ? entries : undefined;
	} catch {
		return undefined;
	}
}

function systemPrompt(ctx: ExtensionContext): string | undefined {
	try {
		const prompt = ctx.getSystemPrompt();
		return typeof prompt === "string" ? prompt : undefined;
	} catch {
		return undefined;
	}
}

async function showResourcesPanel(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	if (ctx.mode !== "tui") return;
	const theme = ctx.ui.theme ?? fallbackTheme;
	const tools = registeredTools(pi);
	const model = buildResourcesPanelModel({
		entries: branchEntries(ctx),
		systemPrompt: systemPrompt(ctx),
		extensions: verifiedExtensionNames(pi, tools),
		mcpSources: registeredMcpSources(tools),
	});
	const render = (width: number) => renderResourcesPanelLines(model, width, theme);
	const widest = render(MAX_INNER).reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	const inner = Math.min(MAX_INNER, Math.max(MIN_INNER, widest));

	await openOverlay(ctx, { title: TITLE, lines: render(inner), rebuild: render, innerWidth: inner });
}

export function setupResourcesPanel(pi: ExtensionAPI): void {
	pi.registerShortcut("alt+r", {
		description: `${TITLE} 面板`,
		handler: async (ctx) => { await showResourcesPanel(pi, ctx); },
	});
}
