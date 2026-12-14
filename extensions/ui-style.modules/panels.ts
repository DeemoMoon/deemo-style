/**
 * 四、工具面板（bash / codemode / read / write / edit / grep / find / ls / powershell）
 *
 * 这里只剩**工具配置与注册**：标题规格表、各工具的面板工厂、工具名 → 工厂的查表。
 * 拆出去的三块：
 *   - `panel-views.ts`：视图（标题 / 组合视图 / ls 圆角框）与共用契约
 *   - `panel-kit.ts`：计时、状态结算、标题与结果区的通用装配
 *   - `web-tool-panel.ts`：web_search / web_fetch（query/URL 与结果共用统一窗口）
 *
 * 统一视觉：Nerd Font 图标 + 着色工具名 + ⎿ 连接的折叠预览（ctrl+o 展开）、
 * 无状态背景色、块左边缘与助手图标同列。仅显示层，不影响会话内容。
 *
 * 计时口径：从块出现（参数开始流式）算到结果返回；历史块用 pi 持久化的
 * toolResult.durationMs 兜底，没有可信计时就不显示。
 */

import {
	LIVE_TAIL_CHARS,
	cleanedTailText,
	usePanelClock,
	resetOnArgsChange,
	panelHeader,
	panelResultBody,
	panelRunningBody,
	panelRenderCall,
} from "./panel-kit.ts";
import type { ToolPanelRenderer } from "./panel-kit.ts";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type {
	ExtensionAPI,
	Theme,
} from "@earendil-works/pi-coding-agent";
import {
	ICON_BASH,
	ICON_EDIT,
	ICON_READ,
	ICON_SEARCH,
	ICON_WEB,
	ICON_WRITE,
	PREVIEW_CONNECTOR_FIRST,
	UI_INDENT,
} from "./theme.ts";
import {
	resultOutput,
	setText,
} from "./text.ts";
import {
	getTimerState,
} from "./block-clock.ts";
import {
	normalizeNewlines,
} from "./text-preview.ts";
import {
	cleanText,
} from "./ansi.ts";
import type {
	RenderResultOptionsLike,
	ToolRenderContextLike,
	ToolResultLike,
} from "./pi-shapes.ts";
import {
	colorizeDiffLine,
	computeEditPreview,
	getPreviewInput,
} from "./edit-preview.ts";
import { webToolPanel } from "./web-tool-panel.ts";
import { toolTarget } from "./tool-target.ts";
import {
	HeaderBodyView,
	type PanelHeaderSpec,
	type PanelState,
	type ResultView,
	previewView,
	lsView,
} from "./panel-views.ts";

// ---- write 面板的附加状态：被写入内容（惰性清洗一次） ----

interface WritePanelState extends PanelState {
	/** renderCall 里记下的原始 content（O(1) 存引用）。 */
	rawContent?: string;
	/** renderCall 运行预览的输入快照，避免参数流式期间每帧重复清洗。 */
	liveRawContent?: string;
	livePreview?: string;
	/** 惰性清洗后的最终正文，只在第一次 renderResult 时计算一次。 */
	content?: string;
}

/** 被写入的内容作为正文预览：清掉 ANSI/制表符，并去掉行尾空行。 */
function writtenContent(content: unknown): string {
	if (typeof content !== "string") return "";
	return cleanText(content).replace(/\n+$/, "");
}


interface EditPanelState extends PanelState {
	/** 执行中的 diff 预览：参数完整后计算一次，args 变化时重置。 */
	previewDiff?: string;
	previewError?: string;
	/** 上一次预览基于的 args 对象（引用比较，避免每 token 序列化整段编辑内容）。 */
	previewArgsRef?: unknown;
	/** 预计算发起/完成标记：异步计算，跑完调 context.invalidate() 重绘。 */
	previewPending?: boolean;
	previewDone?: boolean;
}

// ---- grep / find / powershell / ls 面板配置 ----

/**
 * 全部工具面板的标题规格：新增面板只要在这里加一条，再在 SPECIAL_PANELS
 * 里挂上工厂即可。**表键就是工具名**（不再在每行重复 `toolName`）。
 *
 * 工具名知识有两处、职责不同：这里的键 = 「有专用面板的工具」；
 * `tool-target.ts` 的 `CORE_TOOL_NAMES` = 「内置工具族」（只决定类别色与路径取数）。
 * 内置工具一定有专用面板（回归用例钉住这个子集关系）。
 */
type PanelSpecBody = Omit<PanelHeaderSpec, "toolName">;

const PANEL_SPEC_BODIES: Record<string, PanelSpecBody> = {
	// 内置工具族（pi 自带）：统一用内置工具色。
	bash: { icon: ICON_BASH, label: "Bash", showClock: true },
	codemode: { icon: ICON_BASH, label: "Codemode", showClock: true },
	read: { icon: ICON_READ, label: "Read", showClock: true },
	write: { icon: ICON_WRITE, label: "Write", showClock: true },
	edit: { icon: ICON_EDIT, label: "Edit", showClock: true },
	grep: { icon: ICON_SEARCH, label: "Grep", showClock: true },
	find: { icon: ICON_SEARCH, label: "Find", showClock: true },
	powershell: { icon: ICON_SEARCH, label: "PowerShell", showClock: true },
	ls: { icon: ICON_SEARCH, label: "Ls", showClock: true },
	// 网络工具是扩展注册的工具族：统一用注册工具色；query/URL 进入正文窗口，不进标题。
	web_search: {
		icon: ICON_WEB,
		label: "Search",
		showClock: true,
	},
	web_fetch: {
		icon: ICON_WEB,
		label: "Fetch",
		showClock: true,
	},
};

/** 工具名 → 标题规格（`toolName` 由表键派生，不重复写）。 */
const PANEL_SPECS: Record<string, PanelHeaderSpec> = Object.fromEntries(
	Object.entries(PANEL_SPEC_BODIES).map(([toolName, spec]) => [toolName, { ...spec, toolName }]),
);

/** 这个工具名是否有专用面板规格（其余走兜底壳）。 */
export function hasPanelSpec(toolName: string): boolean {
	return Object.prototype.hasOwnProperty.call(PANEL_SPECS, toolName);
}

function simplePanel(spec: PanelHeaderSpec, view: ResultView = previewView): ToolPanelRenderer {
	return {
		renderShell: "self" as const,
		renderCall: panelRenderCall(spec),
		renderResult(
			result: ToolResultLike,
			options: RenderResultOptionsLike,
			theme: Theme,
			context: ToolRenderContextLike,
		) {
			return panelResultBody(
				result,
				options,
				theme,
				context,
				() => resultOutput(result),
				{ target: toolTarget(spec.toolName, context.args) },
				view,
			);
		},
	};
}

/** write：正文显示被写入的内容（而不是工具结果的“成功”提示）。 */
function writePanel(spec: PanelHeaderSpec): ToolPanelRenderer {
	return {
		renderShell: "self" as const,

		renderCall(args: unknown, theme: Theme, context: ToolRenderContextLike) {
			const { state, getDuration } = usePanelClock<WritePanelState>(context);
			const rawArgs = args as { content?: unknown } | undefined;

			// renderResult 拿不到 args。参数流式期间 renderCall 会被高频调用，
			// 原始值与已清洗尾部各缓存一份，只有 content 真变化时才重新清洗。
			const rawContent = rawArgs?.content;
			if (typeof rawContent === "string") state.rawContent = rawContent;
			if (typeof rawContent === "string" && state.liveRawContent !== rawContent) {
				state.liveRawContent = rawContent;
				state.livePreview = cleanedTailText(rawContent, LIVE_TAIL_CHARS);
				state.liveText = undefined;
			}

			// 参数流式期间也走统一运行窗口；没有 content 时由共享层显示 target + 执行中…。
			const liveText = state.livePreview;
			const body = context.isPartial && !context.expanded
				? panelRunningBody(args, spec, theme, state, { text: liveText })
				: undefined;
			const header = panelHeader({ spec, context, theme, getDuration, state });
			return body === undefined ? header : new HeaderBodyView(header, body);
		},

		renderResult(
			result: ToolResultLike,
			options: RenderResultOptionsLike,
			theme: Theme,
			context: ToolRenderContextLike,
		) {
			const state = getTimerState(context) as WritePanelState;
			// 失败时显示错误文本；成功时预览被写入的内容（只清洗一次）。
			if (state.content === undefined) state.content = writtenContent(state.rawContent);
			const body = context.isError ? resultOutput(result) : state.content;
			return panelResultBody(
				result,
				options,
				theme,
				context,
				() => body,
				{ emptyLabel: "(空内容)", target: toolTarget(spec.toolName, context.args) },
			);
		},
	};
}

/** edit：标题 + 执行中 diff 预览；结果区优先用 details.diff。 */
function editPanel(spec: PanelHeaderSpec): ToolPanelRenderer {
	return {
		renderShell: "self" as const,

		renderCall(args: unknown, theme: Theme, context: ToolRenderContextLike) {
			const { state, getDuration } = usePanelClock<EditPanelState>(context);

			// 参数完整后才在内存里试算 diff（每个参数集只算一次）；执行结果的
			// details.diff 仍是最终显示的权威来源。这里只按 args 对象引用判断
			// “参数集变了”：pi 每次 updateArgs 都给新对象，流式期间等于每个 token
			// 重置一次（argsComplete 前本来也不会算 diff），比整段 stringify 便宜。
			resetOnArgsChange(state, args, ["previewDiff", "previewError", "previewPending", "previewDone", "liveText"], "previewArgsRef");
			if (context.argsComplete && !state.previewDone && !state.previewPending) {
				const previewInput = getPreviewInput(args);
				if (!previewInput) {
					state.previewDone = true;
				} else {
					// 异步计算：渲染路径上不做同步 IO，算完让 pi 重建一次组件。
					state.previewPending = true;
					const requestArgs = args;
					void computeEditPreview(previewInput, context.cwd).then((outcome) => {
						// 参数已变了就丢弃（等价于 pi 的 requestKey 比对）。
						if (state.previewArgsRef !== requestArgs) return;
						state.previewPending = false;
						state.previewDone = true;
						if ("error" in outcome) state.previewError = outcome.error;
						// 赋值时就归一化换行：renderCall 是高频路径，不能每帧重新 replace。
						else state.previewDiff = outcome.diff === undefined ? undefined : normalizeNewlines(outcome.diff);
						context.invalidate();
					}).catch(() => {
						// 兜底：resolvePreviewPath 已挪进 try，理论上不再 reject；但万一将来
						// 有会抛的步骤，绝不让未处理拒绝终止 pi 进程。
						if (state.previewArgsRef !== requestArgs) return;
						state.previewPending = false;
						state.previewDone = true;
					});
				}
			}

			// 运行态一律挂共享内容窗口：diff 尚未算完时显示 target + 执行中…，
			// 算完后同一窗口滚动显示 diff；完成后的权威 diff 仍只由 result 区渲染。
			const previewText = state.previewError ?? state.previewDiff;
			const previewBody = context.isPartial && !context.expanded
				? panelRunningBody(args, spec, theme, state, {
						text: previewText,
						colorize: state.previewError === undefined ? colorizeDiffLine : (line) => theme.fg("error", line),
					})
				: undefined;
			const header = panelHeader({ spec, context, theme, getDuration, state });
			return previewBody === undefined ? header : new HeaderBodyView(header, previewBody);
		},

		renderResult(
			result: ToolResultLike,
			options: RenderResultOptionsLike,
			theme: Theme,
			context: ToolRenderContextLike,
		) {
			const state = getTimerState(context) as EditPanelState;
			// 失败时错误文本优先；成功时 details.diff 是权威，缺失才回退预览 diff。
			const typedResult = result as { details?: { diff?: unknown } };
			const rawDiff = context.isError
				? undefined
				: typeof typedResult.details?.diff === "string"
					? typedResult.details.diff
					: state.previewDiff;
			// previewDiff 已在赋值时归一化过；只有 details.diff 还需要兜底 replace。
			const diff =
				typeof rawDiff === "string"
					? rawDiff === state.previewDiff
						? rawDiff
						: rawDiff.replace(/\r\n?/gu, "\n")
					: "";
			const sourceText = diff || resultOutput(result);
			if (!sourceText) {
				// 没有 diff：一行占位（展开时也一样，没啥可展开的）
				return setText(
					context,
					UI_INDENT +
						truncateToWidth(theme.fg("muted", `${PREVIEW_CONNECTOR_FIRST}(无差异)`), 40, "…"),
				);
			}
			return panelResultBody(
				result,
				options,
				theme,
				context,
				() => sourceText,
				{ colorize: colorizeDiffLine, target: toolTarget(spec.toolName, context.args) },
			);
		},
	};
}

/**
 * 只有"特殊面板"才需要单独列：其余工具从 PANEL_SPECS 自动生成 simplePanel。
 *
 * 以前这里把 9 个工具名又抄了一遍（和 PANEL_SPECS 重复）；新增一个普通面板只要
 * 在 PANEL_SPECS 加一行即可，只有像 write/edit/ls 这种换了视图的才来这里登记。
 */
const SPECIAL_PANELS: Record<string, (spec: PanelHeaderSpec) => ToolPanelRenderer> = {
	write: writePanel,
	edit: editPanel,
	ls: (spec) => simplePanel(spec, lsView),
	web_search: (spec) =>
		webToolPanel(spec, { argField: "query", emptyLabel: "(无结果)" }),
	web_fetch: (spec) =>
		webToolPanel(spec, { argField: "url", emptyLabel: "(无内容)" }),
};

/** 工具名 → 面板工厂（特殊面板优先，其余按 PANEL_SPECS 自动生成）。 */
const PANEL_FACTORIES: Record<string, () => ToolPanelRenderer> = Object.fromEntries(
	Object.entries(PANEL_SPECS).map(([toolName, spec]) => {
		const special = SPECIAL_PANELS[toolName];
		return [toolName, () => (special ? special(spec) : simplePanel(spec))];
	}),
);

/** 未命中专用面板的工具：统一兜底壳（原名 + 目标 + 计时 + 3 行尾窗 + 展开键）。 */
function genericPanel(toolName: string): ToolPanelRenderer {
	const label = toolName;
	return simplePanel({ toolName, icon: ICON_SEARCH, label, showClock: true });
}

/** 注册全部工具面板渲染器（专用表命中用专用壳，其余一律走兜底壳，不交还 pi）。 */
export function registerToolRenderers(pi: ExtensionAPI): void {
	pi.registerToolRenderer((toolName, next) => {
		if (hasPanelSpec(toolName)) {
			return PANEL_FACTORIES[toolName]!();
		}
		// 其它扩展（如 subagent）注册的 renderer 优先；都没人接才用兜底壳。
		return next() ?? genericPanel(toolName);
	});
}

