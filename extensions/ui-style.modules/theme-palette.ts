/**
 * 主题调色板注入：把统一色板写进 pi `Theme` 的 token 表（`fgAnsi` / `bgAnsi`），
 * 可应用、可还原。
 *
 * 接线：`session_start` 注入、`session_shutdown` 还原；由 `FEATURES.themePalette`
 * 独立开关控制（与「用户消息样式」开关完全解耦——关闭用户消息样式不再连带改全站
 * 配色）。旧 `user-message.ts` 里「用户消息样式 + 全站配色」耦在一起的注入已全部
 * 搬到本模块。
 *
 * 设计要点：
 *   - token 值全部由 `theme.ts` 的新色板派生，`sgr` / `foregroundAnsi` 是唯一出口，
 *     不在这里拼裸 RGB 字面量；
 *   - 复用 `prototype-patch.ts` 的 Map 槽位记账：幂等、只还原仍归我们所有的、任何
 *     路径都清账；
 *   - pi 换外观/换主题名都会新建 Theme 实例，旧实例可能还被某个已渲染的视图拿着，
 *     所以按 token 表逐个记账、restore 时全部还原；判断“是否刷过”也比 token 表
 *     （`ui.theme` 在 pi 里是稳定的代理，换主题时对象本身不变）。
 */

import { foregroundAnsi, rgbColor } from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	PALETTE_ACCENT,
	PALETTE_BAD,
	PALETTE_MUTED,
	PALETTE_WARN,
	userColorFor,
} from "./theme.ts";
import { patchMapSlots, unpatchMapSlots } from "./prototype-patch.ts";

type ColorMode = "truecolor" | "256color";

/** pi `Theme` 里本模块会改写的最小接口（只取需要的字段，方便假 Theme 测试）。 */
export interface PaletteTheme {
	fgAnsi?: Map<string, string>;
	bgAnsi?: Map<string, string>;
	getColorMode?: () => ColorMode;
	appearance?: "dark" | "light";
}

/** 用户消息背景：pi 默认会给 `userMessageBg` 上色，这里改成无背景（与旧行为一致）。 */
const NO_BACKGROUND = "\x1b[49m";

/** 本模块会写入 fg 的 token 名（restore 时逐个还原；键与写入值同源，避免两处手工维护）。 */
const FG_TOKENS = Object.keys(themePaletteFgTokens("truecolor"));
/** 本模块会写入 bg 的 token 名。 */
const BG_TOKENS = Object.keys(themePaletteBgTokens());

/**
 * 统一色板 → 主题 fg token 的 ANSI 值（纯函数，便于测试「角色 → 值」）。
 *
 * `appearance` 只影响用户金（深/浅两版）；其余 token 仍单值。不传按深色。
 */
export function themePaletteFgTokens(
	mode: ColorMode,
	appearance?: "dark" | "light",
): Record<string, string> {
	const fg = (rgb: readonly [number, number, number]) => foregroundAnsi(rgbColor(...rgb), mode);
	return {
		// 用户身份色（黄字无背景；深/浅两版按外观选）。
		userMessageText: fg(userColorFor(appearance)),
		// Markdown 链接 / 行内代码用主色；其余装饰（代码边框 / 引用 / 分隔 / 列表符号）用唯一灰。
		mdCode: fg(PALETTE_ACCENT),
		mdLink: fg(PALETTE_ACCENT),
		mdCodeBlockBorder: fg(PALETTE_MUTED),
		mdQuote: fg(PALETTE_MUTED),
		mdQuoteBorder: fg(PALETTE_MUTED),
		mdHr: fg(PALETTE_MUTED),
		mdListBullet: fg(PALETTE_MUTED),
		// 原生对话框（selectList）与各面板共用主色 / 唯一灰。
		accent: fg(PALETTE_ACCENT),
		muted: fg(PALETTE_MUTED),
		dim: fg(PALETTE_MUTED),
		// 状态三色。
		error: fg(PALETTE_BAD),
		warning: fg(PALETTE_WARN),
		borderMuted: fg(PALETTE_MUTED),
		// 思考正文：唯一灰（斜体由调用方加；标题才用思考色 PALETTE_THINK）。
		thinkingText: fg(PALETTE_MUTED),
	};
}

/** 统一色板 → 主题 bg token 的 ANSI 值。 */
export function themePaletteBgTokens(): Record<string, string> {
	return { userMessageBg: NO_BACKGROUND };
}

/** 已打过补丁的 Theme 的 token 表（pi 换外观会新建实例，旧的也要能还原）。 */
const patchedFgMaps = new Set<Map<string, string>>();
const patchedBgMaps = new Set<Map<string, string>>();
/**
 * 上一次刷过色板的 token 表。
 *
 * **不能比 Theme 对象本身**：pi 的 `ctx.ui.theme` 是个稳定代理（`dist` 里代理到
 * `globalThis[Symbol.for("@earendil-works/pi-coding-agent:theme")]`），换外观/换主题
 * 名时换的是代理背后的 Theme 实例，而每次读 `ui.theme` 拿到的都是同一个代理。
 * 按对象比会把“新实例”误判为“刚刷过”，色板永远刷不到新实例（pi 自己的
 * `userMessageBg` 就带着真实背景回来了——这就是“用户消息有背景”的根因）。
 * token 表（`fgAnsi` / `bgAnsi`）随 Theme 实例一起新建，所以比它才准。
 */
let lastAppliedFg: Map<string, string> | undefined;
let lastAppliedBg: Map<string, string> | undefined;

/**
 * 当前会话的 `ui` 引用：供 markdown transformer 在切换外观后把新 Theme 实例补刷一遍。
 * 无会话（或非 TUI）时为 undefined。
 */
let activeUi: ExtensionContext["ui"] | undefined;

/** 把统一色板刷到当前 Theme 实例（只在换过 token 表时写入；无会话时 no-op）。 */
export function refreshThemePalette(): void {
	const theme = activeUi?.theme as unknown as PaletteTheme | undefined;
	if (theme === undefined) return;
	// 读的就是代理转发后的真实现值（新实例 → 新 Map）；两表都没变就不必重写。
	const fg = theme.fgAnsi;
	const bg = theme.bgAnsi;
	if (fg === undefined && bg === undefined) return;
	if (fg === lastAppliedFg && bg === lastAppliedBg) return;
	applyThemePalette(theme);
}

/**
 * 主题调色板接线：`session_start` 注入、`session_shutdown` 还原。
 * 由 `extension.ts` 按独立的 `FEATURES.themePalette` 调用，与「用户消息样式」开关无关。
 */
export function setupThemePalette(pi: ExtensionAPI): void {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		activeUi = ctx.ui;
		applyThemePalette(ctx.ui.theme as unknown as PaletteTheme);
	});
	pi.on("session_shutdown", () => {
		restoreThemePalette();
		activeUi = undefined;
	});
}

/** 把统一色板写进 Theme（幂等，可多次调用；新外观的实例再 apply 一次即可）。 */
export function applyThemePalette(theme: PaletteTheme): void {
	try {
		const mode = theme.getColorMode?.() ?? "truecolor";
		if (theme.fgAnsi) {
			patchMapSlots(theme.fgAnsi, themePaletteFgTokens(mode, theme.appearance));
			patchedFgMaps.add(theme.fgAnsi);
		}
		if (theme.bgAnsi) {
			patchMapSlots(theme.bgAnsi, themePaletteBgTokens());
			patchedBgMaps.add(theme.bgAnsi);
		}
		lastAppliedFg = theme.fgAnsi;
		lastAppliedBg = theme.bgAnsi;
	} catch {
		// 主题尚未初始化，或 pi 内部结构变化：尽力而为，不炸调用方。
	}
}

/** 还原 `applyThemePalette` 改写的 token（关功能 / 卸载 / 会话结束）。 */
export function restoreThemePalette(): void {
	for (const map of patchedFgMaps) {
		try {
			unpatchMapSlots(map, FG_TOKENS);
		} catch {
			// pi 内部结构变化：尽力而为。
		}
	}
	for (const map of patchedBgMaps) {
		try {
			unpatchMapSlots(map, BG_TOKENS);
		} catch {
			// pi 内部结构变化：尽力而为。
		}
	}
	patchedFgMaps.clear();
	patchedBgMaps.clear();
	lastAppliedFg = undefined;
	lastAppliedBg = undefined;
}
