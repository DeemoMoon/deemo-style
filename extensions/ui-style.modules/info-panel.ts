/**
 * 十四、会话信息面板（`alt+i`）
 *
 * 一个带边框、自动居中的 overlay，只有「概览」一段：
 *   - 可改：会话名、模型、思考强度；
 *   - 只读：创建（日期+时刻）、累计用时、轮次/条目、Git 分支、目录、
 *     Token（输入/输出/Total）、缓存（命中/写入/命中率）、费用与来源拆分。
 *
 * 上下文构成与工具/技能/扩展/MCP 资源已拆到独立弹窗（`/context` 与 `alt+r`），本面板不再显示。
 *
 * 为什么用 overlay 而不是再加一行状态栏：状态栏每帧都要重算/重绘，只能放最常
 * 看的几个数；这些"偶尔想确认/顺便改一下"的东西更适合按需弹出。overlay 独占
 * 键盘、关掉就消失，不占常驻空间。
 *
 * 数据口径：
 *   - 创建 → **会话创建时间**（绝对时刻，取自会话 header 时间戳；拿不到时退回 `wallMs`
 *     相对时长）；分支 → `createSessionStatsComputer(getBranch())`（与状态栏同一套增量实现）；
 *   - 模型/思考 → `ctx.model` / `pi.getThinkingLevel()`；Git 分支 → 打开时
 *     `git rev-parse` 一次（非仓库/detached 分别降级）；
 *   - 打开时取一次快照，按 `r` 重新取会话统计/名称（Git 分支只在打开时取一次）。
 *
 * 重绘纪律（避免闪烁）：
 *   - 面板宽高在打开时就定下来，内容变化只重排、不改盒子尺寸；
 *   - 操作结果画在底边框里（不新增内容行），高度不会跳；
 *   - 切换模型是异步的，期间**一帧都不重绘**（以前先画个 "…" 占位，
 *     底边框会闪一下），等 setModel 回来一次性更新。
 *
 * 编辑都是官方 setter，不碰任何配置文件：
 *   - 名称 → `pi.setSessionName()`
 *   - 模型 → `pi.setModel()`（返回 false 表示该 provider 没配凭据）
 *   - 思考 → `pi.setThinkingLevel()`（内部会 clamp 到模型支持的档位）
 * 因此改动**只对本次会话有效**，不会改 settings.json。
 */

import { execFile } from "node:child_process";
import { SelectList, decodePrintableKey, truncateToWidth, visibleWidth, isKeyRelease, matchesKey, type Component, type SelectItem, type TUI, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import { getSelectListTheme, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
	fg24,
	PALETTE_BAD,
	PALETTE_OK,
	PALETTE_WARN,
	RESET_FG,
} from "./theme.ts";
import {
	fitToWidth,
} from "./text.ts";
import {
	dropdownItemsFor,
	filterDropdownItems,
	preservedIndex,
	dropdownCapacity,
} from "./info-panel-dropdown.ts";
import { classifyPanelMouse, dropdownInnerWidth } from "./info-panel-mouse.ts";
import { supportedThinkingLevels } from "./levels.ts";
import { stripAnsi } from "./ansi.ts";
import { filterSessionNameInput, stepSessionDraft } from "./session-name.ts";
import { FRAME_EXTRA, clampScroll, framePanel, readTerminalSize } from "./panel-chrome.ts";

import {
	type BuildOptions,
	type ContentRow,
	DROPDOWN_LAYOUT,
	DROPDOWN_PAD,
	type EditableField,
	FIELDS,
	HINT_EDITING,
	HINT_IDLE,
	MAX_INNER,
	MIN_INNER,
	type SessionInfoView,
	buildSessionInfoRows,
	createSessionInfoCollector,
	cursorAtColumn,
	panelInnerWidth,
	panelViewport,
	reconcileModel,
} from "./info-panel-view.ts";
import {
	modelChangeBlock,
	modelChangeBlockMessage,
	modelKey,
	runModelChange,
	type ModelLike,
} from "./model-selection.ts";
// 拆出后纯渲染/数据 API 留在 info-panel-view.ts（测试与外部直接 import 那里，
// 本模块不再做转出：共享层刚因同样的理由删掉 barrel，见 ADR-0002）。

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

/** 完整括号粘贴的正文；不是完整粘贴时返回 undefined。 */
function bracketedPaste(data: string): string | undefined {
	if (!data.startsWith(PASTE_START) || !data.endsWith(PASTE_END)) return undefined;
	return data.slice(PASTE_START.length, -PASTE_END.length);
}

/** 下拉列表里当前选中项落在 body 的第几行（SelectList 用 → 标记选中行）。 */
function selectedBodyRow(body: readonly string[]): number {
	return body
		.map((line) => stripAnsi(line))
		.findIndex((line) => line.trimStart().startsWith("→"));
}

/** 信息面板光标按码点计数；共享状态机用 UTF-16 码元下标，边界处互转。 */
function codePointToU16(text: string, index: number): number {
	return Array.from(text).slice(0, Math.max(0, index)).join("").length;
}

function u16ToCodePoint(text: string, offset: number): number {
	const clamped = Math.max(0, Math.min(text.length, offset));
	return Array.from(text.slice(0, clamped)).length;
}

class SessionInfoPanel implements Component {
	private readonly collector = createSessionInfoCollector();
	private view: SessionInfoView;
	/** Git 分支名（打开面板时取一次）；undefined = 非仓库/取数失败，行显示 --。 */
	private readonly gitBranch: string | undefined;
	private focus: EditableField = "name";
	private editing = false;
	/** 双击改名：第一次输入/删除就整体替换 */
	private selectAll = false;
	private draft = "";
	private cursor = 0;
	private message: string | undefined;
	private busy = false;
	private top = 0;
	private rows: ContentRow[] = [];
	private width = 0;
	/** 当前打开的下拉（模型 / 思考）；undefined = 没开 */
	private dropdown: { field: EditableField; list: SelectList; query: string; all: SelectItem[]; capacity: number } | undefined;
	/** 下拉在整个面板行里占的区间 [start, end)，用于鼠标 hit-test */
	private dropdownRange: { start: number; end: number } | undefined;
	/** 当前选中项在下拉 body 里的行号（相对 body），供外层视口优先把它露出来。 */
	private dropdownSelectedBody = -1;
	/** 当前选中项在整张内容 rows 里的行号。 */
	private dropdownSelectedRow: number | undefined;
	/** 内容需要重排 / 重绘（requestRender 只标脏，不把宽度清零）。 */
	private dirty = true;
	/** 下一次 render 需要把焦点或下拉选中项带回视口。 */
	private revealPending = true;
	/** 箭头列（下拉打开时用来算 x 偏移） */
	private hits: { field?: EditableField; arrowsCol?: number; valueCol?: number }[] = [];
	/**
	 * 刚切换成功的模型（**渲染状态**，规则在 `reconcileModel` 里）。
	 * `ctx.model` 是实时值，但在 setModel 落地的同一 tick 里可能还是旧值；
	 * 记一份本地权威值，等 ctx 追上后自动失效，避免"按 → 一直停在同一个模型"。
	 */
	private modelOverride: ModelLike | undefined;
	/** 宿主重置（只 dispose、不 close）时置位，供模型变更锁判定旧请求失效。 */
	private readonly resetSignal = { reset: false };

	private readonly theme: Theme;
	private readonly tui: TUI;
	private readonly pi: ExtensionAPI;
	private readonly ctx: ExtensionContext;
	private readonly done: () => void;
	private terminalRows: number;
	/** 面板已关闭：飞行中的异步回调不能再写状态/重绘。 */
	private closed = false;

	constructor(
		theme: Theme,
		tui: TUI,
		pi: ExtensionAPI,
		ctx: ExtensionContext,
		done: () => void,
		gitBranch: string | undefined,
	) {
		this.theme = theme;
		this.tui = tui;
		this.pi = pi;
		this.ctx = ctx;
		this.done = done;
		this.terminalRows = readTerminalSize(tui).rows;
		this.gitBranch = gitBranch;
		this.view = this.collector.collect(ctx, pi.getThinkingLevel(), gitBranch);
	}

	invalidate(): void {
		this.dirty = true;
		this.revealPending = true;
	}

	/** 宿主重置只 dispose 不结算 custom：停止异步回写，并让旧模型请求不再持有锁。 */
	dispose(): void {
		if (this.closed) return;
		this.closed = true;
		this.resetSignal.reset = true;
	}

	render(width: number): string[] {
		// resize 后 alt-screen 的行数会变；用最新值，否则底边框会被截掉。
		const liveRows = readTerminalSize(this.tui).rows;
		if (liveRows !== this.terminalRows) {
			this.terminalRows = liveRows;
			this.revealPending = true;
		}
		// 宽度固定用 overlay 给的值（打开时已按内容算好）：内容变化只重排，不改盒子宽度，
		// 否则换模型后盒子会变窄并在弹窗里左移。
		const effective = Math.max(FRAME_EXTRA + 1, width);
		const widthChanged = this.width > 0 && this.width !== effective;
		this.width = effective;
		// 终端行数变化时 SelectList 的可见容量也要跟着缩/放，但保留 query 与选中项。
		const capacityChanged = this.syncDropdownCapacity();
		if (this.dirty || widthChanged || capacityChanged) {
			this.dirty = false;
			this.rebuild();
		}
		if (widthChanged) this.revealPending = true;
		const viewport = panelViewport(this.terminalRows, this.rows.length);
		if (this.revealPending) {
			this.revealFocus(viewport);
			this.revealPending = false;
		} else {
			// 普通面板滚轮滚动后只做边界夹取，不把位置拉回焦点行。
			this.top = clampScroll(this.top, this.rows.length, viewport);
		}
		// 底边框文案：编辑态 > 最近一次操作结果 > 默认提示。
		// 切换模型是异步的，这期间**不打断**当前文案（以前会闪一下 "…"）。
		const hint = this.editing ? HINT_EDITING : (this.message ?? HINT_IDLE);
		return framePanel(this.rows, this.width - FRAME_EXTRA, this.theme, "会话信息", hint, viewport, this.top);
	}

	/** 组件希望占的宽度（含边框）：由内容最长行决定，供 overlayOptions 居中。 */
	preferredWidth(): number {
		return this.desiredWidth();
	}

	/** 弹窗希望占多宽：内容最长行决定，夹在上下限之间。 */
	private desiredWidth(): number {
		const cols = readTerminalSize(this.tui).cols;
		// 先用一个足够宽的宽度排一遍，量出最长行。
		// 注意：箭头按"总是存在"算——否则切到只有 off 的模型时，思考行失去箭头、
		// 面板变窄，看起来像位置在跳。
		const probe = buildSessionInfoRows(this.view, this.theme, MAX_INNER, {
			...this.buildOptions(MAX_INNER),
			forceArrows: true,
		});
		const widest = probe.reduce(
			(max, row) => Math.max(max, row.minWidth ?? visibleWidth(row.text)),
			0,
		);
		return panelInnerWidth(widest, cols) + FRAME_EXTRA;
	}

	private buildOptions(inner: number): BuildOptions {
		const dropdown = this.dropdown
			? { after: this.dropdown.field, lines: this.dropdownLines(inner) }
			: undefined;
		return {
			focus: this.focus,
			editing: this.editing,
			selectAll: this.selectAll,
			draft: this.draft,
			cursor: this.cursor,
			dropdown,
		};
	}

	/**
	 * 把 SelectList 渲染成"带框的一小段内容行"：
	 * 顶边 + 选中项 + 底边（底边里嵌操作提示和位置）。
	 */
	private dropdownLines(inner: number): string[] {
		const state = this.dropdown;
		if (!state) return [];
		// 内容区 = inner - (左右各 DROPDOWN_PAD + 两边边框 + 两个内空格)
		// = inner - 6；dropdownLines 的 total 也按这个值算，保证顶/中/底等宽。
		const boxInner = dropdownInnerWidth(inner);
		const body = state.list.render(boxInner);
		this.dropdownSelectedBody = selectedBodyRow(body);
		const total = boxInner + DROPDOWN_PAD * 2 + 2;
		const left = " ".repeat(DROPDOWN_PAD);
		const topFill = Math.max(0, total - 4);
		const border = (text: string) => this.theme.fg("borderMuted", text);
		const lines: string[] = [`${border(`${left}╭${"─".repeat(topFill)}╮`)}`];
		for (const line of body) {
			lines.push(
				`${border(`${left}│`)} ${fitToWidth(line, boxInner)} ${border("│")}`,
			);
		}
		const hint = state.query ? ` 过滤：${state.query}` : " ↑↓ 选择 · 输入过滤 · Enter 确认 · Esc 取消";
		const hintText = truncateToWidth(hint, Math.max(0, total - 5), "…");
		const bottomFill = Math.max(0, total - 5 - visibleWidth(hintText));
		lines.push(
			`${border(`${left}╰─`)}${this.theme.fg("muted", hintText)}${border(`${"─".repeat(bottomFill)}╯`)}`,
		);
		return lines;
	}

	private rebuild(): void {
		if (this.width <= 0) return;
		const inner = Math.max(1, this.width - FRAME_EXTRA);
		this.dropdownSelectedBody = -1;
		this.rows = buildSessionInfoRows(this.view, this.theme, inner, this.buildOptions(inner));
		this.hits = this.rows.map((row) => ({
			field: row.field,
			arrowsCol: row.arrowsCol,
			valueCol: row.valueCol,
		}));
		// 下拉占的行区间（紧跟字段行之后，行上有 dropdown 标记）
		let start = -1;
		let end = -1;
		for (let i = 0; i < this.rows.length; i++) {
			if (!this.rows[i]!.dropdown) continue;
			if (start < 0) start = i;
			end = i + 1;
		}
		this.dropdownRange = start >= 0 ? { start, end } : undefined;
		this.dropdownSelectedRow = start >= 0 && this.dropdownSelectedBody >= 0
			? start + 1 + this.dropdownSelectedBody
			: undefined;
	}

	/** 窄/矮终端时重建 SelectList 以适配容量；query 与当前选中项保留。 */
	private syncDropdownCapacity(): boolean {
		const state = this.dropdown;
		if (!state) return false;
		const maxVisible = dropdownCapacity(this.terminalRows);
		if (state.capacity === maxVisible) return false;
		const previous = state.list.getSelectedItem()?.value;
		const items = filterDropdownItems(state.all, state.query);
		const list = new SelectList(items, maxVisible, getSelectListTheme(), DROPDOWN_LAYOUT);
		const kept = preservedIndex(items, previous);
		if (kept >= 0) list.setSelectedIndex(kept);
		this.attachListHandlers(list, state.field);
		state.list = list;
		state.capacity = maxVisible;
		return true;
	}

	/** 状态变化后立即重排，保证鼠标命中（下拉区间 / 行坐标）与视觉同步。 */
	private syncRows(): void {
		if (this.width > 0) this.rebuild();
	}

	/** 收起下拉并同步清掉命中区间，禁止递归重新分类。 */
	private closeDropdown(): void {
		if (this.dropdown === undefined && this.dropdownRange === undefined) return;
		this.dropdown = undefined;
		this.dropdownRange = undefined;
		this.dropdownSelectedBody = -1;
		this.dropdownSelectedRow = undefined;
		this.syncRows();
	}

	/**
	 * 焦点行或下拉选中项留在可见窗口里。
	 *
	 * 下拉打开时**优先选中项**：终端很矮时不可能同时塞下字段行、下拉框和全部可见项；
	 * 只追一个目标也避免整段范围在视口内放不下时 top 来回震荡。
	 */
	private revealFocus(viewport: number): void {
		const range = this.dropdownRange;
		if (
			this.dropdown &&
			this.dropdownSelectedRow !== undefined &&
			range !== undefined &&
			this.dropdownSelectedRow >= range.start &&
			this.dropdownSelectedRow < range.end
		) {
			const selected = this.dropdownSelectedRow;
			if (selected < this.top || selected >= this.top + viewport) {
				// 先试把下拉底部（含过滤词提示）贴到视口底；选中项仍在视口内就用它。
				const bottomTop = clampScroll(range.end - viewport, this.rows.length, viewport);
				if (selected >= bottomTop && selected < bottomTop + viewport) {
					this.top = bottomTop;
				} else if (selected < this.top) {
					this.top = selected;
				} else {
					this.top = selected - viewport + 1;
				}
			}
			this.top = clampScroll(this.top, this.rows.length, viewport);
			return;
		}

		const index = this.rows.findIndex((row) => row.field === this.focus);
		if (index < 0) {
			this.top = clampScroll(this.top, this.rows.length, viewport);
			return;
		}
		if (index < this.top) this.top = index;
		else if (index >= this.top + viewport) this.top = index - viewport + 1;
		this.top = clampScroll(this.top, this.rows.length, viewport);
	}

	handleInput(data: string): void {
		if (isKeyRelease(data)) return;
		// 切换模型期间输入被 busy 挡住；但 Esc/q 仍应能关闭面板，不能让用户被困住。
		// 注意不能放在 dropdown 之前处理，否则 Esc 会关掉整个面板而不是先收起下拉。
		if (this.busy) {
			if (matchesKey(data, "escape") || data === "q" || data === "Q") this.close();
			return;
		}

		// 下拉打开时，按键先交给 SelectList（↑↓/PgUp/PgDn/Enter/Esc 它自己处理）
		if (this.dropdown) {
			if (this.handleDropdownInput(data)) return;
		}

		if (this.editing) {
			this.handleEditInput(data);
			return;
		}

		if (matchesKey(data, "escape") || data === "q" || data === "Q") {
			this.close();
			return;
		}
		if (matchesKey(data, "tab")) {
			this.moveFocus(1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "shift+tab")) {
			this.moveFocus(-1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "up") || data === "k") {
			this.moveFocus(-1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "down") || data === "j") {
			this.moveFocus(1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "return")) {
			if (this.focus === "name") this.startEditing();
			else this.openDropdown(this.focus);
			return;
		}
		if (matchesKey(data, "right") || matchesKey(data, "left")) {
			// 会话名没有"快切"的概念：cycle 对 name 直接 return，
			// 这里给个提示，避免按 ←→ 看起来静默无反应。
			if (this.focus === "name") {
				this.message = this.theme.fg("muted", "Enter 改名，Tab 切换字段");
				this.requestRender();
				return;
			}
			const direction = matchesKey(data, "right") ? 1 : -1;
			void this.cycle(direction);
			return;
		}
		if (data === "r" || data === "R") {
			// 同步快照（时长/分支/会话名…）立即生效；资源清单重扫是异步的，回来再补一次。
			// refresh() 会读 ctx 的守卫 getter（/reload 后会抛，见 withBusy）：
			// 这里不兜底的话，异常会从 handleInput 冒到 pi 的按键分发里。
			try {
				this.refresh();
			} catch (error) {
				this.message = `${fg24(PALETTE_BAD, `× ${String(error)}`)}${RESET_FG}`;
				this.requestRender();
			}
			return;
		}
	}

	// ---- 下拉（模型 / 思考） -------------------------------------------------

	/** 当前模型/思考变更被阻止时的底边框警告；空闲且无在途变更时返回 undefined。 */
	private blockedMessage(): string | undefined {
		const block = modelChangeBlock(this.ctx);
		return block
			? `${fg24(PALETTE_WARN, `⚠ ${modelChangeBlockMessage(block)}`)}${RESET_FG}`
			: undefined;
	}

	/** 模型 / 思考的可选项（label 给列表显示，value 给回写时定位）。 */
	private openDropdown(field: EditableField): void {
		if (field === "name") return;
		const blocked = this.blockedMessage();
		if (blocked) {
			this.message = blocked;
			this.requestRender();
			return;
		}
		const all = dropdownItemsFor(this.view, field);
		if (all.length === 0) {
			this.message = fg24(PALETTE_WARN, "⚠ 没有可选项");
			this.requestRender();
			return;
		}
		const capacity = dropdownCapacity(this.terminalRows);
		const list = new SelectList(all, capacity, getSelectListTheme(), DROPDOWN_LAYOUT);
		const currentKey =
			field === "model"
				? modelKey(this.view.model)
				: this.view.thought;
		const currentIndex = all.findIndex((item) => item.value === currentKey);
		if (currentIndex >= 0) list.setSelectedIndex(currentIndex);
		this.attachListHandlers(list, field);
		this.focus = field;
		this.dropdown = { field, list, query: "", all, capacity };
		this.revealPending = true;
		this.message = undefined;
		this.syncRows();
		this.requestRender();
	}

	/** 下拉打开时的按键：导航键交给 SelectList，其余可打印字符当过滤词。 */
	private handleDropdownInput(data: string): boolean {
		const state = this.dropdown;
		if (!state) return false;

		// Tab 关掉下拉并把焦点交回外层（方便继续 Tab 走）
		if (matchesKey(data, "tab") || matchesKey(data, "shift+tab")) {
			this.closeDropdown();
			return false;
		}

		const isNav =
			matchesKey(data, "up") ||
			matchesKey(data, "down") ||
			matchesKey(data, "pageup" as never) ||
			matchesKey(data, "pagedown" as never) ||
			matchesKey(data, "return") ||
			matchesKey(data, "escape") ||
			data === "\x03";
		if (isNav) {
			state.list.handleInput(data);
			if (this.dropdown) {
				this.revealPending = true;
				this.requestRender();
			}
			return true;
		}

		if (matchesKey(data, "backspace")) {
			if (state.query) {
				// 按 code point 退，不然末尾是 emoji 时会切出半个代理对。
				state.query = Array.from(state.query).slice(0, -1).join("");
				this.applyDropdownFilter(state);
				this.requestRender();
			}
			return true;
		}

		const pasted = bracketedPaste(data);
		if (pasted !== undefined) {
			this.appendDropdownQuery(state, pasted);
			return true;
		}

		const decoded = decodePrintableKey(data);
		if (decoded !== undefined) {
			this.appendDropdownQuery(state, decoded);
			return true;
		}

		// 其余以 ESC 开头的都是功能键序列（方向键变体、Home/End…）：一律忽略，
		// 否则会把 "[C" 这种尾巴当成过滤词。
		if (data.startsWith("\x1b")) return true;

		this.appendDropdownQuery(state, data);
		return true;
	}

	private appendDropdownQuery(state: NonNullable<typeof this.dropdown>, raw: string): void {
		const text = filterSessionNameInput(raw);
		if (!text) return;
		state.query += text;
		this.applyDropdownFilter(state);
		this.requestRender();
	}

	private applyDropdownFilter(state: NonNullable<typeof this.dropdown>): void {
		const previous = state.list.getSelectedItem()?.value;
		const items = filterDropdownItems(state.all, state.query);
		const maxVisible = dropdownCapacity(this.terminalRows);
		// 过滤无匹配时保留空列表（SelectList 会显示 No matching），**不能**回退到
		// state.all——否则 Enter 会误切到当前高亮项。
		const list = new SelectList(items, maxVisible, getSelectListTheme(), DROPDOWN_LAYOUT);
		// 过滤无匹配时 preservedIndex 返回 -1：不要 setSelectedIndex（SelectList 自己显示 No matching）。
		const kept = preservedIndex(items, previous);
		if (kept >= 0) list.setSelectedIndex(kept);
		this.attachListHandlers(list, state.field);
		state.list = list;
		state.capacity = maxVisible;
		this.revealPending = true;
		this.syncRows();
	}

	/**
	 * 给 SelectList 挂上确认 / 取消回调（openDropdown 与 applyDropdownFilter 共用）。
	 * onSelect 里先同步置 busy：busy 要等 applyChoice 的异步函数体执行才置的话，
	 * 连按 Enter 可以重入（applyChoice 结束时会自己复位 busy=false）。
	 */
	private attachListHandlers(list: SelectList, field: EditableField): void {
		list.onSelect = (item) => {
			this.closeDropdown();
			this.revealPending = true;
			this.message = undefined;
			this.busy = true;
			this.requestRender(); // 先把列表收起来
			void this.applyChoice(field, item.value);
		};
		list.onCancel = () => {
			this.closeDropdown();
			this.revealPending = true;
			this.requestRender();
		};
	}

	/**
	 * 「busy=true → try/catch 设置 message → busy=false → refresh(false)」的统一壳。
	 * run 返回成功文案，抛错时统一写成红色 × 提示。
	 * 思考档位这种同步操作也走它：busy 开关一开一关对同步路径无害。
	 */
	private async withBusy(run: () => Promise<string> | string): Promise<void> {
		this.busy = true;
		try {
			this.message = await run();
		} catch (error) {
			this.message = `${fg24(PALETTE_BAD, `× ${String(error)}`)}${RESET_FG}`;
		}
		this.busy = false;
		if (this.closed) return;
		// refresh 会读 ctx 的守卫 getter（/reload 后会抛），必须自己兜底，
		// 否则 void 调用会变成 unhandled rejection 把 pi 进程带走。
		try {
			this.refresh(false);
		} catch (error) {
			this.message = `${fg24(PALETTE_BAD, `× ${String(error)}`)}${RESET_FG}`;
			this.requestRender();
		}
	}

	/** 模型切换的唯一提交路径：检查阻止原因 → 共享 runner → modelOverride → 统一文案。 */
	private async switchModel(target: ModelLike): Promise<string> {
		const blocked = this.blockedMessage();
		if (blocked) return blocked;
		const pi = this.pi;
		const resetSignal = this.resetSignal;
		const ok = await runModelChange(
			this.ctx,
			() => pi.setModel(target as unknown as Parameters<ExtensionAPI["setModel"]>[0]),
			{ wasReset: () => resetSignal.reset },
		);
		// ctx.model 追上前用本地权威值（副作用必须留在 run 里）
		if (ok) this.modelOverride = target;
		return ok
			? `${fg24(PALETTE_OK, `✔ 已切换到 ${target.id}`)}${RESET_FG}`
			: `${fg24(PALETTE_BAD, `× ${target.provider} 未配置凭据，模型未切换`)}${RESET_FG}`;
	}

	/** 应用下拉选择（模型 → setModel，思考 → setThinkingLevel）。 */
	private async applyChoice(field: EditableField, value: string): Promise<void> {
		if (field === "model") {
			const target = this.view.models.find((model) => modelKey(model) === value);
			if (!target) {
				// 找不到目标：onSelect 里已置 busy，这里要复位
				this.busy = false;
				this.requestRender();
				return;
			}
			// 先不渲染：setModel 是异步的，中途重绘会让底边框闪一下
			await this.withBusy(() => this.switchModel(target));
			return;
		}

		// 思考分支是同步的，但 onSelect 已置 busy，经 withBusy 走一遍正好复位
		await this.withBusy(() => {
			const blocked = this.blockedMessage();
			if (blocked) return blocked;
			this.pi.setThinkingLevel(value as Parameters<ExtensionAPI["setThinkingLevel"]>[0]);
			return `${fg24(PALETTE_OK, `✔ 思考强度 → ${value}`)}${RESET_FG}`;
		});
	}

	// ---- 鼠标 ---------------------------------------------------------------

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		const viewport = panelViewport(this.terminalRows, this.rows.length);
		const action = classifyPanelMouse(event, {
			viewport,
			top: this.top,
			rowCount: this.rows.length,
			width: this.width,
			hits: this.hits,
			dropdown: this.dropdownRange,
		});

		if (action.kind === "none") return undefined;
		if (action.kind === "handled-false") return { handled: false };
		if (action.kind === "scroll") {
			// wheelDelta 正值 = 向下滚（与 pi 的约定一致：负值向上）
			const before = this.top;
			this.top = clampScroll(this.top + action.delta, this.rows.length, viewport);
			this.requestRender();
			return { handled: true, render: this.top !== before };
		}
		if (action.kind === "dropdown-close") {
			// 点到下拉外面：press 只同步收起，不递归重分类；后续 click 再按新命中行动一次。
			this.closeDropdown();
			this.requestRender();
			return { handled: true, focus: true };
		}
		// busy 期间（setModel 在途等）鼠标不能绕过按键锁，滚动除外。
		if (this.busy) {
			return action.kind === "handled" ? { handled: true } : { handled: true, focus: true };
		}

		switch (action.kind) {
			case "dropdown-forward": {
				const state = this.dropdown;
				if (!state) return { handled: true };
				// 实际选择只由 click 触发；wheel 只移动高亮，press 由面板吃掉。
				if (event.type !== "click" && event.type !== "wheel") {
					return { handled: true, focus: false };
				}
				const result = state.list.handleMouse({ ...event, ...action.point });
				if (result) {
					this.revealPending = true;
					this.requestRender();
					// 焦点始终留在面板上（不要让 pi 把焦点给列表组件）
					return { ...result, focus: false };
				}
				return { handled: true, focus: false };
			}
			case "arrow":
				// 纯分类对 press 也给出 arrow（测试锁定）；真正的切换只在 click 发生。
				if (event.type !== "click") return { handled: true, focus: true };
				this.focus = action.field;
				this.revealPending = true;
				void this.cycle(action.direction, action.field);
				return { handled: true, focus: true };
			case "open-dropdown":
				if (event.type !== "click") return { handled: true, focus: true };
				this.focus = action.field;
				this.message = undefined;
				this.openDropdown(action.field);
				return { handled: true, focus: true };
			case "rename":
				if (event.type !== "click") return { handled: true, focus: true };
				// 改名只发生在会话名那一行；焦点也切过去（与原实现一致）。
				if (this.focus !== "name") {
					this.focus = "name";
					this.message = undefined;
				}
				this.startEditing(action.selectAll, action.offset);
				return { handled: true, focus: true };
			case "focus":
				if (event.type !== "click") return { handled: true, focus: true };
				if (this.focus !== action.field) {
					this.focus = action.field;
					this.revealPending = true;
					this.message = undefined;
				}
				this.requestRender();
				return { handled: true, focus: true };
			case "handled":
				return { handled: true };
		}
	}

	private handleEditInput(data: string): void {
		const cursorU16 = codePointToU16(this.draft, this.cursor);
		let next = stepSessionDraft(this.draft, cursorU16, data);
		if (next.action === "commit") {
			this.selectAll = false;
			void this.commitName();
			return;
		}
		if (next.action === "cancel") {
			this.editing = false;
			this.selectAll = false;
			this.message = undefined;
			this.requestRender();
			return;
		}
		if (this.selectAll) {
			// 双击全选是信息面板独有的编辑差异：首次文本输入整体替换、退格/删除整体清空，
			// 导航键退出全选；其余按键语义仍完全交给共享状态机。
			const inserted = stepSessionDraft("", 0, data);
			if (inserted.draft !== "") {
				next = inserted;
				this.selectAll = false;
			} else if (
				stepSessionDraft("a", 1, data).draft === "" ||
				stepSessionDraft("a", 0, data).draft === ""
			) {
				next = { draft: "", cursor: 0, action: "stay" };
				this.selectAll = false;
			} else {
				const probe = stepSessionDraft("abc", 1, data);
				if (probe.draft !== "abc" || probe.cursor !== 1) this.selectAll = false;
			}
		}
		this.draft = next.draft;
		this.cursor = u16ToCodePoint(next.draft, next.cursor);
		this.requestRender();
	}

	private startEditing(selectAll = false, clickOffset = -1): void {
		this.editing = true;
		this.selectAll = selectAll;
		this.draft = this.view.sessionName;
		const chars = Array.from(this.draft);
		// 单击定位：把点击列换算成光标下标；否则光标停在末尾
		this.cursor = clickOffset >= 0 ? cursorAtColumn(chars, clickOffset) : chars.length;
		this.revealPending = true;
		this.message = undefined;
		this.requestRender();
	}

	private async commitName(): Promise<void> {
		// 按 code point 截断：否则第 80 个位置落在代理对中间时会存下半截，
		// 会话名从此带上非法字符。
		const name = Array.from(this.draft.replace(/\s+/g, " ").trim()).slice(0, 80).join("");
		if (!name) {
			this.message = fg24(PALETTE_WARN, "⚠ 名称不能为空");
			this.editing = false;
			this.requestRender();
			return;
		}
		// 先退出编辑态再走 withBusy：它内部只重绘一次（ refresh(false) ）
		this.editing = false;
		this.selectAll = false;
		await this.withBusy(() => {
			this.pi.setSessionName(name);
			return `${fg24(PALETTE_OK, "✔ 已更新会话名")}${RESET_FG}`;
		});
	}

	private moveFocus(direction: number): void {
		const index = FIELDS.indexOf(this.focus);
		this.focus = FIELDS[(index + direction + FIELDS.length) % FIELDS.length]!;
		this.revealPending = true;
		this.message = undefined;
	}

	/** ←→：在可选模型 / 思考档位之间循环，并立刻应用。 */
	private async cycle(direction: number, field: EditableField = this.focus): Promise<void> {
		if (field === "name") return;

		const blocked = this.blockedMessage();
		if (blocked) {
			this.message = blocked;
			this.requestRender();
			return;
		}

		if (field === "model") {
			const models = this.view.models;
			if (models.length === 0) {
				this.message = fg24(PALETTE_WARN, "⚠ 没有可用模型");
				this.requestRender();
				return;
			}
			const current = this.view.modelIndex;
			const next =
				current < 0
					? direction > 0
						? 0
						: models.length - 1
					: (current + direction + models.length) % models.length;
			const target = models[next]!;
			// 先不渲染也不清提示：等 setModel 回来一次性更新（中途重绘会闪）
			await this.withBusy(() => this.switchModel(target));
			return;
		}

		const levels = supportedThinkingLevels(this.view.model);
		if (levels.length <= 1) {
			this.message = this.theme.fg("muted", "该模型只有 off");
			this.requestRender();
			return;
		}
		const current = levels.indexOf(this.view.thought as (typeof levels)[number]);
		const next = levels[(Math.max(0, current) + direction + levels.length) % levels.length]!;
		await this.withBusy(() => {
			const blockedAtCommit = this.blockedMessage();
			if (blockedAtCommit) return blockedAtCommit;
			this.pi.setThinkingLevel(next as Parameters<ExtensionAPI["setThinkingLevel"]>[0]);
			return `${fg24(PALETTE_OK, `✔ 思考强度 → ${next}`)}${RESET_FG}`;
		});
	}

	private refresh(clearMessage = true): void {
		if (this.closed) return;
		const next = this.collector.collect(this.ctx, this.pi.getThinkingLevel(), this.gitBranch);
		// 刚切模型时 `ctx.model` 可能还慢一帧，收敛规则在 info-panel-view 的纯函数里。
		const reconciled = reconcileModel(next, this.modelOverride);
		this.modelOverride = reconciled.override;
		this.view = reconciled.view;
		if (clearMessage) this.message = undefined;
		this.requestRender();
	}

	/** 关闭面板：置位后飞行中的异步回调不再碰 TUI。 */
	private close(): void {
		if (this.closed) return;
		this.closed = true;
		this.done();
	}

	/** 内容（焦点 / 草稿 / 提示）变了：标记脏，下一帧按新内容重排并重绘。 */
	private requestRender(): void {
		if (this.closed) return;
		this.dirty = true;
		this.tui.requestRender();
	}
}

// ---- 入口 ------------------------------------------------------------------

/** 打开面板时取一次 Git 分支名；detached 时用短 commit，非仓库/失败返回 undefined。 */
function currentGitBranch(cwd: string): Promise<string | undefined> {
	const run = (args: string[]) =>
		new Promise<string | undefined>((resolve) => {
			execFile("git", args, { cwd, encoding: "utf8", timeout: 1500, windowsHide: true }, (error, stdout) => {
				resolve(error ? undefined : stdout.trim() || undefined);
			});
		});
	return (async () => {
		const branch = await run(["rev-parse", "--abbrev-ref", "HEAD"]);
		if (branch === undefined) return undefined;
		if (branch !== "HEAD") return branch;
		return run(["rev-parse", "--short", "HEAD"]);
	})();
}

/** 打开信息面板（命令与快捷键共用）。 */
async function showSessionInfoPanel(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	isCurrent: () => boolean,
): Promise<void> {
	if (ctx.mode !== "tui") return;

	// Git 分支名：打开面板时取一次（非仓库/失败 → undefined，行显示 --）。
	const cwd = ctx.sessionManager.getCwd() || ctx.cwd;
	const gitBranch = await currentGitBranch(cwd);
	// 等 git 的间隙可能已经 shutdown/reload；旧 ctx 不能再打开浮层。
	if (!isCurrent()) return;

	// overlay 的宽度 = 内容宽度（这样才是"盒子居中"，而不是"文字贴左"）。
	// 宽度只能从 tui 问到，所以先让工厂用 readTerminalSize 算出 size.width（已按终端夹列）。
	// 宿主只解析一次 factory 返回的 options，但内部属性 getter 每帧可重读；
	// 这里宽度保持内容定值（内容变化只重排、不左右跳），终端列由宿主夹取，
	// 实际终端 shrink 后放大能恢复，不额外加宽度机制。
	const size = { width: MIN_INNER + FRAME_EXTRA };

	await ctx.ui.custom(
		(tui, theme, _keybindings, done) => {
			const panel = new SessionInfoPanel(
				theme,
				tui,
				pi,
				ctx,
				() => done(undefined),
				gitBranch,
			);
			size.width = Math.min(
				MAX_INNER + FRAME_EXTRA,
				Math.max(MIN_INNER + FRAME_EXTRA, panel.preferredWidth()),
			);
			return panel;
		},
		{
			overlay: true,
			overlayOptions: () => ({
				width: size.width,
				maxHeight: "95%",
				anchor: "center",
				margin: 1,
			}),
		},
	);
}

export function setupSessionInfoPanel(pi: ExtensionAPI): void {
	let generation = 0;
	if (typeof pi.on === "function") {
		pi.on("session_shutdown", () => {
			generation += 1;
		});
	}
	// 只注册快捷键（不做命令注册：避免和别人的 /info 撞名）
	pi.registerShortcut("alt+i", {
		description: "会话信息面板",
		handler: async (ctx) => {
			const current = generation;
			await showSessionInfoPanel(pi, ctx, () => current === generation);
		},
	});
}

