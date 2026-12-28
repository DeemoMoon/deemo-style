/**
 * 二十、历史问答视图面板（`alt+h` / `/history`）
 *
 * 面板只做三件事：取当前分支的一次快照 → 交给纯逻辑切成轮（`history-view.ts`）→
 * 用 overlay 基建开只读浮层。打开时渲染一次，`n`/`p` 在轮次头之间跳，`a` 取消
 * 最近 60 轮的限制；关掉浮层后行字符串与模型一起释放，不注册任何常驻部件。
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { openOverlay } from "./overlay.ts";
import { panelTheme } from "./panel-chrome.ts";
import { hostSettings, resolveSessionMarkdownLink } from "./pi-host.ts";
import {
	HISTORY_MAX_INNER,
	HISTORY_TURN_CAP,
	buildHistoryItems,
	capHistoryItems,
	historyInnerWidth,
	renderHistoryItems,
	type HistoryItem,
	type HistoryRenderResult,
} from "./history-view.ts";

/** 当前分支条目；拿不到就按空历史处理（不抛给用户）。 */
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

/** 终端列数：浮层宽度按它算（非 TTY 时给一个稳妥的默认值）。 */
function terminalColumns(): number {
	const columns = (process.stdout as { columns?: number }).columns;
	return typeof columns === "number" && columns > 0 ? columns : 100;
}

/** 打开历史问答视图（`alt+h`）。 */
export async function openHistoryPanel(ctx: ExtensionContext, pi?: Pick<ExtensionAPI, "getSettings">): Promise<void> {
	if (ctx.mode !== "tui") return;
	const cwd = ctx.sessionManager?.getCwd?.() || ctx.cwd;
	const links = {
		resolveLink: (href: string) => resolveSessionMarkdownLink(href, cwd),
		showLinkUrls: hostSettings(pi)?.markdown?.showLinkUrls === true,
	};
	const theme = panelTheme(ctx);
	const history = buildHistoryItems(branchEntries(ctx));
	// 首次排版按当前实际宽度（与首帧 rebuild 同宽，命中 layout 缓存，避免历史双渲染）；
	// 传给 openOverlay 的内宽用自然上限，布局时按实时列数夹取，放大后不被初始窄宽锁住。
	const inner = historyInnerWidth(terminalColumns());

	// 轮数超上限时先只渲染最近 60 轮（打开要按一下就必须出画面），按 a 在「全部 / 最近 60」间切换。
	const capped = history.turns > HISTORY_TURN_CAP ? capHistoryItems(history.items, HISTORY_TURN_CAP) : undefined;
	const canToggle = capped !== undefined && capped.droppedTurns > 0;
	let items: readonly HistoryItem[] = capped ? capped.items : history.items;
	let dropped = capped ? capped.droppedTurns : 0;

	// 算轮次位置与画正文用的是同一份排版；只保留当前面板最近一次的结果。
	let layout: { items: readonly HistoryItem[]; width: number; result: HistoryRenderResult } | undefined;
	const layoutAt = (width: number): HistoryRenderResult => {
		if (layout?.items === items && layout.width === width) return layout.result;
		const result = items.length === 0
			? { lines: [theme.fg("muted", "（还没有问答）")], turnStarts: [] }
			: renderHistoryItems(items, { width, theme, links, turns: history.turns });
		layout = { items, width, result };
		return result;
	};

	await openOverlay(ctx, {
		title: () =>
			dropped > 0
				? `历史问答 · 最近 ${history.turns - dropped}/${history.turns} 轮`
				: `历史问答 · ${history.turns} 轮`,
		hint: () =>
			`n/p 跳轮${canToggle ? (dropped > 0 ? " · a 全部" : ` · a 最近 ${HISTORY_TURN_CAP} 轮`) : ""} · ↑↓ 滚动 · PgUp/PgDn 翻页 · g/G 首尾 · Esc 关闭`,
		innerWidth: HISTORY_MAX_INNER,
		lines: layoutAt(inner).lines,
		rebuild: (width) => layoutAt(width).lines,
		// 翻历史默认从最近一轮往回看。
		startAtEnd: true,
		onKey: (data, top) => {
			const anchors = layout?.result.turnStarts ?? [];
			if (data === "n") {
				const next = anchors.find((line) => line > top);
				return next === undefined ? "handled" : { scrollTo: next };
			}
			if (data === "p") {
				const previous = [...anchors].reverse().find((line) => line < top);
				return previous === undefined ? "handled" : { scrollTo: previous };
			}
			if (data === "a" && canToggle) {
				// 切换后把「视口里那一轮」留在视口里：锚点按**轮次号**对齐，
				// 不能按显示集内的序位（截断集与全集的下标差 droppedTurns）。
				const turnNos = (list: readonly HistoryItem[]): number[] =>
					list.filter((entry) => entry.kind === "turn").map((entry) => entry.no);
				const currentNo = turnNos(items)[Math.max(0, anchors.filter((line) => line <= top).length - 1)];
				items = dropped > 0 ? history.items : capped!.items;
				dropped = dropped > 0 ? 0 : capped!.droppedTurns;
				// 用浮层上一次实际排版的宽度，保证锚点位置与即将显示的正文一致。
				const fresh = layoutAt(layout?.width ?? inner);
				const targetIndex = turnNos(items).findIndex((no) => no === currentNo);
				const target = targetIndex >= 0 ? (fresh.turnStarts[targetIndex] ?? 0) : 0;
				return { scrollTo: target, rerender: true };
			}
			return undefined;
		},
	});
}

/** 注册 `alt+h`（快捷键）与 `/history`（命令，用来发现这个视图）。 */
export function setupHistoryPanel(pi: ExtensionAPI): void {
	pi.registerShortcut("alt+h", {
		description: "历史问答视图",
		handler: async (ctx) => {
			await openHistoryPanel(ctx, pi);
		},
	});
	pi.registerCommand("history", {
		description: "以「问题 + 回复正文」的形式回看当前分支的历史",
		handler: async (_args, ctx) => {
			await openHistoryPanel(ctx, pi);
		},
	});
}