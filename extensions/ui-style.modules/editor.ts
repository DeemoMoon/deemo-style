/**
 * 九、圆角输入框 + 最左侧常驻输入符号 + 工作中呼吸文案
 */

import {
	Loader,
	type EditorTheme,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type {
	ExtensionAPI,
	ExtensionContext,
	KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import {
	CustomEditor,
	keyText,
} from "@earendil-works/pi-coding-agent";
import {
	BOLD_OFF,
	BOLD_ON,
	BREATH_PURPLE_RGB,
	BREATH_YELLOW_RGB,
	mixRgb,
	PALETTE_ACCENT,
	PALETTE_MUTED,
	PALETTE_COMPACTION,
	PALETTE_SUMMARY,
	PALETTE_TOOL_CORE,
	perCharGradient,
	RESET_FG,
	sgr,
	userColorFor,
} from "./theme.ts";
import type { Rgb } from "./theme.ts";
import { cosWave } from "./text.ts";
import { BREATH_PERIOD_MS, subscribeAnimationTick, WORKING_INTERVAL_MS } from "./motion.ts";
import {
	compactionLabel,
	getActiveCompactionReason,
} from "./compaction-state.ts";
import {
	patchPrototypeSlots,
	prototypeOriginal,
	unpatchPrototypeSlots,
} from "./prototype-patch.ts";
import { withPrototypePatch } from "./lifecycle.ts";
import { thinkingBorderRgb } from "./levels.ts";

/**
 * 输入框内左边距：输入符号占 1 列 + 其后 1 个空格，因此符号本身落在
 * BLOCK_INDENT_WIDTH 列（与信息条 / 状态栏 / 工具面板同列）。
 */
const PROMPT_GLYPH_WIDTH = 1;
const PROMPT_WIDTH = PROMPT_GLYPH_WIDTH + 1;

/** 圆角框左右边框各占的列数（render 加框与 handleMouse 坐标回换算共用）。 */
const BORDER_INSET = 1;

/**
 * 转圈符号：月相 8 帧一轮（🌕🌖🌗🌘🌑🌒🌓🌔）。
 *
 * 月相本身就是一轮“旋转”，比点阵盲文更贴话题；emoji 在终端里占 2 列，
 * pi-tui 的 visibleWidth 也算 2 列，所以边框宽度不会错位（已用
 * visibleWidth 逐帧验证）；且不再为帧着色（emoji 自带颜色，SGR 会破坏它）。
 */
const WORKING_FRAMES = ["🌕", "🌖", "🌗", "🌘", "🌑", "🌒", "🌓", "🌔"];

/** 工作文案（无省略号：省略号会和后面的月相/计时挤在一起）。 */
const WORKING_TEXT = "工作中";

/**
 * 滚动呼吸：亮黄 ↔ 暗紫，左侧往右滚一段再滚回来（三角波往返）。
 *
 * 每个字符按“自己的横向位置 + 当前相位”取正弦值，在两种颜色之间插值，
 * 所以整行是一条会横移的渐变带；同一个周期里每个字符都会亮黄→暗紫→亮黄
 * 走一遍，这就是“呼吸”的观感。纯前景色，无背景色，宽度不变。
 *
 * 采样节拍与周期都在 `motion.ts`：节拍 `ANIMATION_TICK_MS`、周期 `BREATH_PERIOD_MS`。
 *
 * 压缩 / 分支指示传自己的 `accent`：节奏照旧，只是两极换成该色与它的提亮版
 * （见下方 `workingMessage`）。
 */

/** 整行跨度上的色带数：0.5 = 行首与行尾恰好是两极，看着最像“滚”。 */
const BREATH_TURNS = 0.5;

/** 三角波：0 → 1 → 0（左右往返）。 */
function breathRoll(elapsedMs: number): number {
	const phase = ((elapsedMs % BREATH_PERIOD_MS) + BREATH_PERIOD_MS) / BREATH_PERIOD_MS % 1;
	return phase < 0.5 ? phase * 2 : (1 - phase) * 2;
}

/** 呼吸文案的提亮幅度（0=原色，1=白）；压缩/分支指示只比原色亮一档。 */
const BREATH_LIGHTEN = 0.45;

/** 把颜色往白里提一档（只抬通道，不改色相）。255 是通道上限，不是颜色值。 */
function lightenRgb(rgb: Rgb, t: number): Rgb {
	const lift = (channel: number): number => Math.round(channel + (255 - channel) * t);
	return [lift(rgb[0]), lift(rgb[1]), lift(rgb[2])] as const;
}

/**
 * 工作中文案：亮黄 ↔ 暗紫 左右滚动的呼吸换色（逐字符着色）。
 *
 * 传 `accent` 时改为在该色与它的提亮版之间呼吸（压缩 / 分支指示用），
 * 色带的暗端就是 `accent` 本身（首字符），所以标题色始终以它为准。
 */
export function workingMessage(elapsedMs: number, text = WORKING_TEXT, accent?: Rgb): string {
	const chars = Array.from(text);
	const roll = breathRoll(elapsedMs);
	const span = Math.max(1, chars.length - 1);
	const from = accent ?? BREATH_YELLOW_RGB;
	const to = accent === undefined ? BREATH_PURPLE_RGB : lightenRgb(accent, BREATH_LIGHTEN);
	const body = perCharGradient(chars, (index) => {
		const phase = roll + (index / span) * BREATH_TURNS;
		return sgr(mixRgb(from, to, cosWave(phase)));
	});
	return `${BOLD_ON}${body}${BOLD_OFF}${RESET_FG}`;
}

/**
 * pi 的两个"元事件"指示器（分支摘要 / 上下文压缩）文案都是英文硬编码：
 *   - `BranchSummaryStatusIndicator`：`Summarizing branch... (esc to cancel)`
 *   - `CompactionStatusIndicator`：`Compacting context... (esc to cancel)`
 * 两个类都**没有从包里导出**，改不到实例。
 *
 * 所以补丁打在它们的基类 `Loader.prototype.updateDisplay` 上，只对
 * `kind` 命中的实例生效——文案换成我们「工作中」那套**呼吸文字**，spinner 换成
 * 月相、节拍换成 `WORKING_INTERVAL_MS`，与正常生成时完全一致。
 * 这两个指示器**不显示时钟/耗时**（压缩耗时另有摘要块在完成后展示）。
 * 其它 Loader（普通加载、重试倒计时等）原样不动。
 */
interface LoaderLike {
	kind?: string;
	message?: string;
	frames?: string[];
	intervalMs?: number;
	restartAnimation?(): void;
	updateDisplay(): void;
	__uiStyleStart?: number;
	__uiStylePatched?: boolean;
	[key: `ui-style:${string}`]: unknown;
}

/** 分支摘要时的文案（压缩文案按原因区分，见 compaction-state.ts 的 `compactionLabel`）。 */
export const BRANCH_SUMMARY_TEXT = "摘要生成中";

/**
 * 指示器标题色：与各自的块标题同色——压缩用压缩族色，分支摘要用摘要色。
 *
 * Loader 补丁只能读 `kind`（没有结构化上下文），所以这张表是 kind → 色的唯一映射。
 */
const STATUS_ACCENT_BY_KIND: Record<string, Rgb> = {
	branchSummary: PALETTE_SUMMARY,
	compaction: PALETTE_COMPACTION,
};

function statusAccentFor(kind: string | undefined): Rgb | undefined {
	return kind === undefined ? undefined : STATUS_ACCENT_BY_KIND[kind];
}

/**
 * 指示器文案。
 *
 * - 分支摘要：固定 `摘要生成中`
 * - 上下文压缩：按共享的 `reason` 区分「压缩上下文中 / 自动压缩中 / 溢出恢复中」
 *   （Loader 补丁拿不到结构化 reason，只能读 summary-blocks 写入的共享状态）
 */
function statusTextFor(kind: string | undefined): string | undefined {
	if (kind === "branchSummary") return BRANCH_SUMMARY_TEXT;
	if (kind === "compaction") return compactionLabel(getActiveCompactionReason(), "running");
	return undefined;
}

/** 打补丁：分支摘要 + 上下文压缩的指示器文案/动画统一成「工作中」那套。 */
export function patchSummaryStatusIndicators(): void {
	const proto = Loader.prototype as unknown as LoaderLike;
	// 必须用 prototypeOriginal（而不是直读 proto.updateDisplay）：本补丁在 factory 期
	// 与每次 session_start 都会重打，直读会抓到上一次的 patched 闭包，套成 patched2→
	// patched1→原生 的逐层叠加链（每多一次 session_start 多一层）。
	const originalUpdateDisplay = prototypeOriginal(proto, "ui-style:loader-status", "updateDisplay");
	const patched = function (this: LoaderLike): void {
		const text = statusTextFor(this.kind);
		if (text !== undefined) {
			if (!this.__uiStylePatched) {
				this.__uiStylePatched = true;
				this.__uiStyleStart = Date.now();
				// 换成工作中的月相与节拍（构造函数里已 start 过一次，这里重启动画）。
				this.frames = [...WORKING_FRAMES];
				this.intervalMs = WORKING_INTERVAL_MS;
				this.restartAnimation?.();
			}
			const elapsed = Date.now() - (this.__uiStyleStart ?? Date.now());
			// 输入框里的指示**只保留月相 + 呼吸文案**（不带时钟/耗时）：这一行紧贴输入框，
			// 数字跳动会干扰打字；耗时由压缩块标题负责展示。
			this.message = `${workingMessage(elapsed, text, statusAccentFor(this.kind))} ${sgr(PALETTE_MUTED)}(${keyText("app.interrupt")} 取消)${RESET_FG}`;
		}
		originalUpdateDisplay.call(this);
	};
	patchPrototypeSlots(proto, "ui-style:loader-status", {
		updateDisplay: patched as unknown as () => void,
	});
}

/** 恢复 pi 原来的指示器文案。 */
export function unpatchSummaryStatusIndicators(): void {
	unpatchPrototypeSlots(
		Loader.prototype as unknown as LoaderLike,
		"ui-style:loader-status",
		["updateDisplay"],
	);
}

const LIST_THEME_PREFIX = "ui-style:select-list";

/** pi 主题里命令菜单的选中文字样式（只用到 selectedText 一项）。 */
interface SelectListTheme {
	selectedText: (text: string) => string;
	[key: `ui-style:${string}`]: unknown;
}

/** 已打过补丁的 selectList 对象（每个 Theme 实例一个）。 */
const patchedListThemes = new Set<SelectListTheme>();

/** 命令菜单选中箭头 → 天青色（可逆：原函数保存在槽位上）。 */
function patchSelectListTheme(selectList: SelectListTheme): void {
	const original = prototypeOriginal(selectList, LIST_THEME_PREFIX, "selectedText");
	patchPrototypeSlots(selectList, LIST_THEME_PREFIX, {
		selectedText: (text: string): string =>
			text.startsWith("→ ")
				? `${sgr(PALETTE_ACCENT)}→ ${RESET_FG}` + original(text.slice(2))
				: original(text),
	});
	patchedListThemes.add(selectList);
}

/** 还原命令菜单的选中箭头颜色（关功能 / 卸载 / 会话结束）。
 *
 * 这个补丁随 `RoundedEditor` 构造才存在（比 session_start 还晚），所以它不走
 * `withPrototypePatch` 的“工厂期打”时序，只在自己的 shutdown 里回滚；
 * session_start 时没有可重打的对象，下一条编辑器的构造就是重打。
 */
function restoreSelectListThemes(): void {
	for (const selectList of patchedListThemes) {
		unpatchPrototypeSlots(selectList, LIST_THEME_PREFIX, ["selectedText"]);
	}
	patchedListThemes.clear();
}

class RoundedEditor extends CustomEditor {
	/** 主题的默认边框色（off / 未知档位用它 → 在 system 主题下就是终端配色）。 */
	private readonly neutralBorder: (text: string) => string;
	/** bash 模式（`!` 开头）：边框与 `»` 都用 bashMode 色。 */
	private readonly paintBash: (text: string) => string;
	/** 当前思考档位（每帧读，档位变了边框色跟着变）。 */
	private readonly getThinkingLevel: () => string;
	/** 当前主题外观（用户金深/浅两版）；每帧读，切外观后 `❯` 跟着变。 */
	private readonly getAppearance: () => "dark" | "light" | undefined;
	/** 本次 render 已经算过的首个非空白字符（borderColor/prompt/firstContentLine 共用）。 */
	private renderLead: string | undefined;
	/** 档位 → 边框上色（按档位缓存，避免每帧重造闭包）。 */
	private borderLevel: string | undefined;
	private borderPaint: ((text: string) => string) | undefined;

	constructor(
		tui: TUI,
		theme: EditorTheme,
		keybindings: KeybindingsManager,
		options: {
			paintBash: (text: string) => string;
			getThinkingLevel: () => string;
			getAppearance?: () => "dark" | "light" | undefined;
		},
	) {
		super(tui, theme, keybindings, { paddingX: PROMPT_WIDTH, embedWorkingStatus: true });
		this.neutralBorder = theme.borderColor;
		this.paintBash = options.paintBash;
		this.getThinkingLevel = options.getThinkingLevel;
		this.getAppearance = options.getAppearance ?? (() => undefined);
		this.refreshBorderPaint();

		// 边框色按**思考档位**自己算（四档映射，见 `thinkingBorderRgb()`）：
		// off/未知 → 终端默认色，minimal·low → 青，medium·high → 黄，xhigh·max → 红；
		// bash 模式（`!` 开头）优先用 bashMode。
		// pi 的 `updateEditorBorderColor()` 仍会往 `borderColor` 里写它自己那套 7 档
		// ramp，这里把 setter 吃掉（只保留 requestRender 带来的重绘），颜色以我们为准。
		Object.defineProperty(this, "borderColor", {
			configurable: true,
			enumerable: true,
			get: () =>
				this.leadingChar() === "!"
					? this.paintBash
					: (this.borderPaint ?? this.neutralBorder),
			set: () => {},
		});

		// 命令菜单的选中箭头 → 用主色；后面的命令名保持主题原来的强调色。
		// 与其他猴子补丁走同一道槽位接缝（prototype-patch.ts）：取真正属于 pi 的
		// selectedText 重建包装，所以同一主题实例下反复 /new、/resume 不会叠加；
		// session_shutdown 时统一还原（旧写法只防叠加、不回滚）。
		patchSelectListTheme(theme.selectList as unknown as SelectListTheme);
	}

	/** 防御性覆盖：pi-tui 当前直接读写 paddingX 字段、不经过这个方法；
	 * 若将来 pi 改为调用 setPaddingX(settings.editorPaddingX)，这里保证内边距不被改掉。 */
	override setPaddingX(_padding: number): void {
		super.setPaddingX(PROMPT_WIDTH);
	}

	/** 档位变了才重算边框上色（映射见 `thinkingBorderRgb()`）。 */
	private refreshBorderPaint(): void {
		const level = this.getThinkingLevel();
		if (this.borderLevel === level) return;
		this.borderLevel = level;
		const rgb = thinkingBorderRgb(level);
		this.borderPaint =
			rgb === undefined ? undefined : (text: string) => `${sgr(rgb)}${text}${RESET_FG}`;
	}

	/**
	 * 第一个非空白字符（`/`/`!`/其他）。
	 *
	 * 逐行扫描、找到就返回（可能跨行——用户把 `/` 敲在第二行也算命令模式），
	 * 不做 `getText().trimStart()`：后者会把整段输入（包括粘贴进来的几十 KB）
	 * 先 join 再复制一遍，而 render 每帧会问一次、borderColor 和 prompt 又各问一次。
	 */
	private leadingChar(): string {
		return this.renderLead ?? this.computeLeadingChar();
	}

	private computeLeadingChar(): string {
		const lines = (this as unknown as { state?: { lines?: string[] } }).state?.lines;
		if (Array.isArray(lines)) {
			for (const line of lines) {
				for (let i = 0; i < line.length; i++) {
					const ch = line[i] ?? "";
					if (ch !== " " && ch !== "\t" && ch !== "\r") return ch;
				}
			}
			return "";
		}
		// 内部结构变化时的兼容路径。
		return this.getText().trimStart().slice(0, 1);
	}

	private prompt(): string {
		const lead = this.leadingChar();
		// 输入符号跟对应内容呼应：`❯` 用户色、`/`（⌘）主色、`!`（»）内置工具族色。
		// 边框颜色另在外层按档位/bashMode 取，二者互不影响。
		if (lead === "/") return `${sgr(PALETTE_ACCENT)}⌘${RESET_FG}`;
		if (lead === "!") return `${sgr(PALETTE_TOOL_CORE)}»${RESET_FG}`;
		return `${sgr(userColorFor(this.getAppearance()))}❯${RESET_FG}`;
	}

	private firstContentLine(line: string): string {
		const padding = " ".repeat(PROMPT_WIDTH);
		if (!line.startsWith(padding)) return line;
		return this.prompt() + " " + line.slice(PROMPT_WIDTH);
	}

	override render(width: number): string[] {
		// 每帧只扫一遍输入：borderColor（2 次）、prompt、firstContentLine 都读缓存。
		this.renderLead = this.computeLeadingChar();
		this.refreshBorderPaint();
		// pi 1.6 的 `Editor.render()` 仍声明为 `string[]`（只有 Box/Markdown/ScrollView 等
		// 改成了 `readonly string[]`），所以直接返回是安全的；一旦上游也改了，
		// 这里要改成 `[...super.render(width)]`（见 README「只读 render」约定）。
		if (width < 8) return super.render(width);

		const inner = super.render(width - BORDER_INSET * 2);
		const autoHeight =
			(this as unknown as { renderedAutocompleteHeight?: number }).renderedAutocompleteHeight ?? 0;
		// [0] 上边框，[1..bottomIndex-1] 内容，[bottomIndex] 下边框，其后是自动补全列表
		const bottomIndex = Math.max(1, inner.length - 1 - autoHeight);
		const border = this.borderColor;
		const side = border("│");

		const lines: string[] = [];
		for (let i = 0; i < inner.length; i++) {
			const line = inner[i] ?? "";
			if (i === 0) {
				lines.push(border("╭") + line + border("╮"));
			} else if (i === bottomIndex) {
				lines.push(border("╰") + line + border("╯"));
			} else if (i < bottomIndex) {
				lines.push(side + (i === 1 ? this.firstContentLine(line) : line) + side);
			} else {
				// 自动补全列表保持在输入框下方；补 1 列缩进，与框内内容对齐
				lines.push(" ".repeat(BORDER_INSET) + line);
			}
		}
		return lines;
	}

	override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		// render 给每行加了左右边框（内容整体右移 1 列），并且是用 width-2 调 super.render：
		// 传给 Editor 的坐标必须同步回“无边框”的空间，否则点正文会偏右一列、
		// 自动补全列表里的点击也会偏移，窄屏下 padding 上限还会算错。
		// 极窄终端下 render 不加框，这里也必须保持一致。
		if (event.width < 8) return super.handleMouse(event);
		return super.handleMouse({
			...event,
			x: Math.max(0, event.x - BORDER_INSET),
			width: Math.max(1, event.width - BORDER_INSET * 2),
		});
	}
}

export function setupRoundedEditor(pi: ExtensionAPI): void {
	// 工厂期就打上，session_start 重打、session_shutdown 恢复：和 extension.ts 的原型补丁
	// 共用同一套生命周期（/tree 的摘要指示器随时可能出现）。
	withPrototypePatch(pi, patchSummaryStatusIndicators, unpatchSummaryStatusIndicators);
	/** 统一动画节拍的退订函数（见 motion.ts 的 subscribeAnimationTick）。 */
	let unsubscribeBreath: (() => void) | undefined;
	let breathingStartedAt = 0;

	const stopBreathing = (): void => {
		unsubscribeBreath?.();
		unsubscribeBreath = undefined;
	};

	const startBreathing = (ctx: ExtensionContext): void => {
		stopBreathing();
		breathingStartedAt = Date.now();
		// 不自己开定时器：跟信息条、沙漏共用 motion.ts 的统一节拍（ANIMATION_TICK_MS），
		// 这样任务期间的整屏重渲染次数不再叠加。
		const paint = (now: number): void => {
			ctx.ui.setWorkingMessage(workingMessage(now - breathingStartedAt));
		};
		paint(Date.now());
		unsubscribeBreath = subscribeAnimationTick("working-message", paint);
	};

	const applyWorkingStyle = (ctx: ExtensionContext): void => {
		ctx.ui.setWorkingIndicator({ frames: WORKING_FRAMES, intervalMs: WORKING_INTERVAL_MS });
		ctx.ui.setWorkingMessage(workingMessage(0));
	};

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		stopBreathing();
		applyWorkingStyle(ctx);
		// 生成/压缩中途切会话（/new、/fork、resize 重绑）不能把呼吸停在第 0 帧。
		// 测试桩 / 老版本 pi 的 ctx 可能没有 isIdle：拿不到就按空闲处理。
		let active = false;
		try {
			active = typeof ctx.isIdle === "function" && !ctx.isIdle();
		} catch {
			active = false;
		}
		if (active) startBreathing(ctx);
		ctx.ui.setEditorComponent((tui, theme, keybindings) =>
			new RoundedEditor(tui, theme, keybindings, {
				paintBash: (text) => ctx.ui.theme.fg("bashMode", text),
				// 每帧读：面板里改档位后，下一次重绘边框色就跟着变。
				getThinkingLevel: () => pi.getThinkingLevel(),
				// 用户金深/浅两版：切外观后 `❯` 跟着变（`userColorFor`）。
				getAppearance: () =>
					(ctx.ui.theme as unknown as { appearance?: "dark" | "light" }).appearance,
			}),
		);
	});

	pi.on("agent_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		startBreathing(ctx);
	});

	pi.on("agent_settled", () => {
		stopBreathing();
	});

	pi.on("session_shutdown", () => {
		stopBreathing();
		// 选中箭头颜色是共享对象上的补丁，随会话收尾一起还原。
		restoreSelectListThemes();
	});
}
