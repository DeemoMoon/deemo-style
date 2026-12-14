/**
 * 上下文占用色条 + 档位阈值（共享层）
 *
 * 之前状态栏和信息面板各画一套：字形不同（▣□ vs █░）、空槽颜色也不同
 * （[110,110,110] vs [74,74,74]），阈值还各自硬编码。统一到这里。
 */

import { PALETTE_BAD, PALETTE_OK, PALETTE_WARN, sgr, RESET_FG } from "./theme.ts";
import { lruGet, lruSet } from "./text.ts";
import type { Rgb } from "./theme.ts";

/** 占用率/命中率的三档。 */
export type Level = "ok" | "warn" | "bad";

/**
 * 上下文占用的档位阈值：**<70 成功绿、<90 警告橙、≥90 错误红**（占用率越高越糟）。
 *
 * 颜色用统一色板的 `PALETTE_OK/WARN/BAD`（与 diff、错误、速度、缓存同一语言：
 * 绿 = 安全/成功，橙 = 接近阈值，红 = 超限/错误）。
 * 为什么抬到 70/90：200k 窗口下 80%+ 是很常见的工作区，阈值太低会让橙/红长期
 * 常驻，真到"该压缩了"的时候反而不剩信号。颜色只用来表达"离危险有多远"。
 */
export const CONTEXT_WARN_AT = 70;
export const CONTEXT_BAD_AT = 90;

/** 上下文占用：越高越糟（≥90 红）。 */
export function levelOf(percent: number | null | undefined): Level {
	if (typeof percent !== "number" || !Number.isFinite(percent)) return "ok";
	const clamped = Math.max(0, Math.min(100, percent));
	if (clamped < CONTEXT_WARN_AT) return "ok";
	if (clamped < CONTEXT_BAD_AT) return "warn";
	return "bad";
}

/**
 * 档位 → 颜色：色条的**整条**与百分比文字共用这一套（统一色板）。
 * ok = 成功绿、warn = 警告橙、bad = 错误红（见 theme.ts 的 `PALETTE_OK/WARN/BAD`）。
 */
export const LEVEL_COLORS: Record<Level, Rgb> = {
	ok: PALETTE_OK,
	warn: PALETTE_WARN,
	bad: PALETTE_BAD,
};

/**
 * 缓存命中率：**≥90% 才给成功绿高亮**，其余一律中性（不上色）。
 *
 * 为什么不用橙/红：命中率是性能指标、用户当场无法改变，给它报警只会制造焦虑；
 * 而且它和"上下文占用"方向相反，同屏出现时共用一套红橙绿会互相误读。
 */
export const HIT_RATE_GOOD_AT = 90;

/** 命中率 → 高亮色（不到 90% 返回 undefined = 用调用方的默认文字色）。 */
export function hitRateAccent(rate: number | null | undefined): Rgb | undefined {
	if (typeof rate !== "number" || !Number.isFinite(rate)) return undefined;
	return rate >= HIT_RATE_GOOD_AT ? PALETTE_OK : undefined;
}

/** 上下文百分比 → 色条填充色（按档位）。 */
export function levelRgb(percent: number | null | undefined): Rgb {
	return LEVEL_COLORS[levelOf(percent)];
}

/**
 * 上下文占用**百分比文字**的颜色：与色条同一套档位色（`LEVEL_COLORS`），
 * <70 绿 / 70~89 橙 / ≥90 红。
 */
export function contextPercentRgb(percent: number | null | undefined): Rgb {
	return LEVEL_COLORS[levelOf(percent)];
}

/**
 * 命中率文案（`41.5%`）：≥90% 用成功绿高亮，其余保持默认文字色（不上色）。
 * 没有缓存读写时返回 `--`。
 *
 * 子代理的块底行与并行状态行都用它，**别各写一套**：
 * 以前两处各写一份，改配色时漏掉一处就会同一屏出现两种绿。
 */
export function hitRateText(rate: number | undefined): string {
	if (rate === undefined) return "--";
	const accent = hitRateAccent(rate);
	const text = `${rate.toFixed(1)}%`;
	return accent === undefined ? text : `${sgr(accent)}${text}${RESET_FG}`;
}

/** 色条字形：▣ 实心（占用，按档位上色）/ ❑ 空心（未占用，默认前景色）。 */
export type BarStyle = "box";

const BAR_GLYPHS: Record<BarStyle, { filled: string; empty: string }> = {
	box: { filled: "\u25A3", empty: "\u2751" },
};

/** 已生成的色条缓存：key = `${cells}|${percent}`，填充/配色只随这两个值变。 */
const barCache = new Map<string, string>();

/**
 * 渲染占用率色条：格子的填充判定与颜色统一按"格子中点"口径——
 * 中点 ≤ 占用率才算已占用，已占用格的颜色也按中点取档位，两者天然一致
 * （避免"四舍五入多填一格"的边界错位）。
 *
 * **整条一个颜色**（按整体占用率取档），不再逐格渐变：逐格取档会让一条色条里
 * 同时出现绿/橙/红三种颜色，颜色从"状态信号"退化成"纹理"；现在 <70 绿、
 * <90 橙、≥90 红，一档一色，红色只在真的该压缩时出现。
 *
 * **未占用格子使用调用方的当前前景色（不单独上色）**：
 *   - 没必要为一个空格子再固定一个颜色（`90,90,90` 在浅色主题下也不好看）；
 *   - 也避开了一个渲染坑：状态栏行尾那一格如果是带颜色的字形，终端/pi 的行尾写入
 *     会把它画成默认前景色，看起来"只有最后一格颜色不对"。空格子跟默认色一致，
 *     这个差异就不存在了。
 * 全程只用前景色，不引入背景色。
 */
export function renderContextBar(
	percent: number | null | undefined,
	cells: number,
	style: BarStyle = "box",
): string {
	if (cells <= 0) return "";
	const cacheKey = `${cells}|${percent ?? ""}`;
	const cached = lruGet(barCache, cacheKey);
	if (cached !== undefined) return cached;
	const glyphs = BAR_GLYPHS[style];
	const known = typeof percent === "number" && Number.isFinite(percent);
	const clamped = known ? Math.max(0, Math.min(100, percent)) : 0;

	// 整条共用同一个颜色（按整体占用率取档，见上面的说明）。
	const fillRgb = levelRgb(clamped);
	// 填充数仍按"格子中点"判定，避免四舍五入多填一格。
	let filled = 0;
	if (known) {
		for (let i = 0; i < cells; i++) {
			if (((i + 0.5) / cells) * 100 <= clamped) filled += 1;
		}
	}
	// 整条同色 → 只用一段 SGR 包住所有实心格，别再逐格发 sgr/复位：
	// 每帧每格省下两个转义序列（色条最多几十格，终端解析量也一起降）。
	const value =
		(filled > 0 ? `${sgr(fillRgb)}${glyphs.filled.repeat(filled)}${RESET_FG}` : "") +
		glyphs.empty.repeat(cells - filled);
	lruSet(barCache, cacheKey, value, 64);
	return value;
}
