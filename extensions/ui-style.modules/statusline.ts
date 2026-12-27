/**
 * 十一、输入框下方状态栏（模型(供应商) / 思考强度 / 缓存命中率 + ▣❑ 上下文色条）
 *
 * 统计口径 = 当前分支（getBranch）；每帧渲染只读缓存，重算只发生在
 * message_end / turn_end / session_* 等事件上。
 */

import {
	decodePrintableKey,
	matchesKey,
	truncateToWidth,
	visibleWidth,
	type Component,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { claimPickerPress } from "./picker-coordinator.ts";
import type {
	ExtensionAPI,
	ExtensionContext,
	ReadonlyFooterDataProvider,
	Theme,
} from "@earendil-works/pi-coding-agent";
import {
	CHROME_LEFT_PAD,
	chromeLine,
	chromeSeparator,
	FEATURES,
	fg24,
	INVERSE_OFF,
	INVERSE_ON,
	PALETTE_ACCENT,
	RESET_FG,
	sgr,
} from "./theme.ts";
import { stripAnsi } from "./ansi.ts";
import {
	contextUsageCached,
	fitToWidth,
	truncateBold,
	formatTokens,
	ExtensionStatusText,
} from "./text.ts";
import type {
	ContextUsageLike,
} from "./pi-shapes.ts";
import { WidthKeyCache } from "./tail.ts";
import {
	formatCwd,
	shortenPathLine,
} from "./path-text.ts";
import {
	createSessionStatsComputer,
	emptyStats,
	sessionCreatedAt,
	type SessionStats,
	type StatEntryLike,
} from "./session-stats.ts";
import {
	advertisedSkillNames,
	enabledUnloadedSkills,
	formatSkillCounts,
	loadedSkillName,
	readSkillPrompt,
	type SkillCounts,
} from "./skill-status.ts";
// 注意：缓存命中率是"越高越好"，用 hitRateText（levelOf 是"越高越糟"，别混）
import { contextPercentRgb, hitRateText, renderContextBar } from "./context-bar.ts";
import { GIT_STATUS_TTL_MS, GitStatusPoller } from "./git-status-poller.ts";

/** 色条最少显示 25 格；极窄终端仍允许按现有文案降级。 */
const MIN_BAR_CELLS = 25;

/**
 * 状态栏右侧留白：内容整体再向右缩进一列，让右边缘落在输入框右边框内侧（
 * 左有 CHROME_LEFT_PAD=1、右有这 1 列，两边各留一列）；最后一列空白由终端 2K 清掉。
 */
const STATUS_RIGHT_PAD = 1;

/**
 * 组装 “Ctx 文案 + ▣▣❑❑ 连排色条”，宽度恰好填满 zone 列（右边缘严格对齐）。
 * 百分比数字按占用档位着色。文案逐级降级；放不下 MIN_BAR_CELLS 格时不画色条。
 */
function ctxSegment(
	theme: Theme,
	percent: number | null | undefined,
	percentText: string,
	usedText: string,
	windowText: string,
	zone: number,
): string | undefined {
	// ▣ / ❑ 都是单列宽（当前字体实测；换字体时留意歧义宽度/墨迹大小）。
	// 百分比已知时用状态色；未知（"?"）保持普通文字色。
	const known = typeof percent === "number" && Number.isFinite(percent);
	// 百分比文字的颜色：按占用档位取统一色板（成功绿/警告橙/错误红，见 contextPercentRgb）
	const pctText = known
		? fg24(contextPercentRgb(Math.max(0, Math.min(100, percent))), percentText)
		: percentText;
	const candidates = [
		`Ctx ${usedText}/${windowText} (${pctText})`,
		`${usedText}/${windowText} (${pctText})`,
		pctText,
	];

	for (const label of candidates) {
		// 色条右边缘与第一行严格对齐（未占用格子用默认前景色，不需要再留空白）。
		const cells = zone - visibleWidth(label) - 1;
		if (cells < MIN_BAR_CELLS) continue;
		// 单列宽时右边缘对齐靠 zone 预算本身，gap 恒为 1。
		const gap = 1;
		return `${label}${" ".repeat(gap)}${renderContextBar(percent, cells)}`;
	}

	// 连“最短文案 + 最少格子”都放不下：从短到长挑一个能放下的文案。
	for (const label of [...candidates].reverse()) {
		if (zone >= visibleWidth(label)) return label;
	}
	if (zone <= 0) return undefined;
	return truncateToWidth(pctText, zone, "...");
}


// ---- 会话名原地编辑纯函数 ------------------------------------------------------

/** 过滤输入/粘贴文本：剥 ANSI、换行压成空格、去 C0 控制字符（会话名为单行，防 SGR 注入）。 */
export function filterSessionNameInput(raw: string): string {
	return stripAnsi(raw)
		.replace(/\r\n?|\n/gu, " ")
		.replace(/\t/gu, " ")
		.replace(/[\x00-\x1f\x7f]/gu, "");
}

export type SessionDraftAction = "stay" | "commit" | "cancel";

/** 草稿状态机：cursor 为 UTF-16 码元索引；内部按码点处理，不拆 emoji 代理对。 */
export function stepSessionDraft(
	draft: string,
	cursor: number,
	data: string,
): { draft: string; cursor: number; action: SessionDraftAction } {
	if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) return { draft, cursor, action: "cancel" };
	if (matchesKey(data, "enter")) return { draft, cursor, action: "commit" };

	const cp = Array.from(draft);
	const pos = Math.max(0, Math.min(cp.length, Array.from(draft.slice(0, Math.max(0, cursor))).length));
	const toU16 = (nextCp: string[], nextPos: number): { draft: string; cursor: number; action: SessionDraftAction } => ({
		draft: nextCp.join(""),
		cursor: nextCp.slice(0, nextPos).join("").length,
		action: "stay",
	});
	const insert = (text: string) => {
		const clean = filterSessionNameInput(text);
		if (!clean) return { draft, cursor, action: "stay" as const };
		const add = Array.from(clean);
		const next = [...cp.slice(0, pos), ...add, ...cp.slice(pos)];
		return toU16(next, pos + add.length);
	};

	if (matchesKey(data, "backspace")) {
		if (pos === 0) return { draft, cursor, action: "stay" };
		return toU16([...cp.slice(0, pos - 1), ...cp.slice(pos)], pos - 1);
	}
	if (matchesKey(data, "delete")) {
		if (pos >= cp.length) return { draft, cursor, action: "stay" };
		return toU16([...cp.slice(0, pos), ...cp.slice(pos + 1)], pos);
	}
	if (matchesKey(data, "left")) return toU16(cp, Math.max(0, pos - 1));
	if (matchesKey(data, "right")) return toU16(cp, Math.min(cp.length, pos + 1));
	if (matchesKey(data, "home") || matchesKey(data, "ctrl+a")) return toU16(cp, 0);
	if (matchesKey(data, "end") || matchesKey(data, "ctrl+e")) return toU16(cp, cp.length);
	if (data.startsWith("\x1b[200~") && data.endsWith("\x1b[201~")) {
		return insert(data.slice(6, -6));
	}
	const printable = decodePrintableKey(data);
	if (printable !== undefined) return insert(printable);
	if (!data.startsWith("\x1b") && data.length > 0 && !/[\x00-\x1f\x7f]/u.test(data)) return insert(data);
	return { draft, cursor, action: "stay" };
}

/** 光标感知窗口：左右各取一段保证光标落在可视窗口内；返回光标两侧的文本片段。 */
export function windowSessionDraft(
	draft: string,
	cursor: number,
	maxCols: number,
): { before: string; after: string; startU16: number } {
	const clamped = Math.max(0, Math.min(draft.length, cursor));
	const beforeCp = Array.from(draft.slice(0, clamped));
	const afterCp = Array.from(draft.slice(clamped));
	const budget = Math.max(3, maxCols);
	const leftBudget = Math.max(1, Math.floor(budget / 2));
	let leftUsed = 0, takeL = 0;
	for (let i = beforeCp.length - 1; i >= 0; i -= 1) {
		const w = Math.max(1, visibleWidth(beforeCp[i]!));
		if (leftUsed + w > leftBudget) break;
		leftUsed += w; takeL += 1;
	}
	let rightUsed = 0, takeR = 0;
	const rightBudget = Math.max(1, budget - leftUsed - 1);
	for (let i = 0; i < afterCp.length; i += 1) {
		const w = Math.max(1, visibleWidth(afterCp[i]!));
		if (rightUsed + w > rightBudget) break;
		rightUsed += w; takeR += 1;
	}
	const before = beforeCp.slice(beforeCp.length - takeL).join("");
	return {
		before,
		after: afterCp.slice(0, takeR).join(""),
		startU16: clamped - before.length,
	};
}

function innerWidthFor(width: number): number {
	return Math.max(1, width - CHROME_LEFT_PAD - STATUS_RIGHT_PAD);
}

function draftWindowCols(innerWidth: number): number {
	return Math.max(8, Math.min(48, Math.floor(innerWidth / 2)));
}

/** 按可见列偏移求草稿中的码元索引（点击编辑串移动光标用）。 */
function draftOffsetAtColumn(text: string, col: number): number {
	if (col <= 0) return 0;
	let used = 0, idx = 0;
	for (const ch of text) {
		const w = Math.max(1, visibleWidth(ch));
		if (col < used + w) return idx;
		used += w; idx += ch.length;
	}
	return text.length;
}

class StatusLineFooter implements Component {
	private stats: SessionStats = emptyStats();
	/** 统计到的分支锚点（leaf id）：变了才重算，见 refresh()。 */
	private statsLeafId = "";
	/**
	 * 增量统计器：分支 append-only，所以只累加新增条目（Date.parse 也按对象缓存）。
	 * 一个 turn 内 leaf 会变好几次，全量扫整条分支在长会话下很贵。
	 */
	private readonly computeStats = createSessionStatsComputer();

	/**
	 * 每帧都要用的两个 O(会话规模) 查询。pi 的 getContextUsage() 每次都会重建
	 * 整个会话投影，getSessionName() 会反向遍历所有条目，因此只在 refresh()
	 * 里取，render() 只读缓存。
	 */
	private contextUsage: ContextUsageLike = undefined;
	private sessionName = "";

	/**
	 * cwd 的显示文本缓存（`formatCwd`）。
	 *
	 * `formatCwd` 每帧都要用，但 cwd 在一次会话里基本不变（`/cd` 才会变），
	 * 所以在 refresh() 里算一次，render 只读缓存。
	 */
	private cwdText: { raw: string; short: string } = { raw: "", short: "" };

	/** 系统提示变化才重解析技能清单，不在渲染路径取。 */
	private skillPrompt: string | undefined;
	private advertisedSkills: ReadonlySet<string> | undefined;
	/** 当前分支里已「完全加载」的技能名（从 `<skill>` 块解析）。 */
	private readonly loadedSkills = new Set<string>();
	/** 第二行 `Skill(已载/启用)` 的计数；undefined = 不显示。 */
	private skillCounts: SkillCounts | undefined;

	// 显式字段：不用 TS“参数属性”写法（不可擦除语法，node 的 strip-only / tsc `--erasableSyntaxOnly` 都会报错）。
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly footerData: ReadonlyFooterDataProvider;
	private readonly ctx: ExtensionContext;
	private readonly getThinkingLevel: () => string;
	private readonly unsubscribeBranch: () => void;
	private readonly onOpenModels?: (anchor: { row: number; col: number }) => void;
	private readonly onOpenThinking?: (anchor: { row: number; col: number }) => void;
	private modelHitRange: { start: number; end: number } | undefined;
	private thinkingHitRange: { start: number; end: number } | undefined;
	private sessionHitRange: { start: number; end: number } | undefined;
	private editSegmentRange: { start: number; end: number } | undefined;
	private readonly onRenameSession?: (name: string) => void;
	private editingName = false;
	private draftName = "";
	private draftCursor = 0;
	private previousFocus: Component | null = null;
	private focusedFlag = false;
	private readonly gitPoller: GitStatusPoller;

	constructor(
		tui: TUI,
		theme: Theme,
		footerData: ReadonlyFooterDataProvider,
		ctx: ExtensionContext,
		getThinkingLevel: () => string,
		unsubscribeBranch: () => void,
		onOpenModels?: (anchor: { row: number; col: number }) => void,
		onRenameSession?: (name: string) => void,
		onOpenThinking?: (anchor: { row: number; col: number }) => void,
	) {
		this.tui = tui;
		this.theme = theme;
		this.footerData = footerData;
		this.ctx = ctx;
		this.getThinkingLevel = getThinkingLevel;
		this.unsubscribeBranch = unsubscribeBranch;
		this.onOpenModels = onOpenModels;
		this.onRenameSession = onRenameSession;
		this.onOpenThinking = onOpenThinking;
		this.gitPoller = new GitStatusPoller({
			onUpdate: () => {
				this.revision += 1;
				this.tui.requestRender();
			},
		});
		this.refresh(false);
	}

	/** 重新统计会话的费用、token、缓存命中率，并刷新上下文占用与会话名。 */
	refresh(render = true): void {
		const manager = this.ctx.sessionManager;
		const leafId = manager.getLeafId() ?? "";

		// 统计口径 = 当前分支（getBranch）。getEntries() 是整份会话文件（append-only），
		// 会把被 /tree 切走的分支的计费也算进来。分支锚点变了（新条目 / 切分支 /
		// compaction）才重算；否则连整表浅拷贝都省掉。
		if (leafId !== this.statsLeafId) {
			this.statsLeafId = leafId;
			const branch = manager.getBranch() as unknown as StatEntryLike[];
			this.stats = this.computeStats(
				branch,
				Date.now(),
				sessionCreatedAt(manager),
			);
			// 分支变了才可能新增 `<skill>` 块：顺带重算「完全加载」集合。
			if (FEATURES.statuslineSkills) {
				this.loadedSkills.clear();
				for (const entry of branch) {
					const name = loadedSkillName(entry);
					if (name) this.loadedSkills.add(name);
				}
			}
		}

		this.contextUsage = contextUsageCached(this.ctx);
		this.sessionName = manager.getSessionName() ?? "";
		const cwd = manager.getCwd();
		if (cwd !== this.cwdText.raw) {
			this.cwdText = { raw: cwd, short: formatCwd(cwd) };
		}
		if (FEATURES.statuslineSkills) this.refreshSkillCounts();

		if (render) this.tui.requestRender();
		this.revision += 1;
	}

	dispose(): void {
		this.editingName = false;
		this.draftName = "";
		this.previousFocus = null;
		this.gitPoller.dispose();
		this.unsubscribeBranch();
	}

	get focused(): boolean {
		return this.focusedFlag;
	}
	set focused(value: boolean) {
		this.focusedFlag = value;
		// 焦点被外部切走时自动取消编辑（微任务避免在 setFocus 内重入）。
		if (!value && this.editingName) {
			queueMicrotask(() => {
				if (this.editingName && !this.focusedFlag) this.finishRenameSession(false);
			});
		}
	}

	/** 编辑中让全屏视口把方向键/翻页键交给组件 handleInput。 */
	get capturesViewportInput(): boolean {
		return this.editingName;
	}

	private startRenameSession(): void {
		if (!this.onRenameSession || this.editingName) return;
		this.previousFocus = (this.tui as unknown as { getFocusedComponent?: () => Component | null }).getFocusedComponent?.() ?? null;
		this.draftName = this.sessionName;
		this.draftCursor = this.draftName.length;
		this.editingName = true;
		this.safeSetFocus(this);
		this.tui.requestRender();
	}

	private safeSetFocus(target: Component | null): void {
		try {
			const fn = (this.tui as unknown as { setFocus?: (c: Component | null) => void }).setFocus;
			fn?.call(this.tui, target);
		} catch {
			// 测试桩或无焦点能力的宿主忽略。
		}
	}

	private finishRenameSession(commit: boolean): void {
		if (!this.editingName) return;
		this.editingName = false;
		const draft = this.draftName;
		const prev = this.previousFocus;
		this.draftName = "";
		this.draftCursor = 0;
		this.previousFocus = null;
		if (commit && this.onRenameSession) {
			try {
				this.onRenameSession(draft);
				// sessionManager 已同步写入 session_info，立即读回真实（归一化后）名称。
				this.refresh(false);
			} catch {
				// setter 异常时按未改名恢复显示。
				this.refresh(false);
			}
		}
		this.safeSetFocus(prev);
		this.tui.requestRender();
	}

	handleInput(data: string): void {
		if (!this.editingName) return;
		const next = stepSessionDraft(this.draftName, this.draftCursor, data);
		if (next.action === "commit") {
			this.finishRenameSession(true);
			return;
		}
		if (next.action === "cancel") {
			this.finishRenameSession(false);
			return;
		}
		this.draftName = next.draft;
		this.draftCursor = next.cursor;
		this.tui.requestRender();
	}

	private refreshSkillCounts(): void {
		const prompt = readSkillPrompt(this.ctx);
		if (prompt !== this.skillPrompt) {
			this.skillPrompt = prompt;
			this.advertisedSkills = advertisedSkillNames(prompt);
		}
		this.skillCounts = {
			loaded: this.loadedSkills.size,
			enabled: enabledUnloadedSkills(this.advertisedSkills, this.loadedSkills)?.length,
		};
	}

	/**
	 * 第二行：左侧会话名 • git • 目录，右侧 `Skill(已载/启用)` 从上方 Ctx 文案的起始列开始。
	 * 未显示上下文文案，或对齐后放不下完整技能计数时，给左侧保留整行。
	 */
	private renderInfoLine(
		headParts: readonly string[],
		innerWidth: number,
		separator: string,
		ctxColumn: number | undefined,
	): { line: string; firstSegmentWidth: number } {
		const skillTail = this.skillCounts === undefined ? "" : formatSkillCounts(this.skillCounts);
		const skillWidth = visibleWidth(skillTail);
		const skillColumn = ctxColumn !== undefined && ctxColumn >= 2 && skillWidth > 0 && ctxColumn + skillWidth <= innerWidth
			? ctxColumn
			: undefined;
		const baseBudget = skillColumn === undefined ? innerWidth : skillColumn - 1;

		const visibleParts = headParts.filter((part) => part !== "");
		const firstPartWidth = visibleParts.length > 0 ? visibleWidth(visibleParts[0]!) : 0;
		const head = visibleParts.join(separator);
		const headWidth = visibleWidth(head);
		const headSep = head ? visibleWidth(separator) : 0;
		const cwdLine = shortenPathLine(
			this.cwdText.short,
			Math.max(1, baseBudget - headWidth - headSep),
		);
		let base = [head, cwdLine].filter((part) => part !== "").join(separator);
		const baseWidth = visibleWidth(base);
		// 第一段（会话名 / 编辑草稿）的可点击宽度必须与真正渲染出来的可见前缀同源，
		// 截断时不能覆盖后面的分隔符、目录或 Skill 计数，也不能命中省略号。
		let firstSegmentWidth = headWidth > 0 ? Math.min(firstPartWidth, baseWidth) : 0;
		if (baseWidth > baseBudget) {
			const keptPrefix = baseBudget > 3 ? visibleWidth(truncateToWidth(base, baseBudget - 3, "")) : 0;
			firstSegmentWidth = headWidth > 0 ? Math.min(firstPartWidth, keptPrefix) : 0;
			base = truncateBold(base, baseBudget);
		}
		return {
			line: skillColumn === undefined ? base : `${fitToWidth(base, skillColumn)}${skillTail}`,
			firstSegmentWidth,
		};
	}

	/**
	 * 扩展状态文本（每帧都会用到）。
	 *
	 * `getExtensionStatuses()` 返回的是同一个会被就地修改的 Map，拿不到
	 * “变了没有”的信号；而排序 + 正则清洗 + join 是每帧都重复的纯计算。
	 * 这里用上一次的条目逐项比对，没变就直接用上次结果。
	 */
	private readonly statuses = new ExtensionStatusText();

	/** 渲染缓存（宽度 + 内容签名；数据只在 refresh / git 返回 / 4s TTL 时变）。 */
	private readonly renderCache = new WidthKeyCache();
	/** 数据版本：refresh / git 状态变化时 +1。 */
	private revision = 0;

	private extensionStatusesText(statuses: ReadonlyMap<string, string>): string {
		return this.statuses.update(statuses);
	}

	invalidate(): void {
		this.renderCache.invalidate();
	}

	render(width: number): string[] {
		const theme = this.theme;
		const model = this.ctx.model;
		const thinking = this.getThinkingLevel();
		const statuses = this.footerData.getExtensionStatuses();
		const statusText = statuses.size > 0 ? this.extensionStatusesText(statuses) : "";
		const branch = this.footerData.getGitBranch() ?? "";
		// git 状态的 TTL 是 4s：把它放进 key，保证缓存不会让 git 轮询永久停住。
		const gitBucket = Math.floor(Date.now() / GIT_STATUS_TTL_MS);
		const cacheKey = [
			width,
			this.revision,
			model?.provider ?? "",
			model?.id ?? "",
			thinking,
			branch,
			statusText,
			gitBucket,
			this.editingName ? `${this.draftName}\u0000${this.draftCursor}` : "",
		].join("\u0000");
		return this.renderCache.get(width, cacheKey, () => {
		const text = (value: string) => theme.fg("text", value);
		const separator = chromeSeparator(theme);
		// 缩进之后真正可用的列数，后面所有换行/对齐计算都用它。
		const innerWidth = innerWidthFor(width);

		// ---- 第一行：模型名(供应商) • 思考强度 • 命中率 ----
		const modelName = model ? `${model.id}(${model.provider})` : "no-model";

		const rate = this.stats.hasCache ? this.stats.cacheHitRate : undefined;
		const cache =
			rate === undefined
				? text("Cache --")
				// 命中率越高越好 → 用 hitRateText（别用 levelOf，那是"越高越糟"）
				: text("Cache ") + hitRateText(rate);

		// 费用 / 总 token 已移到会话信息面板（alt+i）。
		// 左侧元信息：模型名(供应商) • 思考强度 • 缓存命中率。
		const metaGroup = [text(modelName), text(thinking), cache].join(separator);

		// 第一行：左侧贴左，右侧贴右；右侧有最低色条长度，左侧过长时再动态扩展。
		const target = innerWidth;

		// 上下文数据（refresh 时算好，这里只读缓存）。
		const usage = this.contextUsage;
		const contextWindow = usage?.contextWindow ?? this.ctx.model?.contextWindow ?? 0;
		const usedText =
			usage?.tokens === null || usage?.tokens === undefined ? "?" : formatTokens(usage.tokens);
		const windowText = contextWindow > 0 ? formatTokens(contextWindow) : "?";

		const percent = usage?.percent;
		const known = typeof percent === "number" && Number.isFinite(percent);
		const percentText = known ? `${percent.toFixed(1)}%` : "?";

		// 最短百分比文案保证 25 格色条；宽终端优先保留完整 Ctx 文案并再放 25 格。
		const minBarZone = visibleWidth(percentText) + 1 + MIN_BAR_CELLS;
		const fullContextLabel = `Ctx ${usedText}/${windowText} (${percentText})`;
		const preferredContextZone = visibleWidth(fullContextLabel) + 1 + MIN_BAR_CELLS;
		// 左侧最大宽度要先给右侧最低色条留位置；极窄终端再由 ctxSegment 降级文案。
		const maxHalf = Math.max(
			1,
			Math.min(
				Math.floor((innerWidth - 1) / 2),
				innerWidth - minBarZone - 1,
			),
		);
		const metaWidth = visibleWidth(metaGroup);
		const metaSafe = metaWidth > maxHalf ? truncateBold(metaGroup, maxHalf) : metaGroup;
		const halfWidth = visibleWidth(metaSafe);
		// 命中区只覆盖实际保留的可见前缀；截断时省略号与其后区域不响应点击。
		const metaKeptPrefix = metaWidth > maxHalf
			? (maxHalf > 3 ? Math.min(halfWidth, visibleWidth(truncateToWidth(metaGroup, maxHalf - 3, ""))) : 0)
			: halfWidth;
		const availableRight = Math.max(0, innerWidth - halfWidth - 1);
		const contextZone = Math.min(
			Math.max(halfWidth, preferredContextZone),
			availableRight,
		);
		const ctxRight = ctxSegment(theme, percent, percentText, usedText, windowText, contextZone);
		const rightWidth = ctxRight !== undefined ? visibleWidth(ctxRight) : 0;
		// 中间空白 = 总宽 − 左宽 − 右宽；右块因此贴右边缘。
		const gap = Math.max(1, innerWidth - halfWidth - rightWidth);
		const ctxColumn = ctxRight === undefined ? undefined : halfWidth + gap;
		const line1 =
			ctxRight !== undefined ? `${metaSafe}${" ".repeat(gap)}${ctxRight}` : metaSafe;

		// ---- 第二行：左侧会话与目录，右侧技能计数 ----
		const rawCwd = this.cwdText.raw;
		const line2Parts: string[] = [text(this.sessionName || "未命名会话")];

		if (branch) {
			let git = branch;
			const status = this.gitPoller.read(rawCwd);
			if (status) {
				if (status.ahead > 0) git += ` ↑${status.ahead}`;
				if (status.behind > 0) git += ` ↓${status.behind}`;
				if (status.changed > 0) git += " *";
			}
			line2Parts.push(text(git));
		}

		let line2: string;
		let editWidth = 0;
		let nameWidth = 0;
		if (this.editingName) {
			const win = windowSessionDraft(this.draftName, this.draftCursor, draftWindowCols(innerWidth));
			const cursorChar = Array.from(win.after)[0] ?? " ";
			const restAfter = win.after.slice(cursorChar.length);
			const draftSeg = `${sgr(PALETTE_ACCENT)}${win.before}${INVERSE_ON}${cursorChar}${INVERSE_OFF}${restAfter}${RESET_FG}`;
			const info = this.renderInfoLine([draftSeg, ...line2Parts.slice(1)], innerWidth, separator, ctxColumn);
			line2 = info.line;
			editWidth = info.firstSegmentWidth;
		} else {
			const info = this.renderInfoLine(line2Parts, innerWidth, separator, ctxColumn);
			line2 = info.line;
			nameWidth = info.firstSegmentWidth;
		}

		const lines = [line1, line2];

		// ---- 其他扩展通过 ctx.ui.setStatus() 设置的状态 ----
		if (statusText) {
			lines.push(truncateToWidth(text(statusText), innerWidth, "..."));
		}

		// 前两行填满同一宽度；整行加粗；最后统一加上左边缩进。
		const result = lines.map((entry, index) => {
			const fitted = fitToWidth(entry, index < 2 ? target : innerWidth);
			return chromeLine(fitted);
		});
			const modelShowWidth = Math.max(0, Math.min(visibleWidth(modelName), metaKeptPrefix, target));
			this.modelHitRange = this.onOpenModels && modelShowWidth > 0 && width >= 30
				? { start: CHROME_LEFT_PAD, end: CHROME_LEFT_PAD + modelShowWidth }
				: undefined;
			const thinkOffset = visibleWidth(modelName) + visibleWidth(separator);
			const thinkShown = Math.max(0, Math.min(visibleWidth(thinking), metaKeptPrefix - thinkOffset));
			const thinkStart = CHROME_LEFT_PAD + thinkOffset;
			this.thinkingHitRange = this.onOpenThinking && thinkShown > 0 && width >= 30
				? { start: thinkStart, end: thinkStart + thinkShown }
				: undefined;
			this.sessionHitRange = this.onRenameSession && !this.editingName && nameWidth > 0 && width >= 30
				? { start: CHROME_LEFT_PAD, end: CHROME_LEFT_PAD + nameWidth }
				: undefined;
			this.editSegmentRange = this.editingName && editWidth > 0
				? { start: CHROME_LEFT_PAD, end: CHROME_LEFT_PAD + editWidth }
				: undefined;
			return result;
		});
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.button !== "left") return undefined;
		// 会话名（第 2 行）原地编辑：编辑中点编辑串内移光标，点别处取消编辑并放行。
		if (this.editingName) {
			if (event.type !== "click") return { handled: true };
			const range = this.editSegmentRange;
			if (event.y === 1 && range && event.x >= range.start && event.x < range.end) {
				const beforeCols = Math.max(0, event.x - range.start);
				const eventWidth = typeof event.width === "number" && Number.isFinite(event.width)
					? event.width
					: (this.tui.terminal?.columns ?? 80);
				const win = windowSessionDraft(this.draftName, this.draftCursor, draftWindowCols(innerWidthFor(eventWidth)));
				const winText = win.before + win.after;
				const localOff = draftOffsetAtColumn(winText, beforeCols);
				this.draftCursor = Math.max(0, Math.min(this.draftName.length, win.startU16 + localOff));
				this.tui.requestRender();
				return { handled: true };
			}
			this.finishRenameSession(false);
			return undefined;
		}
		if (event.y === 1 && this.sessionHitRange) {
			const range = this.sessionHitRange;
			if (event.x < range.start || event.x >= range.end) return undefined;
			if (event.type === "press") return { handled: true };
			if (event.type === "click") {
				this.startRenameSession();
				return { handled: true, render: true };
			}
			return undefined;
		}
		if (event.y !== 0) return undefined;
		const hit = (r: { start: number; end: number } | undefined) => r && event.x >= r.start && event.x < r.end ? r : undefined;
		const mr = this.onOpenModels ? hit(this.modelHitRange) : undefined;
		const tr = this.onOpenThinking ? hit(this.thinkingHitRange) : undefined;
		const cb = mr ? this.onOpenModels : tr ? this.onOpenThinking : undefined;
		const active = mr ?? tr;
		if (!cb || !active) return undefined;
		if (event.type === "press") {
			claimPickerPress(mr ? "model" : "thinking");
			return { handled: true };
		}
		if (event.type === "click") {
			const sx = typeof event.screenX === "number" ? event.screenX : event.x;
			const sy = typeof event.screenY === "number" ? event.screenY : event.y;
			cb({ row: sy - event.y, col: (sx - event.x) + active.start });
			return { handled: true, render: false };
		}
		return undefined;
	}
}

export function setupStatusline(
	pi: ExtensionAPI,
	onTui?: (tui: TUI) => void,
	openModels?: (ctx: ExtensionContext, anchor: { row: number; col: number }) => void,
	openThinking?: (ctx: ExtensionContext, anchor: { row: number; col: number }) => void,
): void {
	let footer: StatusLineFooter | undefined;

	const refresh = () => footer?.refresh();

	// 费用 / token / 缓存统计在这些时机重算，避免每帧扫描会话。
	pi.on("message_end", refresh);
	pi.on("turn_end", refresh);
	pi.on("session_compact", refresh);
	pi.on("session_info_changed", refresh);
	pi.on("session_tree", refresh);
	pi.on("agent_settled", refresh);

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setFooter((tui, theme, footerData) => {
			onTui?.(tui);
			footer = new StatusLineFooter(
				tui,
				theme,
				footerData,
				ctx,
				() => pi.getThinkingLevel(),
				footerData.onBranchChange(() => tui.requestRender()),
				openModels ? (anchor) => openModels(ctx, anchor) : undefined,
				(name) => pi.setSessionName(name),
				openThinking ? (anchor) => openThinking(ctx, anchor) : undefined,
			);
			return footer;
		});
	});

	pi.on("session_shutdown", () => {
		// 释放 onBranchChange 订阅并 dispose git 轮询器：旧回调不再写缓存或重绘，
		// 切会话 / reload 不会越积越多。
		footer?.dispose();
		footer = undefined;
	});
}

