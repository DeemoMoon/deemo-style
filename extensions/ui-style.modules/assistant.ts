/**
 * 五、助手消息样式（原型补丁：\uE22C 悬挂缩进 / 去背景 / 思考块折叠预览）
 *
 * 补丁打在 AssistantMessageComponent.prototype 上：render 做行级变换（去掉
 * pi 的 outputPad、剥背景色、删代码块围栏行、加图标缩进），updateContent 里
 * 把折叠态 thinking 标签换成带计时的预览，handleMouse 把显示坐标换算回原始
 * 坐标（正文右移 + 围栏行被删都会让命中点偏移）。
 */

import { AssistantMessageComponent } from "@earendil-works/pi-coding-agent";
import { recordRenderedLines, renderedLinesKey } from "./render-stats.ts";
import { applyThinkingHeaders } from "./thinking-preview.ts";
import {
	GUTTER,
	ICON_ASSISTANT_MESSAGE,
	PALETTE_ACCENT,
	PI_OUTPUT_PAD,
	RESET_FG,
	sgr,
	UI_INDENT,
	UI_INDENT_WIDTH,
} from "./theme.ts";
import {
	SIGNATURE_TICK_FAST_MS,
} from "./motion.ts";
import {
	hasVisibleText,
	LEADING_ANSI_SOURCE,
	LEADING_CONTROL,
	stripAnsi,
} from "./ansi.ts";
import type {
	ThinkingContentLike,
} from "./pi-shapes.ts";
import {
	patchPrototypeSlots,
	prototypeOriginal,
	unpatchPrototypeSlots,
} from "./prototype-patch.ts";

/**
 * 助手正文首行前缀：主色（\uE22C）。悬挂缩进宽度由对齐系统的 GUTTER 决定。

 *
 * 注意：**图标后面那个空格也在染色范围内**。这个字形是 PUA（Unicode 宽度属性
 * 是 Ambiguous），不少终端在 CJK 环境下按 2 列渲染，而 pi-tui 只算 1 列；
 * 如果紧接着字形就 RESET_FG，第 2 个“填充格”会留在默认前景色（看上去白），
 * 屏幕上是“左蓝右白”的半截图标。把空格包进颜色里就能盖住（宽度不变）。
 */
const ASSISTANT_PREFIX = `${sgr(PALETTE_ACCENT)}${ICON_ASSISTANT_MESSAGE} ${RESET_FG}`;

/** 行首可能先出现 OSC（例如 pi 的 OSC 133 标记），随后才是左内边距空格。 */
const LEADING_OSC_AND_SPACES = new RegExp(`^(${LEADING_ANSI_SOURCE})( +)`);

interface MouseEventLike {
	x: number;
	y: number;
	width: number;
	height: number;
	[key: string]: unknown;
}

interface RuntimeChild {
	render(width: number): string[];
	/** MouseRegion 包装的 thinking 块带有 child。 */
	child?: RuntimeChild;
	/** Markdown / Text 的文本内容。 */
	text?: string;
}

interface AssistantMessageLike {
	content?: ThinkingContentLike[];
	/** 组件构造时传入的 timestamp：流式为 undefined，历史重建时可能是 ISO 字符串。 */
	timestamp?: string | number;
}

interface RuntimePrototype {
	render(width: number): string[];
	handleMouse?: (event: MouseEventLike) => unknown;
	updateContent?: (message: unknown, isStreaming?: boolean) => void;
	setHideThinkingBlock?: (hide: boolean) => void;
	/** AssistantMessageComponent 的运行时字段（TS 里是 private）。 */
	hideThinkingBlock?: boolean;
	/** 用户显式切换过全局 thinking 可见性（快捷键 / 设置）：之后不再强制折叠。 */
	__piAssistantHideThinkingUserSet?: boolean;
	/** 用户点击后写入的展开/折叠覆盖，键为 thinking runIndex。 */
	thinkingVisibilityOverrides?: Map<number, boolean>;
	markdownTheme?: { codeBlockIndent?: string };
	outputPad?: number;
	isStreaming?: boolean;
	contentContainer?: {
		children?: RuntimeChild[];
		/**
		 * pi-tui `Container` 的运行时布局缓存（1.6+）：`parts[i]` 是第 i 个子组件
		 * 刚渲染出的行数组，`parts[i].length` 就是它的高度。Container.render 每帧
		 * 填好它，直接读就不必再把每个子组件渲染一遍来量高。
		 */
		childLines?: {
			width: number;
			children?: readonly RuntimeChild[];
			parts?: ReadonlyArray<readonly string[]>;
		};
		removeChild?: (component: RuntimeChild) => void;
	};
	/** 渲染缓存失效计数：pi 里所有内容/流式状态变化都经过 updateContent，每次 +1。 */
	__piAssistantStyleVersion?: number;
	/** 最近一次 updateContent 看到的 pi-ai 消息时间戳（number，毫秒）。 */
	__piAssistantStyleTimestamp?: number;
	/** pi 组件自身的时间戳（运行时字段，用于跳回行数定位）。 */
	timestamp?: number | string;
	/** 变换结果缓存：pi 的 ScrollView 每帧全量重渲染，没缓存时逐行正则会反复执行。 */
	__piAssistantStyleCache?: AssistantRenderCache;
	[key: `ui-style:${string}`]: unknown;
}

/**
 * 渲染补丁的缓存：除了输出行，还记录每一行在“未打补丁的原始行数组”里的
 * 下标与水平位移。鼠标事件（点击展开 thinking、点链接）要按原始坐标重新
 * 定位，否则正文右移 + 围栏行被删都会让命中点偏移。
 */
/**
 * 缓存结构版本：/reload 后组件实例上会残留旧代码写入的缓存对象，结构对不上必须作废。
 * 修改 AssistantRenderCache 的字段时记得把它 +1（不改也不会崩，isAssistantCacheValid
 * 还有形状自检兜底，但会白跑一次失效判断）。
 */
const ASSISTANT_CACHE_SCHEMA = 2;

// 流式期间让行缓存按「节拍 ÷2」（motion.ts 的 SIGNATURE_TICK_FAST_MS）失效：
// 思考块的"耗时/扫光/尾窗"是时间驱动的，若整条助手消息一直命中行缓存，子组件
// 根本不会被 render，动画就永远停住；非流式仍是纯 (宽度, 版本) 缓存。

interface AssistantRenderCache {
	/** 结构版本见 ASSISTANT_CACHE_SCHEMA。 */
	schema: number;
	/** 组件的渲染宽度（display width）；鼠标事件的 event.width 要对上它才可信。 */
	width: number;
	version: number;
	/** 流式帧号（非流式固定 0），让时间驱动的子动画有机会重画。 */
	frame: number;
	lines: string[];
	/** 第 k 条输出行对应的原始行下标。 */
	rawLineOf: number[];
	/** 第 k 条输出行相对原始内容的水平位移（前缀宽度 - 被删掉的左内边距）。 */
	lineShift: number[];
	/** 原始行总数（去掉围栏行的空行映射后，鼠标 y 的合法上界）。 */
	rawHeight: number;
}

/**
 * 缓存能否直接复用：结构版本 + 渲染宽度 + 内容版本三者都要对上。
 *
 * 结构版本是给“实例可能带着旧缓存活下来”的路径兜底的。pi 在 `/reload`、`/new`、
 * `/resume`、`/fork` 时会 `rebuildChatFromMessages()` 重建全部消息组件（实例不会跨
 * 这些路径存活），但 `pi -e` 热加载、主题/设置变更后的局部重建等路径不保证换实例。
 * 一旦实例上残留旧代码写入的缓存对象（例如只有 width/version/lines 的旧形状），
 * 只比 width 和 version 会误判为命中，接着读到不存在的字段就崩（rawLineOf[undefined]）。
 * 宁可多一次形状自检，也不要把整条消息打没。
 */
function isAssistantCacheValid(
	cache: AssistantRenderCache | undefined,
	width: number,
	version: number,
	/** 传了就一起比对帧号；鼠标换算不传——它要的正是"上一帧显示的那份布局"。 */
	frame?: number,
): cache is AssistantRenderCache {
	if (cache === undefined) return false;
	if (cache.schema !== ASSISTANT_CACHE_SCHEMA) return false;
	// 形状自检：即使将来忘了 bump schema（比如换字段却没改版本号），也不会
	// 因为读到不存在的字段而抛异常——直接当作未命中重算。
	if (!Array.isArray(cache.lines)) return false;
	if (!Array.isArray(cache.rawLineOf)) return false;
	if (!Array.isArray(cache.lineShift)) return false;
	if (cache.width !== width || cache.version !== version) return false;
	return frame === undefined || cache.frame === frame;
}

/**
 * 一次“思考片段”的计时。unknown 表示进程内没有观测到它的流式过程
 * （历史重放），此时没有可信耗时，只显示“思考”不显示时间。
 */
/** 鼠标换算所需的布局信息（就是渲染缓存里那三样）。 */
export interface MouseLayoutLike {
	rawLineOf: readonly number[];
	lineShift: readonly number[];
	rawHeight: number;
}

/** 换算后的坐标（可直接展开进行原生事件）。 */
export interface RawMouseTarget {
	x: number;
	y: number;
	width: number;
	height?: number;
}

/**
 * 把**显示坐标**换算回「未打补丁时」的坐标。
 *
 * 补丁把正文右移了 GUTTER、思考块右移了 UI_INDENT、还删掉了围栏边框行；鼠标事件的
 * 坐标若不反向换算，点击展开/链接就会整体偏移。三种情况：
 *
 *   - 宽度不足以做缩进（窄屏走原生渲染）→ `undefined`，调用方原样转发；
 *   - 没有可用布局（上一帧没渲染过 / 版本不符）→ 按正文位移近似；
 *   - 有布局 → 用 `rawLineOf[y]` 找回原始行、用 `lineShift[y]` 换算水平位移。
 *
 * 坐标可能小于缩进宽度（点在图标左侧），一律钳到 0，否则会把负坐标传给子组件。
 */
export function mapMouseToRaw(
	event: { x: number; y: number; width: number },
	layout: MouseLayoutLike | undefined,
): RawMouseTarget | undefined {
	if (!Number.isFinite(event.width) || event.width <= GUTTER + 2) return undefined;
	const innerWidth = event.width - GUTTER;
	if (innerWidth <= 0) return undefined;
	const approxX = Math.max(0, event.x - GUTTER);
	if (layout === undefined) return { x: approxX, y: event.y, width: innerWidth };
	const rawY = layout.rawLineOf[event.y];
	if (rawY === undefined) return { x: approxX, y: event.y, width: innerWidth };
	return {
		x: Math.max(0, event.x - (layout.lineShift[event.y] ?? GUTTER)),
		y: rawY,
		width: innerWidth,
		height: layout.rawHeight,
	};
}

/**
 * 去掉助手正文原有的左内边距。Markdown/Text 会先加 outputPad 个空格，
 * 这里把它换成统一的图标缩进。行首的 OSC/CSI 标记（如 OSC 133）原样保留。
 * 同时返回实际删掉的空格数：鼠标坐标要靠它反推水平位移。
 */
function stripLeftPadding(
	line: string,
	padding: number,
): { text: string; removed: number } {
	if (padding <= 0) return { text: line, removed: 0 };
	const match = LEADING_OSC_AND_SPACES.exec(line);
	if (!match) return { text: line, removed: 0 };
	const prefix = match[1] ?? "";
	const spaces = match[2] ?? "";
	const removed = Math.min(padding, spaces.length);
	return {
		text: prefix + spaces.slice(removed) + line.slice(prefix.length + spaces.length),
		removed,
	};
}

/** 代码块围栏边框行：去掉 ANSI 后整行只剩 ```lang 或 ```（代码内容行带缩进，不会误匹配）。 */
const FENCE_BORDER = /^```[A-Za-z0-9_+.-]*$/;
function isFenceBorderLine(line: string): boolean {
	return FENCE_BORDER.test(stripAnsi(line).replace(/\s+$/, ""));
}

/** SGR 序列（ESC [ 数字/分号参数 m）。 */
const SGR_SEQUENCE = /\x1b\[([0-9;]*)m/g;

/**
 * 去掉整行里所有背景色参数（40-47、100-107、48;5;n、48;2;r;g;b），
 * 其余参数（49 重置、前景色、加粗等）原样保留；背景参数与前景参数
 * 混在同一条 SGR 里时也能正确剥离。整条序列只剩背景参数时整条删除。
 */
/**
 * 背景色"可能存在于这一行"的廉价判据。
 *
 * 助手消息里基本没有背景色，而 `SGR_SEQUENCE.replace(回调)` 要逐段解析参数，
 * 500 行带彩码的代码实测 ~6.7ms/帧。先用一条正则扫一遍：命中才进回调。
 * （误命中只是"多解析一行"，代价可忽略。）
 */
const BACKGROUND_HINT = /[\x1b\[;](?:4[0-7]|10[0-7]|48|49)(?![0-9])/;

export function stripBackgroundSgr(line: string): string {
	// 没有背景候选就直接返回，省掉整行解析
	if (!BACKGROUND_HINT.test(line)) return line;
	return line.replace(SGR_SEQUENCE, (sequence: string, params: string): string => {
		if (params === "") return sequence; // ESC[m 等价于重置，保留
		const parts = params.split(";");
		const kept: string[] = [];
		let changed = false;
		for (let i = 0; i < parts.length; ) {
			const part = parts[i] ?? "";
			const code = part === "" ? Number.NaN : Number(part);
			if (code === 38 || code === 48) {
				// 扩展颜色：38;5;n / 38;2;r;g;b（48 同理），参数必须整组消费。
				// mode 缺失/未知时无法判断后续参数归谁，保守起见把剩余参数原样保留、
				// 不再继续解释（否则后续的 41 之类会被误当成新的背景参数删掉）。
				const mode = parts[i + 1];
				if (mode !== "5" && mode !== "2") {
					// 未知 mode：无法判断后续参数归谁，整段原样保留（38/48 都一样）。
					// 以前 48 会直接丢弃尾部，连带把后面的前景参数也丢了。
					kept.push(...parts.slice(i));
					break;
				}
				const take = mode === "5" ? 3 : 5;
				const consumed = parts.slice(i, i + take);
				if (code === 48) changed = true;
				else kept.push(...consumed);
				i += consumed.length;
				continue;
			}
			if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) {
				changed = true;
				i++;
				continue;
			}
			kept.push(part);
			i++;
		}
		if (!changed) return sequence;
		return kept.length === 0 ? "" : `\x1b[${kept.join(";")}m`;
	});
}

/**
 * 一次遍历同时得到两样东西（旧实现是两个函数各自走一遍布局）：
 *
 * - `mask`：行级 thinking 掩码。contentContainer 里被 MouseRegion 包裹的子组件都是
 *   thinking 块（折叠预览或展开正文），它们的行不加 GUTTER，让块左边缘与助手
 *   图标、工具面板同列；
 * - `textLine`：第一条“正文”行的行号。正文是第一个未被 MouseRegion 包裹的
 *   Markdown/Text。`-1` 表示没有正文（不显示图标），`undefined` 表示读不到内部结构。
 *
 * Container.render 会把每个子组件刚渲染出的行记录在 `childLines.parts` 里，
 * 直接复用其长度即可，避免 streaming 时把 thinking 内容重复渲染一遍。
 */
interface AssistantContentLayout {
	mask: boolean[];
	textLine: number | undefined;
}

/**
 * 取 contentContainer 的“子块 + 高度”布局。
 *
 * 用 pi-tui 刚渲染完的布局缓存（`childLines.parts`，1.6+）直接拿每块行数；
 * 缓存对不上（宽度变了 / 还没渲染过）时才兜底逐块 `render` 量高（成本最高）。
 *
 * 更早的 pi-tui 有一个 `mouseLayout` 字段能直接给每块高度，但 1.6.1 与 1.10.0
 * 的实现里都已不存在（本项目也不再支持 1.6 之前的版本），所以这条回退已删。
 */
function contentChildLayout(
	container: NonNullable<RuntimePrototype["contentContainer"]>,
	width: number,
): Array<{ component: RuntimeChild; height: number }> | undefined {
	const lines = container.childLines;
	if (lines && lines.width === width && Array.isArray(lines.parts)) {
		const components = Array.isArray(lines.children)
			? lines.children
			: (container.children ?? []);
		return components.map((component, index) => ({
			component,
			height: lines.parts?.[index]?.length ?? 0,
		}));
	}

	return container.children?.map((child) => ({
		component: child,
		height: child.render(width).length,
	}));
}

function analyzeContentLayout(instance: RuntimePrototype, width: number): AssistantContentLayout {
	const container = instance.contentContainer;
	if (!container) return { mask: [], textLine: undefined };

	const children = contentChildLayout(container, width);
	if (!children) return { mask: [], textLine: undefined };

	const mask: boolean[] = [];
	let textLine: number | undefined = -1;
	let offset = 0;
	for (const { component, height } of children) {
		const isThinking = component.child !== undefined;
		if (
			textLine === -1 &&
			!isThinking &&
			typeof component.text === "string" &&
			component.text.trim()
		) {
			textLine = offset;
		}
		// 此刻的 offset 就是该块的起始行。
		for (let i = 0; i < height; i++) mask.push(isThinking);
		offset += height;
	}
	return { mask, textLine };
}

export function patchAssistantMessageStyle(): void {
	const proto = AssistantMessageComponent.prototype as unknown as RuntimePrototype;

	// 从 original 槽位取 pi 的实现：/reload 时新模块可能先于旧模块的 unpatch 加载，
	// 直接读 proto.render 会把旧补丁当成 original，套出一层旧闭包。
	const originalRender = prototypeOriginal(proto, "ui-style:assistant", "render");
	const originalHandleMouse = prototypeOriginal(proto, "ui-style:assistant", "handleMouse");
	const originalUpdateContent = prototypeOriginal(proto, "ui-style:assistant", "updateContent");
	const originalSetHideThinkingBlock = prototypeOriginal(
		proto,
		"ui-style:assistant",
		"setHideThinkingBlock",
	);

	const patchedRender = function (this: RuntimePrototype, width: number): string[] {
		// 终端极窄时不做缩进，避免行宽溢出。
		if (!Number.isFinite(width) || width <= GUTTER + 2) {
			return originalRender.call(this, width);
		}

		try {
			return renderStyled.call(this, width);
		} catch {
			// pi 改了内部结构（contentContainer / childLines / outputPad …）时，
			// 宁可退回原生渲染，也不要因为一层样式把整条消息打没。
			this.__piAssistantStyleCache = undefined;
			return originalRender.call(this, width);
		}
	};

	/** 实际的行级变换（缓存、去内边距、删围栏行、加图标）。 */
	function renderStyled(this: RuntimePrototype, width: number): string[] {
		// pi 的 ScrollView 每次 requestRender 都会重渲染整个 transcript（不只是
		// 可视区），这里若不缓存，逐行去内边距/背景色的正则会在每个动画帧上
		// 对所有助手消息重复执行。缓存键：宽度 + 内容版本（updateContent 递增）。
		const version = this.__piAssistantStyleVersion ?? 0;
		// 流式中按时间分帧，让思考块的扫光/耗时有机会在帧之间推进。
		const frame = this.isStreaming === true ? Math.floor(Date.now() / SIGNATURE_TICK_FAST_MS) : 0;
		const cache = this.__piAssistantStyleCache;
		if (isAssistantCacheValid(cache, width, version, frame)) {
			// P2：命中即内容/宽度/帧都未变，行数也不变——不必每帧重写两张 Map。
			// 只在 miss（下方）记录；agent_settled 时最后一条回复必然刚 miss 过。
			return cache.lines;
		}

		const contentWidth = Math.max(1, width - GUTTER);
		const lines = originalRender.call(this, contentWidth);
		if (lines.length === 0) {
			// 空消息也要记录（0 行）：否则 lastAssistantRenderLines() 会留着上一条
			// 回复的行数，"整轮结束后跳回回复开头"就会误跳。
			recordRenderedLines(renderedLinesKey(this), 0);
			this.__piAssistantStyleCache = {
				schema: ASSISTANT_CACHE_SCHEMA,
				width,
				version,
				frame,
				lines,
				rawLineOf: [],
				lineShift: [],
				rawHeight: 0,
			};
			return lines;
		}

		const rawPadding =
			typeof this.outputPad === "number" ? this.outputPad : PI_OUTPUT_PAD;
		// 与 Markdown/Text 的 paddingX 上限保持一致，窄屏时不会误删正文缩进。
		const padding = Math.max(0, Math.min(rawPadding, Math.floor((contentWidth - 1) / 2)));

		// thinking 块（折叠预览/展开正文）的行不加 GUTTER：块左边缘与助手图标、
		// 工具面板同列。掩码与行数组同步过滤，保证下标不错位。
		const { mask: thinkMask, textLine } = analyzeContentLayout(this, contentWidth);
		// 围栏行删除依赖“代码内容行带缩进”。用户把 markdown.codeBlockIndent 设为空
		// （或缩进不比 outputPad 宽）时，代码块里作为示例出现的 ``` 行会被误删，
		// 此时宁可不删围栏，也不能吃内容。
		const codeIndent = this.markdownTheme?.codeBlockIndent;
		const fenceRemovalSafe = typeof codeIndent !== "string" || codeIndent.length > padding;

		const bodies: string[] = [];
		const lineThinking: boolean[] = [];
		const rawLineOf: number[] = [];
		const lineShift: number[] = [];
		// 被丢掉的围栏行上可能挂着 pi 的 OSC/CSI 标记（OSC133 zone 开始/结束就挂在
		// 首/末行行首）。标记不能跟着行一起没，先攒着，挂到下一条保留行行首；
		// 没有下一条就归到上一条末尾（与用户消息那边删末尾空行的处理同思路）。
		let pendingMarkers = "";
		for (let i = 0; i < lines.length; i++) {
			const thinking = thinkMask[i] === true;
			const stripped = stripLeftPadding(lines[i] ?? "", padding);
			const body = stripBackgroundSgr(stripped.text);
			// 去掉代码块的围栏边框行（```lang / ```）。渲染器把它们作为独立行输出，
			// 这里过滤掉，只保留缩进 + 语法高亮的代码内容。
			// 只对助手正文生效：thinking 预览/展开正文里的 ``` 是真实内容，删掉会丢字。
			// includes 快路径：绝大多数字符串没有反引号，不必每行 stripAnsi + 正则。
			if (fenceRemovalSafe && !thinking && body.includes("```") && isFenceBorderLine(body)) {
				pendingMarkers += LEADING_CONTROL.exec(body)?.[0] ?? "";
				continue;
			}
			// 思考块用 UI_INDENT（1 列），正文用图标/悬挂缩进（GUTTER 列）。
			const prefixWidth = thinking ? UI_INDENT_WIDTH : GUTTER;
			bodies.push(pendingMarkers === "" ? body : `${pendingMarkers}${body}`);
			pendingMarkers = "";
			lineThinking.push(thinking);
			rawLineOf.push(i);
			lineShift.push(prefixWidth - stripped.removed);
		}
		if (pendingMarkers !== "" && bodies.length > 0) {
			const last = bodies.length - 1;
			bodies[last] = `${bodies[last] ?? ""}${pendingMarkers}`;
		}

		// 图标放在第一条“正文”行上；thinking 行只缩进，不显示图标。
		//
		// textLine === -1 表示整条消息没有正文（只有 thinking / toolCall）。此时
		// 如果继续用 `raw >= textLine` 找下标，-1 会命中下标 0——而 0 是 pi 加在
		// 第一个可见块前面的 Spacer(1)（不是 thinking），结果图标被贴到 spacer 上，
		// 屏幕上就是思考块上方多出一行只有图标的空行。这里对 -1 直接返回 -1
		// （不放图标），并给候选行加上“非 thinking + 有可见文字”的兜底，避免
		// 任何空行/换行 spacer 抢到图标。
		const ghostLine =
			textLine === undefined
				? bodies.findIndex((body, index) => !lineThinking[index] && hasVisibleText(body))
				: textLine < 0
					? -1
					: rawLineOf.findIndex(
							(raw, index) =>
								raw >= textLine &&
								!lineThinking[index] &&
								hasVisibleText(bodies[index] ?? ""),
						);
		const result = bodies.map((body, index) => {
			// 行首的 OSC/CSI 标记（如 OSC 133 zone start/end）必须留在**第 0 列**：
			// pi 的 alt-screen「跳到上一条/下一条消息」是找“行首的 \x1b]133;A”
			// （`TuiAltScreen.scrollToPrompt` 用的是 /^\x1b\]133;A/），如果先加缩进
			// 就会把助手消息从落点里排除。标记是零宽序列，放到缩进前不影响宽度、
			// 也不影响鼠标坐标换算（lineShift 只算可见列）。
			const markers = LEADING_CONTROL.exec(body)?.[0] ?? "";
			const content = markers ? body.slice(markers.length) : body;
			// 思考块与工具面板共用 UI_INDENT，保证两者左边缘始终对齐。
			if (lineThinking[index]) return `${markers}${UI_INDENT}${content}`;
			const prefix = index === ghostLine ? ASSISTANT_PREFIX : " ".repeat(GUTTER);
			return `${markers}${prefix}${content}`;
		});
		recordRenderedLines(renderedLinesKey(this), result.length);
		this.__piAssistantStyleCache = {
			schema: ASSISTANT_CACHE_SCHEMA,
			width,
			version,
			frame,
			lines: result,
			rawLineOf,
			lineShift,
			rawHeight: lines.length,
		};
		return result;
	};

	// 三个"我们打上去的函数"先声明，方便统一交给 patchPrototypeSlots 登记。
	let patchedHandleMouse: RuntimePrototype["handleMouse"];
	let patchedUpdateContent: RuntimePrototype["updateContent"];
	let patchedSetHideThinkingBlock: RuntimePrototype["setHideThinkingBlock"];

	// 正文右移 GUTTER、思考块右移 UI_INDENT、围栏边框行被删：鼠标事件的坐标
	// 都要反向换算回“未打补丁时”的位置，否则点击展开/链接会整体偏移。
	if (originalHandleMouse) {
		patchedHandleMouse = function (this: RuntimePrototype, event: MouseEventLike): unknown {
			try {
				// 布局信息必须与显示宽度、内容版本、结构版本全部对上才能用来换算。
				const cache = this.__piAssistantStyleCache;
				const layout = isAssistantCacheValid(
					cache,
					event.width,
					this.__piAssistantStyleVersion ?? 0,
				)
					? cache
					: undefined;
				const target = mapMouseToRaw(event, layout);
				// undefined = 窄屏走原生渲染，坐标原样转发。
				if (target === undefined) return originalHandleMouse.call(this, event);
				return originalHandleMouse.call(this, { ...event, ...target });
			} catch {
				// 鼠标换算依赖 pi 的私有布局；失败就按原坐标交给 pi，不能把异常抛给输入循环。
				return originalHandleMouse.call(this, event);
			}
		};
	}

	// 重建内容时：用户没显式切换过就默认折叠（尊重设置里的 hideThinkingBlock），
	// 并把折叠态标签换成带计时的自定义标题。
	if (typeof originalUpdateContent === "function") {
		patchedUpdateContent = function (
			this: RuntimePrototype,
			message?: unknown,
			isStreaming?: boolean,
		): void {
			// 本扩展的默认视觉是折叠思考块（给预览+耗时）；pi 的设置
			// hideThinkingBlock 在扩展启用时会被这个默认值覆盖，直到用户按 Ctrl+T
			// 显式切换一次（setHideThinkingBlock 会打上标记，之后不再覆盖）。
			if (!this.__piAssistantHideThinkingUserSet) this.hideThinkingBlock = true;
			// 渲染缓存失效信号：内容重建（包括 thinking 展开/收起、换预览）都经过这里。
			this.__piAssistantStyleVersion = (this.__piAssistantStyleVersion ?? 0) + 1;
			const messageTimestamp = (message as { timestamp?: unknown } | undefined)?.timestamp;
			if (typeof messageTimestamp === "number" && Number.isFinite(messageTimestamp)) {
				this.__piAssistantStyleTimestamp = messageTimestamp;
			}
			originalUpdateContent.call(this, message, isStreaming);
			// pi 的 invalidate() 只带 message 调用（isStreaming 为 undefined），
			// 这里兜底取组件自身的流式状态，避免流式中的思考计时被误标为已结束。
			try {
				applyThinkingHeaders(
					this,
					message as AssistantMessageLike | undefined,
					isStreaming ?? this.isStreaming,
				);
			} catch {
				// 标题/预览只是装饰：失败就保留 pi 自己的标签，不能影响消息本体。
			}
		};
	}

	// 用户显式切换全局 thinking 可见性时打标记（内部会自己调 updateContent）。
	if (typeof originalSetHideThinkingBlock === "function") {
		patchedSetHideThinkingBlock = function (this: RuntimePrototype, hide: boolean): void {
			this.__piAssistantHideThinkingUserSet = true;
			originalSetHideThinkingBlock.call(this, hide);
		};
	}

	const impls: Record<string, (...args: never[]) => unknown> = {
		render: patchedRender as (...args: never[]) => unknown,
	};
	if (patchedHandleMouse) impls.handleMouse = patchedHandleMouse as (...args: never[]) => unknown;
	if (patchedUpdateContent) {
		impls.updateContent = patchedUpdateContent as (...args: never[]) => unknown;
	}
	if (patchedSetHideThinkingBlock) {
		impls.setHideThinkingBlock = patchedSetHideThinkingBlock as (...args: never[]) => unknown;
	}
	patchPrototypeSlots(proto, "ui-style:assistant", impls);
}

/** 恢复 pi 原来的渲染方法；删除扩展或重启时使用。 */
/**
 * 恢复 pi 原来的方法；删除扩展/重启时使用。
 *
 * 只恢复"当前仍是我们打上去的那个函数"的槽位：`/reload` 时新实例会先打补丁，
 * 旧实例的 shutdown 可能在之后才跑——那时它已经没有所有权了，什么都不该动。
 */
export function unpatchAssistantMessageStyle(): void {
	const proto = AssistantMessageComponent.prototype as unknown as RuntimePrototype;
	// 只恢复"当前槽位上仍是我们的函数"的那些；其余情况（别人改过/没打过）原样不动。
	unpatchPrototypeSlots(proto, "ui-style:assistant", [
		"render",
		"handleMouse",
		"updateContent",
		"setHideThinkingBlock",
	]);
}

