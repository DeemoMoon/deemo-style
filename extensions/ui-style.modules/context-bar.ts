/**
 * 上下文占用色条 + 档位阈值（共享层）
 *
 * 之前状态栏和信息面板各画一套：字形不同（▣□ vs █░）、空槽颜色也不同
 * （[110,110,110] vs [74,74,74]），阈值还各自硬编码。统一到这里。
 */

import { BAD_RED, OK_GREEN, sgr, WARN_YELLOW, RESET_FG } from "./core.ts";
import type { Rgb } from "./core.ts";

/** 占用率/命中率的三档。 */
export type Level = "ok" | "warn" | "bad";

/** 档位阈值：≤50 绿、≤80 黄、其余红。 */
export const LEVEL_OK_AT = 50;
export const LEVEL_WARN_AT = 80;

/** 上下文占用：越高越糟（≥81 红）。 */
export function levelOf(percent: number | null | undefined): Level {
	if (typeof percent !== "number" || !Number.isFinite(percent)) return "ok";
	const clamped = Math.max(0, Math.min(100, percent));
	if (clamped <= LEVEL_OK_AT) return "ok";
	if (clamped <= LEVEL_WARN_AT) return "warn";
	return "bad";
}

/** 档位 → 色条填充色。 */
export const LEVEL_BAR_FILL: Record<Level, Rgb> = {
	ok: OK_GREEN,
	warn: WARN_YELLOW,
	bad: BAD_RED,
};

/**
 * 百分比数字专用的降饱和档位色：高饱和原色在深底上抗锯齿边缘对比强，
 * 笔画视觉上偏粗（显粗不是真的加粗）；数字用柔色，色条保持原饱和度。
 */
export const LEVEL_MUTED: Record<Level, Rgb> = {
	ok: [126, 180, 120],
	warn: [208, 178, 116],
	bad: [228, 122, 110],
};

/**
 * 缓存命中率：**越高越好**（≤50 红、≤80 黄、其余绿）。
 *
 * 注意别和 `levelOf()` 混用：那个是"上下文占用率"，越高越糟。
 * 两者阈值相同、方向相反，写反了就会出现"99.2% 缓存命中显示成红色"。
 */
export function hitRateLevel(rate: number | null | undefined): Level {
	if (typeof rate !== "number" || !Number.isFinite(rate)) return "ok";
	if (rate <= LEVEL_OK_AT) return "bad";
	if (rate <= LEVEL_WARN_AT) return "warn";
	return "ok";
}

/** 档位 → 色条填充色（按百分比取档位）。 */
export function levelRgb(percent: number | null | undefined): Rgb {
	return LEVEL_BAR_FILL[levelOf(percent)];
}

/** 缓存命中率 → 降饱和数字色。 */
export function hitRateMuted(rate: number | null | undefined): Rgb {
	return LEVEL_MUTED[hitRateLevel(rate)];
}

/**
 * 命中率文案（`41.5%`，带档位色）。没有缓存读写时返回 `--`。
 *
 * 子代理的块底行与并行状态行都用它，**别各写一套** `sgr(hitRateMuted(rate)) + toFixed`：
 * 以前两处各写一份，改配色时漏掉一处就会同一屏出现两种绿。
 */
export function hitRateText(rate: number | undefined): string {
	if (rate === undefined) return "--";
	return `${sgr(hitRateMuted(rate))}${rate.toFixed(1)}%${RESET_FG}`;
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
 * （避免"四舍五入多填一格、但该格中点却落在另一档"的边界错位）。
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
	const cached = barCache.get(cacheKey);
	if (cached !== undefined) return cached;
	const glyphs = BAR_GLYPHS[style];
	const known = typeof percent === "number" && Number.isFinite(percent);
	const clamped = known ? Math.max(0, Math.min(100, percent)) : 0;

	const parts: string[] = [];
	for (let i = 0; i < cells; i++) {
		// 填充判定与颜色同口径：都用格子中点对比占用率，不再单独四舍五入算格数
		const midpoint = ((i + 0.5) / cells) * 100;
		const isFilled = known && midpoint <= clamped;
		if (!isFilled) {
			// 未占用：只发射字形，颜色继承调用方（默认前景色）。
			parts.push(glyphs.empty);
			continue;
		}
		parts.push(`${sgr(levelRgb(midpoint))}${glyphs.filled}${RESET_FG}`);
	}
	const value = parts.join("");
	if (barCache.size >= 64) barCache.clear();
	barCache.set(cacheKey, value);
	return value;
}
