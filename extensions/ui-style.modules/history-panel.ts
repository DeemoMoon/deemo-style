/**
 * 二十、历史问答视图面板（`alt+h` / `/history`）
 *
 * 面板只做三件事：取当前分支的一次快照 → 交给纯逻辑切成轮（`history-view.ts`）→
 * 用 overlay 基建开只读浮层。打开时渲染一次，`n`/`p` 在轮次头之间跳，`a` 取消
 * 最近 60 轮的限制；关掉浮层后行字符串与模型一起释放，不注册任何常驻部件。
 */

import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { stripAnsi } from "./ansi.ts";
import { openOverlay } from "./overlay.ts";
import {
	HISTORY_TURN_CAP,
	buildHistoryItems,
	capHistoryItems,
	historyInnerWidth,
	renderHistoryItems,
	type HistoryItem,
} from "./history-view.ts";

/** 拿不到 ctx 主题时的兜底（测试桩 / 非 TUI 场景）。 */
const fallbackTheme = { fg: (_token: string, text: string): string => text } as unknown as Theme;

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

/** 从上一帧屏幕行里找输入框（圆角框）的上边框；从下往上找最后一条以 `╭` 开头的行。 */
function editorTopRow(screenLines: readonly string[]): number | undefined {
	for (let i = screenLines.length - 1; i >= 0; i -= 1) {
		if (stripAnsi(screenLines[i] ?? "").trimStart().startsWith("╭")) return i;
	}
	return undefined;
}

/**
 * 历史问答视图的定位区域：水平仍居中，垂直在「终端顶部 ~ 输入框上边框」之间居中。
 *
 * 扫不到输入框（关了圆角编辑器 / 拿不到屏幕）时按固定 8 行估算底部 dock。
 * 纯函数，方便单测。
 */
export function historyOverlayRegion(
	screenLines: readonly string[],
	terminalRows: number,
	top = 1,
): { top: number; bottom: number } {
	const start = Math.max(0, Math.min(top, Math.max(0, terminalRows - 3)));
	const found = editorTopRow(screenLines);
	const bottom = found ?? terminalRows - 8;
	return { top: start, bottom: Math.max(start + 3, Math.min(terminalRows, Math.floor(bottom))) };
}

/** 终端行数（拿不到给 24 的安全默认值）。 */
function terminalRows(tui: unknown): number {
	const rows = (tui as { terminal?: { rows?: number } }).terminal?.rows;
	return typeof rows === "number" && rows > 0 ? rows : 24;
}

/** `TuiAltScreen.getScreenLines()`（公开方法；测试桩没有就给空数组）。 */
function screenLinesOf(tui: unknown): string[] {
	const fn = (tui as { getScreenLines?: () => string[] }).getScreenLines;
	try {
		const lines = typeof fn === "function" ? fn.call(tui) : [];
		return Array.isArray(lines) ? lines : [];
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
export async function openHistoryPanel(ctx: ExtensionContext): Promise<void> {
	if (ctx.mode !== "tui") return;
	const theme = (ctx.ui as { theme?: Theme }).theme ?? fallbackTheme;
	const history = buildHistoryItems(branchEntries(ctx));
	const inner = historyInnerWidth(terminalColumns());

	// 轮数超上限时先只渲染最近 60 轮（打开要按一下就必须出画面），按 a 在「全部 / 最近 60」间切换。
	const capped = history.turns > HISTORY_TURN_CAP ? capHistoryItems(history.items, HISTORY_TURN_CAP) : undefined;
	const canToggle = capped !== undefined && capped.droppedTurns > 0;
	let items: readonly HistoryItem[] = capped ? capped.items : history.items;
	let dropped = capped ? capped.droppedTurns : 0;

	const render = (width: number) => renderHistoryItems(items, { width, theme, turns: history.turns });
	let anchors: number[] = [];
	const buildView = (width: number): { lines: string[]; anchors: number[] } => {
		if (items.length === 0) return { lines: [theme.fg("muted", "（还没有问答）")], anchors: [] };
		const view = render(width);
		return { lines: view.lines, anchors: view.turnStarts };
	};
	const build = (width: number): string[] => {
		const view = buildView(width);
		anchors = view.anchors;
		return view.lines;
	};

	await openOverlay(ctx, {
		title: () =>
			dropped > 0
				? `历史问答 · 最近 ${history.turns - dropped}/${history.turns} 轮`
				: `历史问答 · ${history.turns} 轮`,
		hint: () =>
			`n/p 跳轮${canToggle ? (dropped > 0 ? " · a 全部" : ` · a 最近 ${HISTORY_TURN_CAP} 轮`) : ""} · ↑↓ 滚动 · PgUp/PgDn 翻页 · g/G 首尾 · Esc 关闭`,
		innerWidth: inner,
		// 水平居中；垂直在「终端顶部 ~ 输入框上边框」之间居中（打开时扫一帧屏幕定位）。
		region: (tui) => historyOverlayRegion(screenLinesOf(tui), terminalRows(tui)),
		// 区域居中后整体再上移 2 行（顶到区域上界为止）：视觉上更"浮"一点。
		regionBias: 2,
		lines: build(inner),
		rebuild: build,
		// 翻历史默认从最近一轮往回看。
		startAtEnd: true,
		onKey: (data, top) => {
			if (data === "n") {
				const next = anchors.find((line) => line > top);
				return next === undefined ? "handled" : { scrollTo: next };
			}
			if (data === "p") {
				const previous = [...anchors].reverse().find((line) => line < top);
				return previous === undefined ? "handled" : { scrollTo: previous };
			}
			if (data === "a" && canToggle) {
				// 切换后把「视口里那一轮」留在视口里：先按旧内容数出当前是第几轮，
				// 换完内容再取同一轮的轮次头做落点（`a` 本来就是最贵的一下，多渲一次可接受）。
				const keep = Math.max(0, anchors.filter((line) => line <= top).length - 1);
				items = dropped > 0 ? history.items : capped!.items;
				dropped = dropped > 0 ? 0 : capped!.droppedTurns;
				const fresh = buildView(inner);
				const target = fresh.anchors[Math.min(keep, Math.max(0, fresh.anchors.length - 1))] ?? 0;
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
			await openHistoryPanel(ctx);
		},
	});
	pi.registerCommand("history", {
		description: "以「问题 + 回复正文」的形式回看当前分支的历史",
		handler: async (_args, ctx) => {
			await openHistoryPanel(ctx);
		},
	});
}