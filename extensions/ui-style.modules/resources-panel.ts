/** 工具 / 技能 / 扩展 / MCP 面板：打开时从当前分支和运行时各取一次快照。 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { openOverlay } from "./overlay.ts";
import { panelTheme } from "./panel-chrome.ts";
import { collectResourceEvidence } from "./resources-evidence.ts";
import { buildResourcesPanelModel, renderResourcesPanelLines, resourcesInnerWidth } from "./resources-panel-view.ts";

const TITLE = "工具 / 技能 / 扩展 / MCP";

async function showResourcesPanel(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	if (ctx.mode !== "tui") return;
	const theme = panelTheme(ctx);
	const model = buildResourcesPanelModel(collectResourceEvidence(pi, ctx));
	const render = (width: number) => renderResourcesPanelLines(model, width, theme);
	const innerWidth = resourcesInnerWidth(model, theme);

	await openOverlay(ctx, {
		title: TITLE,
		lines: render(innerWidth),
		rebuild: render,
		innerWidth,
	});
}

export function setupResourcesPanel(pi: ExtensionAPI): void {
	pi.registerShortcut("alt+r", {
		description: `${TITLE} 面板`,
		handler: async (ctx) => { await showResourcesPanel(pi, ctx); },
	});
}
