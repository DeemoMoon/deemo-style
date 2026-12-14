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
 *   - pi 换外观会新建 Theme 实例，旧实例可能还被某个已渲染的视图拿着，所以逐个记账、
 *     restore 时全部还原。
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

/** 已打过补丁的 Theme 实例（pi 换外观会新建实例，旧的也要能还原）。 */
const patchedThemes = new Set<PaletteTheme>();
/**
 * 上一次刷过色板的实例。切外观后 pi 会新建 Theme；同一个实例不必每帧重写
 * `fgAnsi`/`bgAnsi`（用户消息的 markdown transformer 每帧都会调到这里）。
 */
let lastAppliedTheme: PaletteTheme | undefined;

/**
 * 当前会话的 `ui` 引用：供 markdown transformer 在切换外观后把新 Theme 实例补刷一遍。
 * 无会话（或非 TUI）时为 undefined。
 */
let activeUi: ExtensionContext["ui"] | undefined;

/** 把统一色板刷到当前 Theme 实例（只在实例变化时写入；无会话时 no-op）。 */
export function refreshThemePalette(): void {
	const theme = activeUi?.theme as unknown as PaletteTheme | undefined;
	if (theme === undefined || theme === lastAppliedTheme) return;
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
		if (theme.fgAnsi) patchMapSlots(theme.fgAnsi, themePaletteFgTokens(mode, theme.appearance));
		if (theme.bgAnsi) patchMapSlots(theme.bgAnsi, themePaletteBgTokens());
		patchedThemes.add(theme);
		lastAppliedTheme = theme;
	} catch {
		// 主题尚未初始化，或 pi 内部结构变化：尽力而为，不炸调用方。
	}
}

/** 还原 `applyThemePalette` 改写的 token（关功能 / 卸载 / 会话结束）。 */
export function restoreThemePalette(): void {
	for (const theme of patchedThemes) {
		try {
			if (theme.fgAnsi) unpatchMapSlots(theme.fgAnsi, FG_TOKENS);
			if (theme.bgAnsi) unpatchMapSlots(theme.bgAnsi, BG_TOKENS);
		} catch {
			// pi 内部结构变化：尽力而为。
		}
	}
	patchedThemes.clear();
	lastAppliedTheme = undefined;
}
