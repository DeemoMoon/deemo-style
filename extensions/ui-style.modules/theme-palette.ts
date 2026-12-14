/**
 * 主题调色板注入：把统一色板写进 pi `Theme` 的 token 表（`fgAnsi` / `bgAnsi`），
 * 可应用、可还原。
 *
 * 本票是 prefactor：模块具备 apply/restore 能力，但**不注册到扩展生命周期**，
 * 界面外观与现有用例保持不变。后续票才把它接进 `session_start` / `shutdown`，
 * 取代 `user-message.ts` 里那段「用户消息样式 + 全站配色」耦合在一起的注入。
 *
 * 设计要点：
 *   - token 值全部由 `theme.ts` 的新色板派生，`sgr` / `foregroundAnsi` 是唯一出口，
 *     不在这里拼裸 RGB 字面量；
 *   - 复用 `prototype-patch.ts` 的 Map 槽位记账：幂等、只还原仍归我们所有的、任何
 *     路径都清账；
 *   - 与旧 `applyUserMessageTheme` 一样，pi 换外观会新建 Theme 实例，旧实例可能还被
 *     某个已渲染的视图拿着，所以逐个记账、restore 时全部还原。
 */

import { foregroundAnsi, rgbColor } from "@earendil-works/pi-tui";
import {
	PALETTE_ACCENT,
	PALETTE_BAD,
	PALETTE_MUTED,
	PALETTE_USER,
	PALETTE_WARN,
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

/** 本模块会写入 fg 的 token 名（restore 时逐个还原）。 */
const FG_TOKENS = [
	"userMessageText",
	"mdCode",
	"mdCodeBlockBorder",
	"mdLink",
	"mdQuote",
	"mdQuoteBorder",
	"mdHr",
	"mdListBullet",
	"accent",
	"muted",
	"dim",
	"error",
	"warning",
	"borderMuted",
] as const;
/** 本模块会写入 bg 的 token 名。 */
const BG_TOKENS = ["userMessageBg"] as const;

/** 统一色板 → 主题 fg token 的 ANSI 值（纯函数，便于测试「角色 → 值」）。 */
export function themePaletteFgTokens(mode: ColorMode): Record<string, string> {
	const fg = (rgb: readonly [number, number, number]) => foregroundAnsi(rgbColor(...rgb), mode);
	return {
		// 用户身份色（黄字无背景）。
		userMessageText: fg(PALETTE_USER),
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
	};
}

/** 统一色板 → 主题 bg token 的 ANSI 值。 */
export function themePaletteBgTokens(): Record<string, string> {
	return { userMessageBg: NO_BACKGROUND };
}

/** 已打过补丁的 Theme 实例（pi 换外观会新建实例，旧的也要能还原）。 */
const patchedThemes = new Set<PaletteTheme>();

/** 把统一色板写进 Theme（幂等，可多次调用；新外观的实例再 apply 一次即可）。 */
export function applyThemePalette(theme: PaletteTheme): void {
	try {
		const mode = theme.getColorMode?.() ?? "truecolor";
		if (theme.fgAnsi) patchMapSlots(theme.fgAnsi, themePaletteFgTokens(mode));
		if (theme.bgAnsi) patchMapSlots(theme.bgAnsi, themePaletteBgTokens());
		patchedThemes.add(theme);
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
}
