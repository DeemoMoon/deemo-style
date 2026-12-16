/** 按宽度和内容版本缓存渲染行；正文窗口的策略只在 content-window.ts。 */
import { truncateToWidth, type Component } from "@earendil-works/pi-tui";
import { ANIMATION_TICK_MS } from "./motion.ts";

/**
 * 带渲染缓存的视图基类。
 *
 * **pi 1.6 起的只读约定**：`Component.render()` 返回 `readonly string[]`，容器在
 * 子组件未变时会**复用同一个数组**（pi-tui 的 `renderChildLines` 用 `sameLines`
 * 判定，`a === b` 直接走快路径）。
 *
 * 因此这里有一条铁律：**缓存命中就返回同一个数组实例，但永不原地改它**；
 * 内容一变就重新造数组（`renderLines()` 已经返回新数组，`.map()` 又复制一次）。
 * 谁要是 `view.render(w).push(...)` 或者 `lines[i] = ...`，就会让 pi 认为"没变"
 * 而画面冻住——那类改动必须先 `[...lines]` 复制一份。
 */
export abstract class CachedView implements Component {
	private cachedWidth?: number;
	private cachedKey?: string;
	private cachedLines?: string[];

	/**
	 * 本次 render 取的时间戳。**一帧只取一次钟**：`cacheKey()` 与 `renderLines()`
	 * 看到的是同一个 `now`，要按节拍变号的子类用它（别在 cacheKey 里再读一次钟，
	 * 否则同一帧里两处会差几毫秒，缓存键和画面不同源）。
	 */
	protected renderNow = 0;

	/**
	 * 除宽度之外会影响输出的状态；默认无。
	 * 注意：每次 render 都会调用它（包括命中缓存的那次），子类要保证它便宜；
	 * 需要“算一次给 renderLines 用”的值可以在这里记到字段上。
	 */
	protected cacheKey(_now: number): string {
		return "";
	}

	/**
	 * 时间戳 → 节拍序号。内容不变、节拍跨过一格时缓存键必须变号，否则扫光/耗时会
	 * 停在缓存里。默认用全局统一节拍（`ANIMATION_TICK_MS`，见 motion.ts）。
	 */
	protected tick(now: number, tickMs: number = ANIMATION_TICK_MS): number {
		return Math.floor(now / tickMs);
	}

	invalidate(): void {
		this.cachedWidth = undefined;
		this.cachedKey = undefined;
		this.cachedLines = undefined;
	}

	render(width: number): string[] {
		const now = Date.now();
		this.renderNow = now;
		const key = this.cacheKey(now);
		if (this.cachedLines !== undefined && this.cachedWidth === width && this.cachedKey === key) {
			return this.cachedLines;
		}
		this.cachedWidth = width;
		this.cachedKey = key;
		this.cachedLines = this.renderLines(width).map((line) =>
			truncateToWidth(line, Math.max(1, width), "…"),
		);
		return this.cachedLines;
	}

	/** 子类实现：生成宽度内的行，不用自己截断。 */
	protected abstract renderLines(width: number): string[];
}

/**
 * 宽度 + 内容签名 → 行 的缓存（三.3）。
 *
 * `StatusLineFooter` / `ExecBoxView` 原先各自手写 `cachedWidth/cachedKey/cachedLines`，
 * 这里抽成一份。`get(width, key, compute)` 命中直接返回上次结果；`compute` 只在
 * 宽度或签名变化时调用。
 */
export class WidthKeyCache {
	private width = Number.NaN;
	private key = "";
	private lines: string[] | undefined;

	get(width: number, key: string, compute: () => string[]): string[] {
		if (this.lines !== undefined && this.width === width && this.key === key) return this.lines;
		this.width = width;
		this.key = key;
		this.lines = compute();
		return this.lines;
	}

	invalidate(): void {
		this.lines = undefined;
		this.key = "";
		this.width = Number.NaN;
	}
}
