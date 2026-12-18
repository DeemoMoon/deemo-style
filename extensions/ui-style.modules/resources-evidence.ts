/** Alt+R 的宿主证据 adapter：读取运行时工具、扩展、分支与系统提示。 */
import { isAbsolute } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readSkillPrompt } from "./skill-status.ts";

type RegisteredTool = ReturnType<ExtensionAPI["getAllTools"]>[number];

export interface McpToolSource {
	server: string;
	member: string;
}

export interface ResourceEvidence {
	entries: readonly unknown[] | undefined;
	systemPrompt: string | undefined;
	/** 仅列能从当前运行时核实的扩展，不能当作完整名单。 */
	extensions: readonly string[];
	/** `null` 表示当前注册来源不是 Pi 的 MCP 加载器；缺项才用历史结果证据。 */
	mcpSources: ReadonlyMap<string, McpToolSource | null>;
}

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

export function collectResourceEvidence(pi: ExtensionAPI, ctx: ExtensionContext): ResourceEvidence {
	const tools = registeredTools(pi);
	return {
		entries: branchEntries(ctx),
		systemPrompt: readSkillPrompt(ctx),
		extensions: verifiedExtensionNames(pi, tools),
		mcpSources: registeredMcpSources(tools),
	};
}
