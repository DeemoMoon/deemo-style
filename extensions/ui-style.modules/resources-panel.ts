/**
 * 技能 / 扩展 / MCP 面板（`alt+r`）：取一次快照 → 组装模型 → 只读浮层。
 *
 * 数据源：按 cwd 的技能扫描（与启动页/状态栏共享缓存）、当前分支的 `<skill>` 块
 * （已载技能与正文体量）、工具全量清单（按来源归因扩展 / MCP）。面板只读、
 * 可滚动，打开时取一次快照，不做常驻刷新。
 */

import { visibleWidth } from "@earendil-works/pi-tui";
import type { ToolLike } from "./pi-shapes.ts";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { collectSessionResources, collectSkillEntries } from "./resource-cache.ts";
import { openOverlay } from "./overlay.ts";
import {
	buildResourcesPanelModel,
	collectLoadedSkillChars,
	renderResourcesPanelLines,
} from "./resources-panel-view.ts";

/** 资源面板的最大内宽（内容自适应，不超过它）。 */
const MAX_INNER = 74;
const MIN_INNER = 40;

const fallbackTheme = { fg: (_token: string, text: string): string => text } as unknown as Theme;

function mcpNames(pi: ExtensionAPI): string[] {
	try {
		return (pi.getMcpServers?.() ?? []).map((server) => server.name);
	} catch {
		return [];
	}
}

/** 工具全量清单；`known=false` 表示这个 pi/测试桩没有该能力，面板只列名字。 */
function allTools(pi: ExtensionAPI): { tools: ToolLike[]; known: boolean } {
	try {
		const fn = (pi as unknown as { getAllTools?: () => unknown }).getAllTools;
		if (typeof fn !== "function") return { tools: [], known: false };
		const value = fn.call(pi);
		return { tools: Array.isArray(value) ? (value as ToolLike[]) : [], known: true };
	} catch {
		return { tools: [], known: false };
	}
}

function branchEntries(ctx: ExtensionContext): unknown[] {
	try {
		const getBranch = ctx.sessionManager?.getBranch;
		if (typeof getBranch !== "function") return [];
		const value = getBranch.call(ctx.sessionManager);
		return Array.isArray(value) ? value : [];
	} catch {
		return [];
	}
}

/** 打开资源面板（`alt+r`）。 */
export async function showResourcesPanel(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	if (ctx.mode !== "tui") return;
	const cwd = ctx.sessionManager.getCwd() || ctx.cwd;
	const theme = (ctx.ui as { theme?: Theme }).theme ?? fallbackTheme;

	let skills: Awaited<ReturnType<typeof collectSkillEntries>> = [];
	try {
		skills = await collectSkillEntries(cwd);
	} catch {
		skills = [];
	}
	let extensionNames: string[] = [];
	try {
		extensionNames = (await collectSessionResources(cwd, mcpNames(pi))).extensions;
	} catch {
		extensionNames = [];
	}

	const { tools, known } = allTools(pi);
	const model = buildResourcesPanelModel({
		skills,
		loadedChars: collectLoadedSkillChars(branchEntries(ctx)),
		extensionNames,
		mcpNames: mcpNames(pi),
		tools,
		toolsKnown: known,
	});

	// 先按最大内宽排版，再按实际最长行收窄到内容宽度（不低于下限）。
	const wideLines = renderResourcesPanelLines(model, MAX_INNER, theme);
	const widest = wideLines.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	const inner = Math.min(MAX_INNER, Math.max(MIN_INNER, widest));
	const lines = inner === MAX_INNER ? wideLines : renderResourcesPanelLines(model, inner, theme);

	await openOverlay(ctx, {
		title: "技能 / 扩展 / MCP",
		lines,
		innerWidth: inner,
	});
}

/** 注册 `alt+r`（只注册快捷键，不注册命令）。 */
export function setupResourcesPanel(pi: ExtensionAPI): void {
	pi.registerShortcut("alt+r", {
		description: "技能 / 扩展 / MCP 面板",
		handler: async (ctx) => {
			await showResourcesPanel(pi, ctx);
		},
	});
}
