/** `/context` 七类与可选 upstream 的唯一分类契约：key、顺序、标签、颜色。 */
import { CONTEXT_CHART_COLORS, type Rgb } from "./theme.ts";

export type ContextCategoryKey =
	| "system"
	| "files"
	| "tools"
	| "toolResults"
	| "skills"
	| "messages"
	| "other"
	| "upstream";

/** 七类主分类（不含 upstream）。 */
export type ContextMainCategoryKey = Exclude<ContextCategoryKey, "upstream">;

/** 固定七类展示顺序；upstream 仅在实报异常高出时由 snapshot 追加。 */
export const CONTEXT_CATEGORY_ORDER: readonly ContextMainCategoryKey[] = [
	"system",
	"tools",
	"skills",
	"files",
	"messages",
	"toolResults",
	"other",
];

export const CONTEXT_CATEGORY_LABELS: Record<ContextCategoryKey, string> = {
	system: "提示词",
	tools: "工具",
	skills: "技能",
	files: "文件",
	messages: "对话消息",
	toolResults: "工具结果",
	other: "其他",
	upstream: "上游额外",
};

export const CONTEXT_CATEGORY_COLORS: Record<ContextMainCategoryKey, Rgb> = {
	system: CONTEXT_CHART_COLORS.system,
	files: CONTEXT_CHART_COLORS.project,
	tools: CONTEXT_CHART_COLORS.tools,
	toolResults: CONTEXT_CHART_COLORS.toolResult,
	skills: CONTEXT_CHART_COLORS.skills,
	messages: CONTEXT_CHART_COLORS.user,
	other: CONTEXT_CHART_COLORS.other,
};
