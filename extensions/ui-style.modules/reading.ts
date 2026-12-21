/**
 * 十三、阅读辅助：整轮结束后把视口带回回复开头
 *
 * 问题：高速模型两秒就能刷满几屏。pi 的 alt-screen 默认"跟随底部"
 * （`isFollowingOutput`），所以生成完你就停在末尾，得手动翻回去从头读。
 *
 * 做法（只在整轮结束 `agent_settled` 时动一次）：
 *   1. 只在"仍在跟随底部"时动手——用户自己在翻历史就不打扰；
 *   2. 只在回复超过视口约 70% 时动手——短回复停在末尾就行；
 *   3. 用 pi 自己的 `scrollToPrompt(-1)`（按 OSC133;A 行首标记找落点）跳到
 *      这条回复的第一行。目标行在底部之上 → pi 的 `followingEnd` 自动变 false，
 *      不会立刻把视口拉回末尾；想回到末尾按 `Ctrl+End` 即可。
 *
 * 只在 fullscreen 模式有效（regular 模式没有 scroll view，自动跳过）。
 * 关掉：`FEATURES.jumpToReplyStart = false`。
 *
 * ⚠️ 隐式依赖：本功能按**当前分支最后一条 assistant 消息的时间戳**去
 * `render-stats.ts` 查行数（查不到才退回 `lastAssistantRenderLines()`），而那张表**只由 assistantStyle 的原型补丁写入**。因此
 * `FEATURES.assistantStyle = false` 时必须同时关掉 `jumpToReplyStart`——否则行数恒为 0，
 * 此处会静默不跳（不报错，但功能失效）。
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { FEATURES } from "./theme.ts";
import { lastAssistantRenderLines, renderLinesFor } from "./render-stats.ts";

/** 我们占用一个 widget key，只为了拿到 TUI 引用。 */
const WIDGET_KEY = "ui-style-scroll-bridge";

/** 0 行的组件：不占屏幕，只当"拿 TUI 引用"的钩子。 */
const EMPTY_VIEW: Component = {
	render: () => [],
	invalidate: () => {},
};

/** pi 的 alt-screen 上我们用到的那几个成员（部分在 TS 里是 private，运行时可用）。 */
interface ScrollBridge {
	isFollowingOutput?: boolean;
	scrollToPrompt?: (direction: number) => void;
	getPrimaryScrollView?: () => { readonly viewportHeight?: number } | undefined;
}

let sharedTui: TUI | undefined;

/**
 * 要不要"跳回回复开头"（纯函数，方便测试）。
 *
 * - 用户不在跟随底部（自己在翻历史）→ 不动；
 * - 回复不到视口 70% → 不动（否则会白跳一两次）；
 * - 取不到视口高度时用固定阈值 20 行兜底。
 */
export function shouldJumpToReplyStart(input: {
	following: boolean;
	viewportHeight: number;
	renderedLines: number;
}): boolean {
	if (!input.following) return false;
	if (input.renderedLines <= 0) return false;
	const need =
		input.viewportHeight > 0 ? Math.max(8, Math.floor(input.viewportHeight * 0.7)) : 20;
	return input.renderedLines >= need;
}

/**
 * 找本条回复首行时该往哪个方向扫。
 *
 * `scrollToPrompt(-1)` 从 `scrollTop - 1` 向上找；如果回复首行仍在视口内
 * （renderedLines < viewportHeight），它就在当前 `scrollTop` 下面，必须向下找，
 * 否则会命中上一条用户消息。回复高于视口时首行在视口上方，仍用 -1。
 */
export function replyStartScrollDirection(
	renderedLines: number,
	viewportHeight: number,
): -1 | 1 {
	return viewportHeight > 0 && renderedLines < viewportHeight ? 1 : -1;
}

/** 视口高度（取不到就返回 0，由 shouldJumpToReplyStart 走兜底阈值）。 */
function viewportHeightOf(bridge: ScrollBridge): number {
	try {
		const height = bridge.getPrimaryScrollView?.()?.viewportHeight;
		return typeof height === "number" && Number.isFinite(height) ? height : 0;
	} catch {
		return 0;
	}
}

/** 把消息/条目上的时间戳归一成 render-stats 的 key（number 或 ISO 字符串）。 */
function timestampKey(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const parsed = Date.parse(value);
		return Number.isFinite(parsed) ? parsed : undefined;
	}
	return undefined;
}

/**
 * 本轮刚结束那条 assistant 回复的行数：按当前分支最后一条 assistant 消息的
 * 时间戳去查，而不是「最后一次渲染」——后者可能停在旧消息上（缓存命中/可视区
 * 渲染都会造成），会把短回复误判成长回复、方向取反后落到上一条用户消息。
 * 按时间戳查不到时退回旧逻辑。
 */
function replyLinesFor(ctx: ExtensionContext): number {
	try {
		const branch = ctx.sessionManager.getBranch() ?? [];
		for (let i = branch.length - 1; i >= 0; i -= 1) {
			const entry = branch[i] as {
				message?: { role?: string; timestamp?: unknown };
				timestamp?: unknown;
			};
			if (entry.message?.role !== "assistant") continue;
			const key = timestampKey(entry.message.timestamp ?? entry.timestamp);
			if (key !== undefined) {
				const lines = renderLinesFor(key);
				if (lines !== undefined) return lines;
			}
		}
	} catch {
		// 分支读取失败：退回旧逻辑
	}
	return lastAssistantRenderLines();
}

export function setupJumpToReplyStart(pi: ExtensionAPI): void {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		// 防御顺序变化：若 pi 改成先 start 后 shutdown（旧会话的 shutdown
		// 在新会话 start 之后才跑），shutdown 里清 sharedTui 会把新会话刚
		// 写入的引用清掉。所以重置放在 start 开头无条件做，shutdown 只管 widget。
		sharedTui = undefined;
		// 借一个 0 行的 widget 拿到 TUI 引用（不占任何屏幕高度）
		ctx.ui.setWidget(WIDGET_KEY, (tui) => {
			sharedTui = tui;
			return EMPTY_VIEW;
		});
	});

	pi.on("agent_settled", (_event, ctx) => {
		if (!FEATURES.jumpToReplyStart) return;
		const tui = sharedTui;
		if (!tui) return;
		const bridge = tui as unknown as ScrollBridge;
		// regular 模式没有 scroll view：没有 isFollowingOutput 就直接跳过
		if (typeof bridge.isFollowingOutput !== "boolean") return;
		if (typeof bridge.scrollToPrompt !== "function") return;
		const viewportHeight = viewportHeightOf(bridge);
		const renderedLines = replyLinesFor(ctx);
		if (
			!shouldJumpToReplyStart({
				following: bridge.isFollowingOutput,
				viewportHeight,
				renderedLines,
			})
		) {
			return;
		}
		const direction = replyStartScrollDirection(renderedLines, viewportHeight);
		const before = (bridge as { viewportTop?: number }).viewportTop;
		try {
			// 首行在视口上方 → -1；首行还在视口内（70%~100%）→ +1，
			// 否则 -1 会越过它命中上一条用户消息。
			bridge.scrollToPrompt(direction);
		} catch {
			// pi 内部结构变了就静默放弃，不影响会话
		}
	});

	pi.on("session_shutdown", (_event, ctx) => {
		// 只清 widget，不清 sharedTui：见 session_start 里的顺序防御注释，
		// 避免旧会话的 shutdown 晚于新会话的 start 时误清新会话的 TUI 引用。
		ctx.ui.setWidget(WIDGET_KEY, undefined);
	});
}
