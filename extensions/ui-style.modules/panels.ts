/** 普通工具面板注册与各工具的取数差异；渲染生命周期统一由 panel-kit.ts 管理。 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { cleanText } from "./ansi.ts";
import { colorizeDiffLine, computeEditPreview, getPreviewInput } from "./edit-preview.ts";
import { cleanedTailText, createToolPanel, type ToolPanelOptions, type ToolPanelSpec } from "./panel-kit.ts";
import { ICON_BASH, ICON_EDIT, ICON_READ, ICON_SEARCH, ICON_WEB, ICON_WRITE } from "./theme.ts";
import { normalizeNewlines } from "./text-preview.ts";
import { toolDisplayName } from "./tool-target.ts";
import { codemodeRunningPlaceholder, createCodemodePresentation } from "./codemode-display.ts";
import { createWebFetchPresentation } from "./web-fetch-display.ts";
import { createWebSearchPresentation } from "./web-search-display.ts";

const writeOptions: ToolPanelOptions = {
	emptyLabel: "(空内容)",
	createSource() {
		let previewRaw: string | undefined;
		let previewText = "";
		let fullRaw: string | undefined;
		let fullText = "";
		const contentOf = (args: unknown): string | undefined => {
			const value = (args as { content?: unknown } | undefined)?.content;
			return typeof value === "string" ? value : undefined;
		};
		const fullContent = (content: string | undefined): string => {
			if (content !== fullRaw) {
				fullRaw = content;
				fullText = content === undefined ? "" : cleanText(content).replace(/\n+$/u, "");
			}
			return fullText;
		};
		return {
			preview(args, { expanded }) {
				const content = contentOf(args);
				if (expanded) return { text: fullContent(content) };
				if (content !== previewRaw) {
					previewRaw = content;
					previewText = content === undefined ? "" : cleanedTailText(content);
				}
				return { text: previewText };
			},
			completed(_result, args) {
				return fullContent(contentOf(args));
			},
		};
	},
};

const editOptions: ToolPanelOptions = {
	emptyLabel: "(无差异)",
	colorize: colorizeDiffLine,
	createSource() {
		let preview: { args: unknown; requested: boolean; diff?: string; error?: string } | undefined;
		return {
			preview(args, context) {
				if (preview === undefined || preview.args !== args) preview = { args, requested: false };
				const current = preview;
				if (context.argsComplete && !current.requested) {
					current.requested = true;
					const input = getPreviewInput(args);
					if (input) {
						// 一组完整参数只计算一次；切换参数后，迟到的结果不覆盖新预览。
						void computeEditPreview(input, context.cwd).then((outcome) => {
							if (preview !== current) return;
							if ("error" in outcome) current.error = outcome.error;
							else if (outcome.diff !== undefined) current.diff = normalizeNewlines(outcome.diff);
							context.invalidate();
						}).catch(() => {
							// 预览失败不影响工具执行，完成态仍以结果为准。
						});
					}
				}
				return { text: current.error ?? current.diff ?? "", isError: current.error !== undefined };
			},
			completed(result, args) {
				const diff = (result.details as { diff?: unknown } | undefined)?.diff;
				if (typeof diff === "string" && diff !== "") return normalizeNewlines(diff);
				return diff === undefined && preview?.args === args ? preview?.diff || undefined : undefined;
			},
		};
	},
};

function webOptions(field: "query" | "url", emptyLabel: string): ToolPanelOptions {
	return {
		emptyLabel,
		skipEmptyLines: true,
		target(args) {
			const raw = (args as Record<string, unknown> | undefined)?.[field];
			const text = typeof raw === "string" ? raw.trim() : "";
			return text === "" ? undefined : { kind: "text", text };
		},
	};
}

/** 表键就是工具名；内置/注册工具的颜色仍由 tool-target.ts 决定。 */
const PANEL_SPECS: Record<string, Omit<ToolPanelSpec, "toolName" | "label"> & { options?: ToolPanelOptions }> = {
	bash: { icon: ICON_BASH },
	codemode: { icon: ICON_BASH, options: { createPresentation: createCodemodePresentation, runningPlaceholder: codemodeRunningPlaceholder } },
	read: { icon: ICON_READ },
	write: { icon: ICON_WRITE, options: writeOptions },
	edit: { icon: ICON_EDIT, options: editOptions },
	grep: { icon: ICON_SEARCH },
	find: { icon: ICON_SEARCH },
	powershell: { icon: ICON_SEARCH },
	ls: { icon: ICON_SEARCH, options: { expandedBox: true } },
	web_search: { icon: ICON_WEB, options: { ...webOptions("query", "(无结果)"), createPresentation: createWebSearchPresentation } },
	web_fetch: { icon: ICON_WEB, options: { ...webOptions("url", "(无内容)"), createPresentation: createWebFetchPresentation } },
};

export function hasPanelSpec(toolName: string): boolean {
	return Object.prototype.hasOwnProperty.call(PANEL_SPECS, toolName);
}

export function registerToolRenderers(pi: ExtensionAPI): void {
	if (typeof pi.registerToolRenderer !== "function") return;
	pi.registerToolRenderer((toolName, next) => {
		if (hasPanelSpec(toolName)) {
			const { icon, options } = PANEL_SPECS[toolName]!;
			return createToolPanel({ toolName, icon, label: toolDisplayName(toolName) }, options);
		}
		// 其它扩展（如 subagent）先接自己的工具；没人接才使用统一工具块。
		return next() ?? createToolPanel({ toolName, icon: ICON_SEARCH, label: toolName });
	});
}
