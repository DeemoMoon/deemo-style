/**
 * pi 的形状镜像（适配器层）：pi / pi-ai 塞给我们的**外部契约**长什么样。
 *
 * 这里的每个名字都是"外部某个结构里我们用到的那几个字段"。它们随 pi 升级而变，
 * 而文本格式化不随——所以不要和业务逻辑住在一起（原住在 `text.ts`，见
 * `.scratch/architecture-deepening/issues/08`）。
 *
 * 规矩：
 *   - 本文件只描述外部形状 + 解引用助手，**不 import 任何业务模块**；
 *   - 字段只取用得到的，pi 改了而这里没跟上时，`tsc` 会在调用点报错（比运行时崩好）；
 *   - 拿不准某字段是否存在时先在本文件里声明成可选，调用点再做存在性判断。
 */

import { keyHint, keyText } from "@earendil-works/pi-coding-agent";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

/** 外部展示数据校验用的普通对象判断。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** pi 的上下文占用快照。 */
export type ContextUsageLike = ReturnType<ExtensionContext["getContextUsage"]>;

/** pi 的单条消息 usage（input 不含缓存部分，缓存单独计）。 */
export interface UsageLike {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
}

/** 消息内容里的一个 thinking 块（pi-ai 的形状，只取这里用到的字段）。 */
export interface ThinkingContentLike {
	type?: string;
	thinking?: string;
}

/** 信息条 / 状态栏读消息时的最小形状。 */
export interface InfoMessageLike {
	role?: string;
	usage?: UsageLike;
	content?: string | ThinkingContentLike[];
}

/** 工具渲染器上下文（pi ToolRenderContext 的本地形状，含我们用到的字段）。 */
export interface ToolRenderContextLike {
	args?: unknown;
	state: unknown;
	lastComponent: unknown;
	cwd: string;
	executionStarted: boolean;
	argsComplete: boolean;
	isPartial: boolean;
	isError: boolean;
	expanded: boolean;
	durationMs?: number;
	/**
	 * pi 的渲染上下文提供 keyHint()（会跟随用户的 keybindings.json）。
	 * 直接 import 包里的 keyHint 只在"扩展和 pi 用同一份模块实例"时等价，
	 * 所以这里优先用上下文给的。
	 */
	keyHint?(binding: string, description: string): string;
	invalidate(): void;
}

/** 工具结果（pi 工具结果的本地形状）。 */
export interface ToolResultLike {
	content: Array<{ type: string; text?: string }>;
	details?: unknown;
}

/** renderResult 的选项（pi 的本地形状）。 */
export interface RenderResultOptionsLike {
	expanded: boolean;
	isPartial: boolean;
}

/** keyHint 的形态（pi 渲染上下文提供，等于一个纯格式化函数）。 */
export type KeyHintFn = (binding: string, description: string) => string;

/** 优先用调用方给的 keyHint（来自渲染上下文），否则退回包里的实现。 */
export function resolveKeyHint(hint: KeyHintFn | undefined): KeyHintFn {
	return hint ?? (keyHint as unknown as KeyHintFn);
}

/**
 * 展开键的显示文本（工具输出 / 子代理块的「还有 N 行（… 展开）」提示用）。
 *
 * `keyText()` 在键位未初始化时（例如单测里直接渲染组件）返回空串，这里仅为
 * 无宿主键位上下文提供 pi 默认键位的测试/兼容回退，免得渲染出「（ 展开）」；
 * 正常扩展运行时始终优先使用用户的 keybindings.json，不会走这个回退。
 */
export function expandKey(): string {
	return keyText("app.tools.expand") || "ctrl+o";
}

/**
 * 折叠提示的唯一句式：`… 还有 N 行（{键位} 展开）`。
 *
 * 所有可展开块（工具 / web / `!` / 思考 / 技能回退 / 摘要 / 子代理）都从这里取，
 * 别各写一套省略号与括号（以前四种写法混用，中文省略号也没统一）。
 */
export function hiddenLinesHint(remaining: number, hint?: KeyHintFn): string {
	return `… 还有 ${remaining} 行（${resolveKeyHint(hint)("app.tools.expand", "展开")}）`;
}

/** 工具全量清单里我们用到的字段（`pi.getAllTools()` / projection 的工具声明）。 */
export interface ToolLike {
	name: string;
	description?: string;
	parameters?: unknown;
	outputSchema?: unknown;
	sourceInfo?: { source?: string; path?: string };
	namespace?: unknown;
}

/** 工具声明进请求时的字符量（与 char/4 口径配合）。 */
export function toolDeclChars(tool: ToolLike): number {
	return JSON.stringify({
		description: tool.description ?? "",
		parameters: tool.parameters ?? null,
		outputSchema: tool.outputSchema ?? null,
	}).length;
}

/** 是否是 MCP 工具（pi 的 MCP 扩展统一用 `mcp__<server>__<tool>` 命名）。 */
export function isMcpTool(tool: ToolLike): boolean {
	return (tool.name ?? "").startsWith("mcp__");
}

/** `mcp__<server>__<tool>` → server 名。 */
export function mcpServerName(toolName: string): string {
	return toolName.split("__")[1] ?? toolName;
}
