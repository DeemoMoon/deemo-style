/**
 * web_search / web_fetch 的面板：标题 + 一个统一的 query/URL 与结果内容窗口。
 * query/URL 不再单独占一条参数视图，因此折叠、隐藏数与展开态都和结果正文同一口径。
 *
 * 工具集（计时/结算/标题/空态）在 `panel-kit.ts`，视图在 `panel-views.ts`。
 */

import type { Theme } from "@earendil-works/pi-coding-agent";
import {
	resultOutput,
} from "./text.ts";
import type {
	RenderResultOptionsLike,
	ToolRenderContextLike,
	ToolResultLike,
} from "./pi-shapes.ts";
import {
	panelHeader,
	panelResultBody,
	panelRunningBody,
	settlePanelState,
	usePanelClock,
	type ToolPanelRenderer,
} from "./panel-kit.ts";
import { HeaderBodyView, type PanelHeaderSpec, type PanelState } from "./panel-views.ts";

/** web_search / web_fetch 的专用面板配置。 */
export function webToolPanel(
	spec: PanelHeaderSpec,
	config: {
		/** 从工具参数里取哪一项加入统一内容窗口（web_search → query，web_fetch → url）。 */
		argField: "query" | "url";
		/** 没内容时的占位文案（搜索是"无结果"，抓取是"无内容"；失败也用它）。 */
		emptyLabel: string;
	},
): ToolPanelRenderer {
	return {
		renderShell: "self" as const,

		renderCall(args: unknown, theme: Theme, context: ToolRenderContextLike) {
			const { state, getDuration } = usePanelClock<PanelState>(context);
			const raw = (args as Record<string, unknown> | undefined)?.[config.argField];
			const arg = typeof raw === "string" ? raw.trim() : "";
			const target = arg === "" ? undefined : { kind: "text" as const, text: arg };
			const body = context.isPartial && !context.expanded
				? panelRunningBody(args, spec, theme, state, { target, skipEmptyLines: true })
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
			settlePanelState(context, options);
			const raw = (context.args as Record<string, unknown> | undefined)?.[config.argField];
			const arg = typeof raw === "string" ? raw.trim() : "";
			const target = arg === "" ? undefined : { kind: "text" as const, text: arg };
			return panelResultBody(
				result,
				options,
				theme,
				context,
				() => resultOutput(result),
				{
					emptyLabel: config.emptyLabel,
					target,
					skipEmptyLines: true,
				},
			);
		},
	};
}
