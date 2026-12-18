/**
 * 兼容性自检：逐个探测**这套扩展依赖的 pi 内部零件**还在不在。
 *
 * 为什么要它：这个扩展有一批猴子补丁（助手消息 / 用户消息 / 技能横幅 / `!` 框 /
 * 摘要块 / Loader / 编辑器），依赖 pi 的私有类原型与实例字段。pi 升级把某个方法
 * 改名或删掉时，代码**不会报错**，只会表现为"某块样式突然不生效"或"点了没反应"。
 * 这个面板把假设逐条列出来打勾，升级后一眼看出坏在哪。
 *
 * 探测都是**静态**的（`typeof proto.method === "function"`、`typeof pi.on === "function"`），
 * 不构造实例、不改任何东西。拿不到的东西标 ✘ 并写出原因，方便对照 pi 的 CHANGELOG。
 */

import * as Pi from "@earendil-works/pi-coding-agent";
const {
	AssistantMessageComponent,
	BashExecutionComponent,
	BranchSummaryMessageComponent,
	CompactionSummaryMessageComponent,
	CustomEditor,
	SkillInvocationMessageComponent,
	UserMessageComponent,
	VERSION,
	estimateTokens,
	getSelectListTheme,
	initTheme,
	keyHint,
	keyText,
} = Pi;
import * as Tui from "@earendil-works/pi-tui";
const Loader = Tui.Loader;
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { openOverlay } from "./overlay.ts";
import { FEATURES, PALETTE_BAD, PALETTE_OK, RESET_FG, sgr } from "./theme.ts";
import {
	assistantPrototype,
	bashExecutionPrototype,
	branchSummaryPrototype,
	compactionSummaryPrototype,
	loaderPrototype,
	skillBannerPrototype,
	userMessagePrototype,
	buildHostCapabilityPlan,
	inspectHostCapabilities,
	editorPrototype,
} from "./pi-host.ts";

/** 一条探测结果。 */
export interface CompatRow {
	/** 分组标题（面板里按组打印小标题）。 */
	group: string;
	label: string;
	ok: boolean;
	/** 失败时的原因（"不是函数" / "字段不存在"），成功时为空。 */
	detail?: string;
	/** 能力层状态；旧的静态探测行不填写，保持原有 ✔/✘ 语义。 */
	status?: "ready" | "degraded" | "blocked" | "disabled" | "unknown";
}

type AnyRecord = Record<string, unknown>;

/** 探一个函数是否在（对象或原型上）。 */
function probeFunction(target: unknown, name: string): { ok: boolean; detail?: string } {
	if (target === undefined || target === null) return { ok: false, detail: "对象不存在" };
	const value = (target as AnyRecord)[name];
	return typeof value === "function" ? { ok: true } : { ok: false, detail: "不是函数" };
}

/** 探一个字段/方法是否存在（不看类型）。 */
function probeField(target: unknown, name: string): { ok: boolean; detail?: string } {
	if (target === undefined || target === null) return { ok: false, detail: "对象不存在" };
	return name in (target as object) ? { ok: true } : { ok: false, detail: "字段不存在" };
}

/** 探 `a.b.c` 路径上的每一层。直接读取而不是用 `in`，兼容 pi 的稳定代理对象。 */
function probePath(root: unknown, path: readonly string[]): { ok: boolean; detail?: string } {
	let current: unknown = root;
	for (const [index, key] of path.entries()) {
		if (current === undefined || current === null) {
			return { ok: false, detail: `第 ${index + 1} 层（${key}）不存在` };
		}
		const next = (current as AnyRecord)[key];
		if (next === undefined) return { ok: false, detail: `缺 ${key}` };
		current = next;
	}
	return { ok: true };
}

/** 只探"在不在"，不看值。 */
function row(group: string, label: string, result: { ok: boolean; detail?: string }): CompatRow {
	return { group, label, ok: result.ok, detail: result.ok ? undefined : result.detail };
}

/**
 * 全部探测。`pi` / `ctx` 必须传**活的对象**：实例 API 与 ctx 上的东西只能用它们探。
 */
export function collectCompatReport(pi: ExtensionAPI, ctx: ExtensionContext): CompatRow[] {
	const rows: CompatRow[] = [];

	// ---- pi 包导出（静态 import）----
	const exports: ReadonlyArray<[string, unknown]> = [
		["VERSION", VERSION],
		["estimateTokens", estimateTokens],
		["initTheme", initTheme],
		["keyText", keyText],
		["keyHint", keyHint],
		["getSelectListTheme", getSelectListTheme],
		["CustomEditor", CustomEditor],
		["Loader", Loader],
		["AssistantMessageComponent", AssistantMessageComponent],
		["UserMessageComponent", UserMessageComponent],
		["SkillInvocationMessageComponent", SkillInvocationMessageComponent],
		["BashExecutionComponent", BashExecutionComponent],
		["CompactionSummaryMessageComponent", CompactionSummaryMessageComponent],
		["BranchSummaryMessageComponent", BranchSummaryMessageComponent],
	];
	for (const [label, value] of exports) {
		rows.push(row("pi 包导出", label, value === undefined ? { ok: false, detail: "未导出" } : { ok: true }));
	}

	// ---- pi 实例 API（我们用到的）----
	for (const name of [
		"on",
		"registerShortcut",
		"registerToolRenderer",
		"registerMarkdownTransformer",
		"appendUsage",
		"getMcpServers",
		"getAllTools",
		"getSettings",
		"registerMcpServer",
		"getThinkingLevel",
		"setModel",
		"setThinkingLevel",
		"setSessionName",
	]) {
		rows.push(row("pi 实例", `pi.${name}`, probeFunction(pi, name)));
	}

	// ---- ctx 与 sessionManager（面板/状态栏读的东西）----
	const manager = (ctx as unknown as AnyRecord).sessionManager;
	for (const name of ["mode", "cwd", "model", "ui", "getContextUsage", "isIdle"] as const) {
		const result = name === "getContextUsage" || name === "isIdle"
			? probeFunction(ctx, name)
			: probeField(ctx, name);
		rows.push(row("ctx", `ctx.${name}`, result));
	}
	for (const name of ["getCwd", "getBranch", "getSessionName", "buildSessionProjection", "getSessionFile", "getSessionDir"]) {
		rows.push(row("sessionManager", `sessionManager.${name}`, probeFunction(manager, name)));
	}
	for (const name of [
		"custom",
		"setHeader",
		"setFooter",
		"setWidget",
		"setEditorComponent",
		"setStatus",
		"setWorkingIndicator",
		"setWorkingMessage",
	]) {
		rows.push(row("ctx.ui", `ui.${name}`, probeFunction((ctx as unknown as AnyRecord).ui, name)));
	}
	rows.push(row("ctx.ui", "ui.theme.fg / ui.theme.bg", probeFunction(ctx.ui.theme, "fg")));
	const fgAnsi = probePath(ctx.ui.theme, ["fgAnsi"]);
	const bgAnsi = probePath(ctx.ui.theme, ["bgAnsi"]);
	rows.push(row("ctx.ui", "ui.theme.fgAnsi / bgAnsi（主题 token 表）", {
		ok: fgAnsi.ok && bgAnsi.ok,
		detail: fgAnsi.ok ? bgAnsi.detail : fgAnsi.detail,
	}));
	// `selectList` 属于 CustomEditor 收到的 EditorTheme，不属于 ctx.ui.theme；
	// 这里检查同一来源的公开工厂结果，避免把两个 Theme 形状混成一条假失败。
	let selectListTheme: unknown;
	try {
		selectListTheme = typeof getSelectListTheme === "function" ? getSelectListTheme() : undefined;
	} catch {
		selectListTheme = undefined;
	}
	rows.push(row("pi 包导出", "getSelectListTheme().selectedText", probeFunction(selectListTheme, "selectedText")));

	// ---- 原型补丁目标（8 个原型 / 15 个槽位）----
	const protos: ReadonlyArray<[string, unknown, readonly string[]]> = [
		["AssistantMessageComponent", assistantPrototype(), ["render", "handleMouse", "updateContent", "setHideThinkingBlock"]],
		["UserMessageComponent", userMessagePrototype(), ["render", "invalidate"]],
		["SkillInvocationMessageComponent", skillBannerPrototype(), ["updateDisplay", "setPaddingX"]],
		["BashExecutionComponent", bashExecutionPrototype(), ["updateDisplay"]],
		["CompactionSummaryMessageComponent", compactionSummaryPrototype(), ["updateDisplay"]],
		["BranchSummaryMessageComponent", branchSummaryPrototype(), ["updateDisplay"]],
		["Loader", loaderPrototype(), ["updateDisplay", "restartAnimation"]],
		["CustomEditor", editorPrototype(), ["render", "handleInput"]],
	];
	for (const [label, proto, methods] of protos) {
		for (const method of methods) {
			// 方法可能继承自父类：沿原型链找（`in` 覆盖继承，`typeof` 仍要判函数）。
			rows.push(row("原型补丁", `${label}.${method}`, probeFunction(proto, method)));
		}
	}

	// 私有能力与安装入口共用 pi-host 的同一份计划。实例字段仍然是 unknown，
	// 不在静态面板里伪造“通过”或“失败”。
	for (const check of inspectHostCapabilities()) {
		const mark = check.state === "present" ? "可用" : check.state === "unknown" ? "未验证" : "缺失";
		rows.push({
			group: "能力接缝",
			label: `${check.feature} · ${check.id}`,
			// optional/enhanced 缺失是降级，不计入“失败”；required 缺失才阻塞 feature。
			ok: check.state !== "missing" || check.tier !== "required",
			detail: check.state === "present" ? undefined : `${mark}（${check.detail ?? "运行时能力"}）`,
			status: check.state === "present"
				? "ready"
				: check.state === "unknown"
					? "unknown"
					: check.tier === "required" ? "blocked" : "degraded",
		});
	}
	const plan = buildHostCapabilityPlan(FEATURES, pi);
	for (const decision of Object.values(plan.features)) {
		rows.push({
			group: "能力计划",
			label: decision.feature,
			ok: decision.outcome !== "blocked",
			detail: decision.outcome === "ready" ? undefined : `${decision.outcome}，fallback=${decision.fallback}`,
			status: decision.outcome,
		});
	}

	return rows;
}

/** 汇总：总数 / 通过数 / 失败项。 */
export function compatSummary(rows: readonly CompatRow[]): { total: number; ok: number; failed: CompatRow[] } {
	const failed = rows.filter((entry) => !entry.ok);
	return { total: rows.length, ok: rows.length - failed.length, failed };
}

/** 把探测结果排成面板行：分组小标题 + `✔/✘ 名字 — 原因`。 */
export function formatCompatRows(rows: readonly CompatRow[]): string[] {
	const lines: string[] = [];
	let group: string | undefined;
	for (const entry of rows) {
		if (entry.group !== group) {
			group = entry.group;
			lines.push(`  ${group}`);
		}
		const mark = entry.status === "degraded"
			? "~"
			: entry.status === "disabled"
				? "—"
				: entry.status === "unknown"
					? "?"
					: entry.ok ? `${sgr(PALETTE_OK)}✔${RESET_FG}` : `${sgr(PALETTE_BAD)}✘${RESET_FG}`;
		const detail = entry.detail === undefined ? "" : `  — ${entry.detail}`;
		lines.push(`  ${mark} ${entry.label}${detail}`);
	}
	return lines;
}

/**
 * 打开自检面板（`alt+c`）。探测在打开时做一次快照：这是"升级后立刻看一眼"的工具，
 * 不做常驻刷新。
 */
export async function openCompatPanel(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	if (ctx.mode !== "tui") return;
	const rows = collectCompatReport(pi, ctx);
	const summary = compatSummary(rows);
	const version = typeof VERSION === "string" ? VERSION : "未知版本";
	const lines = formatCompatRows(rows);
	const status = summary.failed.length === 0
		? `全部 ${summary.total} 项通过`
		: `${summary.failed.length} / ${summary.total} 项失败`;
	await openOverlay(ctx, {
		title: `兼容性自检 · ${status} · pi ${version}`,
		lines,
	});
}