/**
 * pi 内部运行时接缝（第 1 阶段）。
 *
 * 这里集中保存 ui-style 对 pi / pi-tui 私有实现的唯一形状镜像：
 * 组件原型、私有实例字段、Theme token Map、编辑器布局缓存和内部子组件树。
 * 业务模块可以使用这里的窄类型和目标 accessor，但不应再自行声明第二份私有形状。
 *
 * 这不是把私有字段变成稳定 API；它只是一个内部 Adapter seam。pi 升级时先检查
 * 本模块和 compat-check，再决定各功能是否仍可安装。公共 Extension API、消息/事件
 * payload 形状和 ui-style 自有视图不放在这里。
 */

import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import * as Pi from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { EditorTheme, MarkdownTheme, Component } from "@earendil-works/pi-tui";
import * as Tui from "@earendil-works/pi-tui";
import { resolvePiLocalPath } from "./path-text.ts";

const AssistantMessageComponent = Pi.AssistantMessageComponent;
const BashExecutionComponent = Pi.BashExecutionComponent;
const BranchSummaryMessageComponent = Pi.BranchSummaryMessageComponent;
const CompactionSummaryMessageComponent = Pi.CompactionSummaryMessageComponent;
const CustomEditor = Pi.CustomEditor;
const SkillInvocationMessageComponent = Pi.SkillInvocationMessageComponent;
const UserMessageComponent = Pi.UserMessageComponent;
const Loader = Tui.Loader;

export interface PiRuntimeChild {
	render(width: number): string[];
	child?: PiRuntimeChild;
	text?: string;
}

export interface PiAssistantRuntime {
	render(width: number): string[];
	handleMouse?(event: Record<string, unknown>): unknown;
	updateContent?(message: unknown, isStreaming?: boolean): void;
	setHideThinkingBlock?(hide: boolean): void;
	hideThinkingBlock?: boolean;
	thinkingVisibilityOverrides?: Map<number, boolean>;
	markdownTheme?: { codeBlockIndent?: string };
	outputPad?: number;
	isStreaming?: boolean;
	contentContainer?: {
		children?: PiRuntimeChild[];
		childLines?: {
			width: number;
			children?: readonly PiRuntimeChild[];
			parts?: ReadonlyArray<readonly string[]>;
		};
		removeChild?: (component: PiRuntimeChild) => void;
	};
	/** ui-style 自有缓存/记账字段也挂在 pi 实例上，但不属于 pi 私有结构。 */
	[key: `ui-style:${string}`]: unknown;
	[key: `__piAssistant${string}`]: unknown;
	timestamp?: number | string;
}

export interface PiUserMessageRuntime {
	render(width: number): string[];
	invalidate(): void;
	text?: string;
	outputPad?: number;
	[key: `ui-style:${string}`]: unknown;
}

export interface PiLoaderRuntime {
	kind?: string;
	message?: string;
	frames?: string[];
	intervalMs?: number;
	restartAnimation?(): void;
	updateDisplay(): void;
	[key: `ui-style:${string}`]: unknown;
}

export interface PiBashExecutionRuntime {
	command: string;
	outputLines: string[];
	status: string;
	exitCode?: number | null;
	expanded: boolean;
	loader: { render(width: number): string[] };
	truncationResult?: { truncated?: boolean };
	fullOutputPath?: string;
	colorKey: string;
	clear(): void;
	addChild(component: Component): void;
	updateDisplay(): void;
	/** ui-style 自有状态，不是 pi 字段。 */
	[key: `__pi${string}`]: unknown;
}

export interface PiSummaryRuntime {
	expanded: boolean;
	message?: unknown;
	messageId?: string;
	paddingX?: number;
	bgFn?: (text: string) => string;
	clear(): void;
	addChild(component: Component): void;
	setBgFn(bgFn?: (text: string) => string): void;
	setPaddingX(padding: number): void;
	setExpanded(expanded: boolean): void;
	updateDisplay(): void;
	[key: `ui-style:${string}`]: unknown;
}

interface PiSkillBlock {
	name?: unknown;
	location?: unknown;
	content?: unknown;
}

export interface PiSkillBannerRuntime {
	expanded: boolean;
	skillBlock?: PiSkillBlock;
	markdownTheme?: MarkdownTheme;
	clear(): void;
	addChild(component: Component): void;
	setBgFn(bgFn?: (text: string) => string): void;
	setPaddingX(padding: number): void;
	setExpanded(expanded: boolean): void;
	updateDisplay(): void;
	[key: `ui-style:${string}`]: unknown;
}

export interface EditorVisualRow {
	logicalLine: number;
	startCol: number;
	length: number;
}

interface PiEditorUndoSnapshot {
	state?: { lines?: string[]; cursorLine?: number; cursorCol?: number };
	pastes?: Map<number, string>;
	pasteCounter?: number;
}

interface PiEditorUndoStack {
	readonly length: number;
	pop(): PiEditorUndoSnapshot | undefined;
	push(snapshot: PiEditorUndoSnapshot): void;
}

interface PiEditorRuntime {
	/** pi-tui Editor 的私有布局状态；accessor 在下方集中实现，缺失时由调用方降级。 */
	state?: { lines?: string[]; cursorLine?: number; cursorCol?: number };
	renderedAutocompleteHeight?: number;
	renderedVisibleLineCount?: number;
	scrollOffset?: number;
	getVisualLayout?: (width: number) => { rows?: EditorVisualRow[] } | undefined;
	setCursorCol?: (col: number) => void;
	onChange?: (text: string) => void;
	getText?: () => string;
	exitHistoryBrowsing?: () => void;
	pastes?: Map<number, string>;
	pasteCounter?: number;
	lastAction?: string | null;
	undoStack?: PiEditorUndoStack;
}

export interface PiThemePaletteRuntime {
	fgAnsi?: Map<string, string>;
	bgAnsi?: Map<string, string>;
	getColorMode?: () => "truecolor" | "256color";
	appearance?: "dark" | "light";
}

interface PiSelectListTheme {
	selectedText: (text: string) => string;
	[key: `ui-style:${string}`]: unknown;
}

interface PiSettingsSnapshot {
	compaction?: { reserveTokens?: number; enabled?: boolean };
	markdown?: { showLinkUrls?: boolean };
}

/** 读取 ctx 上的系统提示选项；旧宿主没有该函数或抛错时返回 undefined。 */
export function systemPromptOptions(ctx: unknown): unknown {
	try {
		const fn = (ctx as { getSystemPromptOptions?: () => unknown } | null)?.getSystemPromptOptions;
		return typeof fn === "function" ? fn.call(ctx) : undefined;
	} catch {
		return undefined;
	}
}

/** 读取 pi 实例的设置快照；旧宿主没有该函数或抛错时返回 undefined。 */
export function hostSettings(pi: unknown): PiSettingsSnapshot | undefined {
	try {
		const fn = (pi as { getSettings?: () => unknown } | null)?.getSettings;
		const value = typeof fn === "function" ? fn.call(pi) : undefined;
		return typeof value === "object" && value !== null ? value as PiSettingsSnapshot : undefined;
	} catch {
		return undefined;
	}
}

/** 镜像 Pi 1.11 未导出的 Markdown 本地链接解析，不依赖其包内路径。 */
export function resolveSessionMarkdownLink(href: string, cwd: string): string | undefined {
	if (/^(https?|mailto|file):/iu.test(href)) return href;
	// 行列和行范围留给可见目标；终端打开的是实际文件。
	const file = href.replace(/(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/u, "");
	if (!file) return undefined;
	const absolute = resolvePiLocalPath(file, cwd);
	return existsSync(absolute) ? pathToFileURL(absolute, { windows: process.platform === "win32" }).href : undefined;
}

interface PackageResolutionProbe {
	readonly resolve?: unknown;
	readonly fromStorage?: unknown;
}

const packageResolution = {
	resolve: Pi.DefaultPackageManager?.prototype?.resolve,
	fromStorage: Pi.SettingsManager?.fromStorage,
};

function supportsReadOnlyPackageResolution(probe: PackageResolutionProbe | undefined): boolean {
	// 旧版 resolve() 不接收 onMissing，不能保证跳过自动安装。
	return typeof probe?.resolve === "function" && probe.resolve.length > 0 &&
		typeof probe.fromStorage === "function";
}

/** 复用 Pi 的包解析规则，不写 settings、不安装缺失包、不加载扩展。 */
export async function resolveInstalledExtensionEntries(options: {
	cwd: string;
	agentDir: string;
	projectTrusted: boolean;
	settings: { user?: string; project?: string };
}): Promise<Array<{ file: string; enabled: boolean; fromPackage: boolean }> | undefined> {
	if (!supportsReadOnlyPackageResolution(packageResolution)) return undefined;
	const { cwd, agentDir, projectTrusted, settings } = options;
	try {
		const settingsManager = Pi.SettingsManager.fromStorage({
			withLock(scope, read) {
				read(scope === "global" ? settings.user : settings.project);
			},
		}, { projectTrusted });
		const manager = new Pi.DefaultPackageManager({ cwd, agentDir, settingsManager, commandOutput: "capture" });
		const { extensions } = await manager.resolve(async () => "skip");
		return extensions.map(({ path: file, enabled, metadata }) => ({
			file, enabled, fromPackage: metadata.origin === "package",
		}));
	} catch {
		// 不兼容或配置不可解析时，保留启动页本地扫描。
		return undefined;
	}
}

export function assistantPrototype(): PiAssistantRuntime {
	return (AssistantMessageComponent?.prototype ?? {}) as unknown as PiAssistantRuntime;
}

export function userMessagePrototype(): PiUserMessageRuntime {
	return (UserMessageComponent?.prototype ?? {}) as unknown as PiUserMessageRuntime;
}

export function loaderPrototype(): PiLoaderRuntime {
	return (Loader?.prototype ?? {}) as unknown as PiLoaderRuntime;
}

export function bashExecutionPrototype(): PiBashExecutionRuntime & { updateDisplay(): void } {
	return (BashExecutionComponent?.prototype ?? {}) as unknown as PiBashExecutionRuntime & { updateDisplay(): void };
}

export function compactionSummaryPrototype(): PiSummaryRuntime {
	return (CompactionSummaryMessageComponent?.prototype ?? {}) as unknown as PiSummaryRuntime;
}

export function branchSummaryPrototype(): PiSummaryRuntime {
	return (BranchSummaryMessageComponent?.prototype ?? {}) as unknown as PiSummaryRuntime;
}

export function skillBannerPrototype(): PiSkillBannerRuntime {
	return (SkillInvocationMessageComponent?.prototype ?? {}) as unknown as PiSkillBannerRuntime;
}

export function editorPrototype(): object {
	return CustomEditor?.prototype ?? {};
}

function assistantRuntime(instance: object): PiAssistantRuntime {
	return instance as unknown as PiAssistantRuntime;
}

function userMessageRuntime(instance: object): PiUserMessageRuntime {
	return instance as unknown as PiUserMessageRuntime;
}

function skillBannerRuntime(instance: object): PiSkillBannerRuntime {
	return instance as unknown as PiSkillBannerRuntime;
}

export function skillBlockSnapshot(instance: object): { name?: string; location?: string; content?: string } {
	const block = skillBannerRuntime(instance).skillBlock;
	return {
		name: typeof block?.name === "string" ? block.name : undefined,
		location: typeof block?.location === "string" ? block.location : undefined,
		content: typeof block?.content === "string" ? block.content : undefined,
	};
}

function editorRuntime(instance: object): PiEditorRuntime {
	return instance as unknown as PiEditorRuntime;
}

function themePaletteRuntime(theme: unknown): PiThemePaletteRuntime {
	return theme as PiThemePaletteRuntime;
}

export function selectListTheme(editorTheme: EditorTheme): PiSelectListTheme | undefined {
	try {
		const selectList = (editorTheme as unknown as { selectList?: unknown }).selectList;
		if (selectList === null || typeof selectList !== "object") return undefined;
		return selectList as PiSelectListTheme;
	} catch {
		return undefined;
	}
}

/** 直接读 pi-tui 的私有布局缓存；缺失时由调用方走原生/近似回退。 */
export function editorLines(instance: object): readonly string[] | undefined {
	return editorRuntime(instance).state?.lines;
}

export function editorAutocompleteHeight(instance: object): number {
	return editorRuntime(instance).renderedAutocompleteHeight ?? 0;
}

export function editorCursorPos(instance: object): { line: number; col: number } | undefined {
	const state = editorRuntime(instance).state;
	if (!state || typeof state.cursorLine !== "number" || typeof state.cursorCol !== "number") return undefined;
	return { line: state.cursorLine, col: state.cursorCol };
}

export function editorVisualRows(instance: object, width: number): readonly EditorVisualRow[] | undefined {
	try {
		const rows = editorRuntime(instance).getVisualLayout?.(width)?.rows;
		return Array.isArray(rows) ? rows : undefined;
	} catch {
		return undefined;
	}
}

export function editorVisibleLineCount(instance: object): number {
	return editorRuntime(instance).renderedVisibleLineCount ?? 0;
}

export function editorScrollOffset(instance: object): number {
	return editorRuntime(instance).scrollOffset ?? 0;
}

export function setEditorScrollOffset(instance: object, offset: number): void {
	const rt = editorRuntime(instance);
	if (typeof rt.scrollOffset === "number") rt.scrollOffset = Math.max(0, Math.floor(offset));
}

export function exitEditorHistoryBrowsing(instance: object): void {
	try {
		editorRuntime(instance).exitHistoryBrowsing?.();
	} catch {
		// 忽略私有辅助方法异常：不影响选区本身。
	}
}

export function setEditorCursorPos(instance: object, line: number, col: number): boolean {
	const rt = editorRuntime(instance);
	if (!rt.state || typeof rt.state.cursorLine !== "number" || typeof rt.state.cursorCol !== "number") return false;
	rt.state.cursorLine = Math.max(0, line);
	if (typeof rt.setCursorCol === "function") {
		try {
			rt.setCursorCol(Math.max(0, col));
			return true;
		} catch {
			// 宿主私有辅助失败时直接写字段，避免光标停在半更新状态。
		}
	}
	rt.state.cursorCol = Math.max(0, col);
	return true;
}

export interface EditorPasteSpan {
	start: number;
	end: number;
	id: number;
	expanded: string;
}

interface EditorEditShape {
	readonly rt: PiEditorRuntime;
	readonly state: { lines: string[]; cursorLine: number; cursorCol: number };
	readonly undoStack: PiEditorUndoStack;
	readonly pastes: Map<number, string>;
	readonly pasteCounter: number;
}

function editorEditShape(instance: object): EditorEditShape | undefined {
	const rt = editorRuntime(instance);
	const state = rt.state;
	if (!state || !Array.isArray(state.lines)) return undefined;
	if (typeof state.cursorLine !== "number" || !Number.isFinite(state.cursorLine)) return undefined;
	if (typeof state.cursorCol !== "number" || !Number.isFinite(state.cursorCol)) return undefined;
	const undoStack = rt.undoStack;
	if (!undoStack || typeof undoStack.length !== "number") return undefined;
	if (typeof undoStack.pop !== "function" || typeof undoStack.push !== "function") return undefined;
	if (!(rt.pastes instanceof Map)) return undefined;
	if (typeof rt.pasteCounter !== "number") return undefined;
	return {
		rt,
		state: state as { lines: string[]; cursorLine: number; cursorCol: number },
		undoStack,
		pastes: rt.pastes,
		pasteCounter: rt.pasteCounter,
	};
}

function sameLines(a: readonly string[] | undefined, b: readonly string[]): boolean {
	if (!Array.isArray(a) || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function isIntermediateSnapshot(
	snapshot: PiEditorUndoSnapshot | undefined,
	lines: readonly string[],
	cursorLine: number,
	cursorCol: number,
): boolean {
	const state = snapshot?.state;
	return state !== undefined &&
		sameLines(state.lines, lines) &&
		state.cursorLine === cursorLine &&
		state.cursorCol === cursorCol;
}

function editorSnapshot(
	shape: EditorEditShape,
	lines: readonly string[],
	cursorLine: number,
	cursorCol: number,
	pastes: ReadonlyMap<number, string>,
	pasteCounter: number,
): PiEditorUndoSnapshot {
	return {
		state: { ...shape.state, lines: [...lines], cursorLine, cursorCol },
		pastes: new Map(pastes),
		pasteCounter,
	};
}

function notifyEditorChange(shape: EditorEditShape, fallbackLines: readonly string[]): void {
	try {
		const text = shape.rt.getText?.() ?? fallbackLines.join("\n");
		shape.rt.onChange?.(text);
	} catch {
		// 通知失败不覆盖已落地的编辑。
	}
}

export type EditorSelectionEditResult = "applied" | "reverted" | "unsupported";

/**
 * 选区编辑的唯一事务入口：
 * - 删除：压入一次原始快照，写入删除结果并通知 onChange；
 * - 替换/粘贴：先静默写入删除中间态，让宿主原生输入自己压快照并通知最终 onChange；
 *   仅当实际文本已变化、且栈顶正是该删除中间态（行与光标都匹配）时，
 *   才把栈顶改写成编辑前的原始快照。不能靠栈长度判断：满栈时 push 会先
 *   shift 再 push，长度保持不变。
 * - 若原生输入没有改变文本（例如不处理的输入），恢复原文与光标并返回
 *   reverted，不碰撤销栈，调用方保留原选区且不重复执行输入。
 * 形状缺失时在改动任何状态前返回 unsupported，调用方只回退一次原生输入。
 */
export function applyEditorSelectionEdit(
	instance: object,
	nextLines: readonly string[],
	line: number,
	col: number,
	feedInput?: () => void,
): EditorSelectionEditResult {
	const shape = editorEditShape(instance);
	if (!shape) return "unsupported";
	const { rt, state, undoStack } = shape;
	const originalLines = [...state.lines];
	const originalCursorLine = state.cursorLine;
	const originalCursorCol = state.cursorCol;
	const originalPastes = new Map(shape.pastes);
	const originalPasteCounter = shape.pasteCounter;
	const intermediateLines = [...nextLines];

	if (feedInput === undefined) {
		try {
			undoStack.push(editorSnapshot(
				shape,
				originalLines,
				originalCursorLine,
				originalCursorCol,
				originalPastes,
				originalPasteCounter,
			));
		} catch {
			return "unsupported";
		}
		state.lines = intermediateLines;
		setEditorCursorPos(instance, line, col);
		exitEditorHistoryBrowsing(instance);
		rt.lastAction = null;
		notifyEditorChange(shape, intermediateLines);
		return "applied";
	}

	state.lines = [...intermediateLines];
	setEditorCursorPos(instance, line, col);
	exitEditorHistoryBrowsing(instance);
	rt.lastAction = null;
	const intermediateCursorLine = state.cursorLine;
	const intermediateCursorCol = state.cursorCol;
	feedInput();
	if (sameLines(state.lines, intermediateLines)) {
		// 原生输入没有产出真实编辑结果：恢复编辑前文本与光标，保留选区且不动栈。
		state.lines = originalLines;
		setEditorCursorPos(instance, originalCursorLine, originalCursorCol);
		rt.lastAction = null;
		return "reverted";
	}
	if (undoStack.length > 0) {
		const snapshot = undoStack.pop();
		if (snapshot !== undefined) {
			if (isIntermediateSnapshot(
				snapshot,
				intermediateLines,
				intermediateCursorLine,
				intermediateCursorCol,
			)) {
				undoStack.push({
					...snapshot,
					state: {
						...(snapshot.state ?? {}),
						lines: originalLines,
						cursorLine: originalCursorLine,
						cursorCol: originalCursorCol,
					},
					pastes: new Map(originalPastes),
					pasteCounter: originalPasteCounter,
				});
			} else {
				undoStack.push(snapshot);
			}
		}
	}
	return "applied";
}

/** 无分配地按换行符数行数；不缓存正文，避免宿主 `pastes.clear()` 后旧内容滞留到会话结束。 */
function pastedLineCount(content: string): number {
	let lineCount = 1;
	let index = content.indexOf("\n");
	while (index !== -1) {
		lineCount += 1;
		index = content.indexOf("\n", index + 1);
	}
	return lineCount;
}

/**
 * 找出一行里真正登记在 pi 宿主粘贴记录中的占位符；普通手写标记不算。
 * 只读 pi 1.11/1.12 的 `pastes: Map<number, string>`，字段缺失时保守按普通文本处理。
 */
export function editorPasteSpans(instance: object, text: string): readonly EditorPasteSpan[] {
	const pastes = editorRuntime(instance).pastes;
	if (!(pastes instanceof Map) || text.length === 0) return [];
	const spans: EditorPasteSpan[] = [];
	const re = /\[paste #(\d+) (?:(\d+) chars|\+(\d+) lines)\]/gu;
	let match: RegExpExecArray | null;
	while ((match = re.exec(text)) !== null) {
		const id = Number(match[1]);
		if (!Number.isSafeInteger(id)) continue;
		const content = pastes.get(id);
		if (typeof content !== "string") continue;
		if (match[2] !== undefined) {
			const chars = Number(match[2]);
			if (!Number.isSafeInteger(chars) || content.length !== chars) continue;
		} else {
			const lines = Number(match[3]);
			if (!Number.isSafeInteger(lines) || pastedLineCount(content) !== lines) continue;
		}
		spans.push({ start: match.index, end: match.index + match[0].length, id, expanded: content });
	}
	return spans;
}


/** Assistant contentContainer 是唯一需要跨模块读取的 pi-tui 内部布局树。 */
export function assistantContentContainer(instance: object): PiAssistantRuntime["contentContainer"] {
	return assistantRuntime(instance).contentContainer;
}

export function assistantHideThinkingBlock(instance: object): boolean {
	return assistantRuntime(instance).hideThinkingBlock === true;
}

export function setAssistantHideThinkingBlock(instance: object, hide: boolean): void {
	assistantRuntime(instance).hideThinkingBlock = hide;
}

export function assistantOutputPad(instance: object): number | undefined {
	return assistantRuntime(instance).outputPad;
}

export function assistantIsStreaming(instance: object): boolean {
	return assistantRuntime(instance).isStreaming === true;
}

export function assistantMarkdownTheme(instance: object): PiAssistantRuntime["markdownTheme"] {
	return assistantRuntime(instance).markdownTheme;
}

export function assistantThinkingVisibilityOverrides(instance: object): Map<number, boolean> | undefined {
	return assistantRuntime(instance).thinkingVisibilityOverrides;
}

export function userMessageText(instance: object): string | undefined {
	return userMessageRuntime(instance).text;
}

export function userMessageOutputPad(instance: object): number | undefined {
	return userMessageRuntime(instance).outputPad;
}

export function themePaletteMaps(theme: unknown): Pick<PiThemePaletteRuntime, "fgAnsi" | "bgAnsi"> {
	try {
		const runtime = themePaletteRuntime(theme);
		return {
			fgAnsi: runtime.fgAnsi instanceof Map ? runtime.fgAnsi : undefined,
			bgAnsi: runtime.bgAnsi instanceof Map ? runtime.bgAnsi : undefined,
		};
	} catch {
		return { fgAnsi: undefined, bgAnsi: undefined };
	}
}

export function themePaletteAppearance(theme: unknown): "dark" | "light" | undefined {
	try {
		const appearance = themePaletteRuntime(theme).appearance;
		return appearance === "dark" || appearance === "light" ? appearance : undefined;
	} catch {
		return undefined;
	}
}

export function themePaletteMode(theme: unknown): "truecolor" | "256color" {
	try {
		const mode = themePaletteRuntime(theme).getColorMode?.();
		return mode === "256color" ? "256color" : "truecolor";
	} catch {
		return "truecolor";
	}
}

type CapabilityTier = "required" | "enhanced" | "optional";
type CapabilityState = "present" | "missing" | "unknown";
type CapabilityOutcome = "disabled" | "blocked" | "ready" | "degraded";
type CapabilityFallback = "native" | "omit" | "safe-view" | "unknown";

interface HostCapability {
	readonly id: string;
	readonly feature: string;
	readonly tier: CapabilityTier;
	readonly state: CapabilityState;
	readonly detail?: string;
}

interface FeatureCapabilityPlan {
	readonly feature: string;
	readonly enabled: boolean;
	readonly outcome: CapabilityOutcome;
	readonly fallback: CapabilityFallback;
	readonly install: boolean;
	readonly checks: readonly HostCapability[];
}

interface HostCapabilityPlan {
	readonly capabilities: readonly HostCapability[];
	readonly features: Readonly<Record<string, FeatureCapabilityPlan>>;
}

interface HostProbeTargets {
	readonly assistant?: object;
	readonly userMessage?: object;
	readonly skillBanner?: object;
	readonly bashExecution?: object;
	readonly compactionSummary?: object;
	readonly branchSummary?: object;
	readonly loader?: object;
	readonly editor?: object;
	readonly packageResolution?: PackageResolutionProbe;
}

function probeMethod(target: object | undefined, name: string): CapabilityState {
	if (target === undefined) return "missing";
	try {
		return typeof (target as Record<string, unknown>)[name] === "function" ? "present" : "missing";
	} catch {
		return "missing";
	}
}

function capability(
	id: string,
	feature: string,
	tier: CapabilityTier,
	state: CapabilityState,
	detail?: string,
): HostCapability {
	return { id, feature, tier, state, detail };
}

/**
 * 只读取当前 pi 原型，不构造实例、不写入 prototype 或 Theme。
 * 这是安装计划和兼容性面板共同使用的唯一静态私有能力探测。
 */
export function inspectHostCapabilities(targets: HostProbeTargets = {
	assistant: assistantPrototype(),
	userMessage: userMessagePrototype(),
	skillBanner: skillBannerPrototype(),
	bashExecution: bashExecutionPrototype(),
	compactionSummary: compactionSummaryPrototype(),
	branchSummary: branchSummaryPrototype(),
	loader: loaderPrototype(),
	editor: editorPrototype(),
	packageResolution,
}): readonly HostCapability[] {
	return [
		capability("assistant.render", "assistantStyle", "required", probeMethod(targets.assistant, "render"), "助手原生 render"),
		capability("assistant.handleMouse", "assistantStyle", "enhanced", probeMethod(targets.assistant, "handleMouse"), "助手鼠标映射"),
		capability("assistant.updateContent", "assistantStyle", "enhanced", probeMethod(targets.assistant, "updateContent"), "思考标题与缓存失效"),
		capability("assistant.setHideThinkingBlock", "assistantStyle", "enhanced", probeMethod(targets.assistant, "setHideThinkingBlock"), "思考折叠切换"),
		capability("user.render", "userMessage", "required", probeMethod(targets.userMessage, "render"), "用户消息原生 render"),
		capability("user.invalidate", "userMessage", "enhanced", probeMethod(targets.userMessage, "invalidate"), "用户消息缓存失效"),
		capability("skill.updateDisplay", "skillBanner", "required", probeMethod(targets.skillBanner, "updateDisplay"), "技能横幅原生刷新"),
		capability("skill.setPaddingX", "skillBanner", "required", probeMethod(targets.skillBanner, "setPaddingX"), "技能横幅内边距"),
		capability("skill.setBgFn", "skillBanner", "required", probeMethod(targets.skillBanner, "setBgFn"), "技能横幅背景清除"),
		capability("skill.clear", "skillBanner", "required", probeMethod(targets.skillBanner, "clear"), "技能横幅子树重建"),
		capability("skill.addChild", "skillBanner", "required", probeMethod(targets.skillBanner, "addChild"), "技能横幅子树重建"),
		capability("skill.setExpanded", "skillBanner", "required", probeMethod(targets.skillBanner, "setExpanded"), "技能横幅展开状态"),
		capability("bash.updateDisplay", "bashExecBox", "required", probeMethod(targets.bashExecution, "updateDisplay"), "! 命令原生刷新"),
		capability("bash.clear", "bashExecBox", "required", probeMethod(targets.bashExecution, "clear"), "! 命令子树重建"),
		capability("bash.addChild", "bashExecBox", "required", probeMethod(targets.bashExecution, "addChild"), "! 命令子树重建"),
		capability("summary.compaction", "summaryBlocks", "required", probeMethod(targets.compactionSummary, "updateDisplay"), "压缩摘要刷新"),
		capability("summary.compaction.setBgFn", "summaryBlocks", "required", probeMethod(targets.compactionSummary, "setBgFn"), "压缩摘要背景清除"),
		capability("summary.compaction.clear", "summaryBlocks", "required", probeMethod(targets.compactionSummary, "clear"), "压缩摘要子树重建"),
		capability("summary.compaction.addChild", "summaryBlocks", "required", probeMethod(targets.compactionSummary, "addChild"), "压缩摘要子树重建"),
		capability("summary.compaction.setExpanded", "summaryBlocks", "required", probeMethod(targets.compactionSummary, "setExpanded"), "压缩摘要展开状态"),
		capability("summary.branch", "summaryBlocks", "required", probeMethod(targets.branchSummary, "updateDisplay"), "分支摘要刷新"),
		capability("summary.branch.setBgFn", "summaryBlocks", "required", probeMethod(targets.branchSummary, "setBgFn"), "分支摘要背景清除"),
		capability("summary.branch.clear", "summaryBlocks", "required", probeMethod(targets.branchSummary, "clear"), "分支摘要子树重建"),
		capability("summary.branch.addChild", "summaryBlocks", "required", probeMethod(targets.branchSummary, "addChild"), "分支摘要子树重建"),
		capability("summary.branch.setExpanded", "summaryBlocks", "required", probeMethod(targets.branchSummary, "setExpanded"), "分支摘要展开状态"),
		capability("loader.updateDisplay", "roundedEditor", "enhanced", probeMethod(targets.loader, "updateDisplay"), "压缩/分支指示器刷新"),
		capability("loader.restartAnimation", "roundedEditor", "optional", probeMethod(targets.loader, "restartAnimation"), "指示器重启动画"),
		capability("editor.render", "roundedEditor", "required", probeMethod(targets.editor, "render"), "圆角编辑器原生 render"),
		capability("editor.handleInput", "roundedEditor", "required", probeMethod(targets.editor, "handleInput"), "圆角编辑器输入处理"),
		capability("packages.resolveWithoutInstall", "startupHeader", "enhanced", supportsReadOnlyPackageResolution(targets.packageResolution) ? "present" : "missing", "启动页包扩展发现（不可用时仅扫描本地路径）"),
	];
}

function featurePlan(
	feature: string,
	enabled: boolean,
	checks: readonly HostCapability[],
	fallback: CapabilityFallback,
): FeatureCapabilityPlan {
	if (!enabled) return { feature, enabled, outcome: "disabled", fallback, install: false, checks };
	const requiredMissing = checks.some((check) => check.tier === "required" && check.state !== "present");
	if (requiredMissing) return { feature, enabled, outcome: "blocked", fallback, install: false, checks };
	const enhancedMissing = checks.some((check) => check.tier !== "required" && check.state === "missing");
	return {
		feature,
		enabled,
		outcome: enhancedMissing ? "degraded" : "ready",
		fallback,
		install: true,
		checks,
	};
}

/**
 * 把用户开关与静态私有能力合成安装计划。缺失增强只影响对应 feature，
 * 不会让整个扩展加载失败；运行时实例字段仍由各模块自己的安全 fallback 处理。
 */
export function buildHostCapabilityPlan(
	features: Readonly<Record<string, boolean>>,
	_pi?: ExtensionAPI,
	targets?: HostProbeTargets,
): HostCapabilityPlan {
	const capabilities = inspectHostCapabilities(targets);
	const byFeature = (feature: string): readonly HostCapability[] =>
		capabilities.filter((check) => check.feature === feature);
	const summaryChecks = byFeature("summaryBlocks");
	const summaryRequired = summaryChecks.filter((check) => check.tier === "required");
	const summaryAvailable = summaryRequired.some((check) => check.state === "present");
	const summary: FeatureCapabilityPlan = !features.summaryBlocks
		? featurePlan("summaryBlocks", false, summaryChecks, "native")
		: {
			feature: "summaryBlocks",
			enabled: true,
			outcome: summaryAvailable
				? summaryRequired.some((check) => check.state !== "present") ? "degraded" : "ready"
				: "blocked",
			fallback: "native",
			install: summaryAvailable,
			checks: summaryChecks,
		};
	const featuresPlan: Record<string, FeatureCapabilityPlan> = {
		assistantStyle: featurePlan("assistantStyle", features.assistantStyle === true, byFeature("assistantStyle"), "native"),
		userMessage: featurePlan("userMessage", features.userMessage === true, byFeature("userMessage"), "native"),
		skillBanner: featurePlan("skillBanner", features.skillBanner === true, byFeature("skillBanner"), "native"),
		bashExecBox: featurePlan("bashExecBox", features.bashExecBox === true, byFeature("bashExecBox"), "native"),
		summaryBlocks: summary,
		roundedEditor: featurePlan("roundedEditor", features.roundedEditor === true, byFeature("roundedEditor"), "native"),
		startupHeader: featurePlan("startupHeader", features.startupHeader === true, byFeature("startupHeader"), "safe-view"),
	};
	return { capabilities, features: featuresPlan };
}