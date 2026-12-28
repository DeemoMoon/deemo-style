/**
 * `/context` 面板的宽度与缩放布局：
 *   - 内宽 60/61 时网格不截掉末格，汇总百分比完整；
 *   - 常规宽度（≥62）仍左右并排，类别/配色/统计/空行契约不变；
 *   - 窄屏上下堆叠、缩窄网格列距、汇总优先保住数字，明细降列但可读；
 *   - 浮层缩放时 openOverlay 调用 rebuild 重排同一份模型，不重新请求上下文。
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { stripAnsi } from "../extensions/ui-style.modules/ansi.ts";
import { buildContextPanelModel, renderContextPanelLines } from "../extensions/ui-style.modules/context-panel-view.ts";
import { setupContextPanel } from "../extensions/ui-style.modules/context-panel.ts";
import { resetContextUsageCache } from "../extensions/ui-style.modules/text.ts";

const plainTheme = { fg: (_token: string, text: string): string => text };

const ITEM_LABELS = ["规则", "基础说明", "工具清单", "其他项"];

function layoutModel() {
	return buildContextPanelModel({
		categories: [
			{
				key: "system" as const,
				label: "系统提示词",
				tokens: 5000,
				items: [
					{ label: ITEM_LABELS[0]!, tokens: 2500 },
					{ label: ITEM_LABELS[1]!, tokens: 1500 },
					{ label: ITEM_LABELS[2]!, tokens: 700 },
					{ label: ITEM_LABELS[3]!, tokens: 300 },
				],
			},
			{ key: "tools" as const, label: "工具定义", tokens: 2000, items: [{ label: "bash", tokens: 2000 }] },
			{ key: "skills" as const, label: "技能提示词", tokens: 500, items: [] },
			{ key: "files" as const, label: "文件", tokens: 1000, items: [] },
			{ key: "messages" as const, label: "对话消息", tokens: 1000, items: [] },
			{ key: "toolResults" as const, label: "工具结果", tokens: 500, items: [] },
			{ key: "other" as const, label: "其他", tokens: 500, items: [] },
		],
		windowTokens: 100_000,
		usedTokens: 9000,
		reportedInputTokens: 1000,
		reserveTokens: 16_000,
		detailNote: "明细（测试）",
	});
}

const isPureGridLine = (line: string): boolean => {
	const trimmed = line.trim();
	return trimmed.length > 0 && /^[⛁⛀⛶ ]+$/u.test(trimmed) && /[⛁⛀⛶]/u.test(trimmed);
};

function upperLines(lines: readonly string[]): string[] {
	const detailAt = lines.findIndex((line) => line.includes("明细"));
	return detailAt < 0 ? [...lines] : lines.slice(0, detailAt);
}

test("context panel：内宽 60/61 不截网格末格与汇总百分比，常规宽度仍左右并排", () => {
	const model = layoutModel();
	for (const width of [60, 61]) {
		const lines = renderContextPanelLines(model, width, plainTheme);
		const stripped = lines.map(stripAnsi);
		assert.ok(lines.every((line) => visibleWidth(line) <= width), `内宽 ${width} 不得超宽`);
		const upper = upperLines(stripped);
		const gridRows = upper.filter(isPureGridLine);
		assert.equal(gridRows.length, 9, `内宽 ${width} 应上下堆叠出 9 行网格`);
		for (const row of gridRows) {
			assert.equal(visibleWidth(row.trim()), 31, "16 列网格（16 格 + 15 空格）应完整显示");
			assert.equal(row.includes("…"), false, "网格行不能被截断");
		}
		assert.ok(gridRows.at(-1)!.trimEnd().endsWith("⛶"), "网格末格（右下角）应保留");
		const gridLast = upper.map((line, i) => (isPureGridLine(line) ? i : -1)).filter((i) => i >= 0).at(-1)!;
		const systemRow = upper.find((line) => line.includes("系统提示词"));
		assert.ok(systemRow, "汇总应包含系统提示词");
		assert.ok(upper.indexOf(systemRow) > gridLast, "汇总应与网格上下堆叠，不挤在半区里被截断");
		assert.ok(systemRow.trimEnd().endsWith("≈5.0%"), `汇总百分比应完整：${systemRow}`);
		const reserveRow = upper.find((line) => line.includes("压缩预留"))!;
		assert.ok(reserveRow.includes("16k tok") && reserveRow.trimEnd().endsWith("16.0%"), `压缩预留数字应完整：${reserveRow}`);
		const freeRow = upper.find((line) => line.includes("剩余"))!;
		assert.ok(freeRow.includes("91k tok") && freeRow.trimEnd().endsWith("91.0%"), `剩余数字应完整：${freeRow}`);
	}

	for (const width of [62, 74]) {
		const lines = renderContextPanelLines(model, width, plainTheme);
		const stripped = lines.map(stripAnsi);
		assert.ok(lines.every((line) => visibleWidth(line) <= width), `常规内宽 ${width} 不得超宽`);
		const upper = upperLines(stripped);
		assert.equal(upper.filter(isPureGridLine).length, 0, `内宽 ${width} 保持常规左右并排，不上下堆叠`);
		const systemRow = upper.find((line) => line.includes("系统提示词"))!;
		assert.ok((systemRow.match(/⛁/gu) ?? []).length > 3, "网格与汇总在同一行");
		assert.ok(systemRow.trimEnd().endsWith("≈5.0%"), "常规宽度汇总百分比完整");
		// 常规布局契约：首行前 1 行、顶部汇总后 1 空行，上半部分行间不空行，明细前 1 空行。
		const headerAt = stripped.findIndex((line) => line.includes("上下文窗口") || line.includes("窗口 "));
		assert.equal(headerAt, 1);
		const firstBlankAfterHeader = stripped.findIndex((line, i) => i > headerAt && line === "");
		assert.ok(firstBlankAfterHeader > headerAt, "顶部汇总行后留 1 空行");
		const detailAt = stripped.findIndex((line) => line.includes("明细"));
		for (let i = firstBlankAfterHeader + 1; i < detailAt - 1; i += 1) {
			assert.notEqual(stripped[i], "", `上半部分第 ${i} 行不该是空行`);
		}
		assert.equal(stripped[detailAt - 1], "", "明细前留 1 空行");
		assert.equal(stripped[detailAt + 1], "", "明细区每行空一行");
	}
});

test("context panel：更窄内宽下网格缩列距、汇总数字完整、明细降列可读", () => {
	const model = layoutModel();
	for (const width of [30, 40]) {
		const lines = renderContextPanelLines(model, width, plainTheme);
		const stripped = lines.map(stripAnsi);
		assert.ok(lines.every((line) => visibleWidth(line) <= width), `内宽 ${width} 不得超宽`);
		const upper = upperLines(stripped);
		const gridRows = upper.filter(isPureGridLine);
		assert.equal(gridRows.length, 9, `内宽 ${width} 网格完整 9 行`);
		const expectedGridWidth = width >= 31 ? 31 : 16;
		for (const row of gridRows) {
			assert.equal(visibleWidth(row.trim()), expectedGridWidth, `内宽 ${width} 网格列距应缩到刚好放下 16 格`);
			assert.equal(row.includes("…"), false, "网格不得截断");
		}
		assert.equal(upper.some((line) => line.includes("…")), false, `内宽 ${width} 汇总标签与数字不被截断`);
		assert.ok(upper.some((line) => line.includes("系统提示词") && line.trimEnd().endsWith("≈5.0%")));
		assert.ok(upper.some((line) => line.includes("压缩预留") && line.trimEnd().endsWith("16.0%")));
		assert.ok(upper.some((line) => line.includes("剩余") && line.trimEnd().endsWith("91.0%")));

		const joined = stripped.join("\n");
		for (const label of ITEM_LABELS) assert.ok(joined.includes(label), `内宽 ${width} 明细仍显示条目 ${label}`);
		assert.ok(joined.includes("≈2.5k"), "明细 token 值保留");
		assert.ok(joined.includes("≈2.5%"), "明细百分比保留");
	}
});

test("context panel：缩放时 rebuild 用传入实际内宽重排，不重新请求上下文", async () => {
	resetContextUsageCache();
	const localCommands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
	setupContextPanel({
		on() {},
		registerCommand(name: string, command: { handler: (args: string, ctx: unknown) => Promise<void> }) {
			localCommands.set(name, command);
		},
	} as never);
	let usageCalls = 0;
	const terminal = { columns: 120, rows: 120 };
	const tui = { terminal, requestRender() {} };
	let component: { render(width: number): string[] } | undefined;
	let customOptions: { overlayOptions: () => { readonly width: number } } | undefined;
	let customCalls = 0;
	const ctx = {
		mode: "tui",
		cwd: "/work/project",
		model: { id: "layout-model", provider: "test", api: "openai-responses", contextWindow: 200_000 },
		sessionManager: {
			getSessionId: () => "context-layout-resize-session",
			getLeafId: () => "leaf",
			buildSessionProjection: () => ({ messages: [] }),
			getBranch: () => [],
		},
		getContextUsage: () => {
			usageCalls += 1;
			return { tokens: 6000, contextWindow: 200_000 };
		},
		getSystemPromptOptions: () => undefined,
		ui: {
			theme: plainTheme,
			custom: (factory: Function, options: { overlayOptions: () => { readonly width: number } }) => {
				customCalls += 1;
				customOptions = options;
				component = factory(tui, plainTheme, {}, () => {});
				return Promise.resolve();
			},
		},
	};
	const handler = localCommands.get("context")!.handler;
	const previousColumns = process.stdout.columns;
	Object.defineProperty(process.stdout, "columns", { value: 120, configurable: true, writable: true });
	try {
		await handler("", ctx);
		assert.ok(component && customOptions, "应挂载浮层组件");
		assert.equal(usageCalls, 1, "打开时只取一次上下文用量");
		assert.equal(customCalls, 1);
		const layout = customOptions!.overlayOptions();
		const wideWidth = layout.width;
		const wideLines = component!.render(layout.width);
		assert.ok(wideLines.some((line) => stripAnsi(line).includes("压缩预留")));
		const usageBeforeResize = usageCalls;

		terminal.columns = 60;
		const narrowWidth = layout.width;
		assert.ok(narrowWidth < wideWidth, `终端收窄后浮层宽度应跟着变窄：${wideWidth} -> ${narrowWidth}`);
		assert.ok(narrowWidth <= terminal.columns, "浮层宽度不得超过实际可用终端宽度");
		const narrowLines = component!.render(layout.width);
		assert.ok(narrowLines.every((line) => visibleWidth(line) <= terminal.columns), "窄屏输出不得超宽");
		assert.ok(narrowLines.length > wideLines.length, "同一模型按新内宽重排（上下堆叠）而不是沿用旧内容");
		const narrowText = narrowLines.map(stripAnsi).join("\n");
		assert.ok(narrowText.includes("压缩预留") && narrowText.includes("剩余"), "缩放后仍渲染完整面板");
		assert.equal(usageCalls, usageBeforeResize, "缩放重排不得重新请求上下文");
		assert.equal(customCalls, 1, "缩放不重新打开浮层");

		terminal.columns = 120;
		assert.equal(layout.width, wideWidth, "放大后宽度恢复");
		component!.render(layout.width);
		assert.equal(usageCalls, usageBeforeResize, "再次缩放仍不重新请求上下文");
	} finally {
		Object.defineProperty(process.stdout, "columns", {
			value: previousColumns,
			configurable: true,
			writable: true,
		});
	}
});

test("context panel：窄屏打开后放大，浮层宽度跟随实际列数而不锁在初始窄宽", async () => {
	resetContextUsageCache();
	const localCommands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
	setupContextPanel({
		on() {},
		registerCommand(name: string, command: { handler: (args: string, ctx: unknown) => Promise<void> }) {
			localCommands.set(name, command);
		},
	} as never);
	let usageCalls = 0;
	const terminal = { columns: 60, rows: 120 };
	const tui = { terminal, requestRender() {} };
	let component: { render(width: number): string[] } | undefined;
	let customOptions: { overlayOptions: () => { readonly width: number } } | undefined;
	let customCalls = 0;
	const ctx = {
		mode: "tui",
		cwd: "/work/project",
		model: { id: "layout-model", provider: "test", api: "openai-responses", contextWindow: 200_000 },
		sessionManager: {
			getSessionId: () => "context-layout-narrow-to-wide-session",
			getLeafId: () => "leaf",
			buildSessionProjection: () => ({ messages: [] }),
			getBranch: () => [],
		},
		getContextUsage: () => {
			usageCalls += 1;
			return { tokens: 6000, contextWindow: 200_000 };
		},
		getSystemPromptOptions: () => undefined,
		ui: {
			theme: plainTheme,
			custom: (factory: Function, options: { overlayOptions: () => { readonly width: number } }) => {
				customCalls += 1;
				customOptions = options;
				component = factory(tui, plainTheme, {}, () => {});
				return Promise.resolve();
			},
		},
	};
	const handler = localCommands.get("context")!.handler;
	const previousColumns = process.stdout.columns;
	Object.defineProperty(process.stdout, "columns", { value: 60, configurable: true, writable: true });
	try {
		await handler("", ctx);
		assert.ok(component && customOptions, "应挂载浮层组件");
		assert.equal(usageCalls, 1, "打开时只取一次上下文用量");
		assert.equal(customCalls, 1);
		const layout = customOptions!.overlayOptions();
		const narrowWidth = layout.width;
		assert.ok(narrowWidth <= terminal.columns, "初始窄屏宽度不得超过实际终端列数");
		const narrowLines = component!.render(layout.width);
		assert.ok(narrowLines.every((line) => visibleWidth(line) <= terminal.columns), "窄屏输出不得超宽");
		const innerLines = (lines: readonly string[]): string[] =>
			lines.map(stripAnsi).map((line) => line.replace(/^│ /u, "").replace(/ │$/u, "").trimEnd());
		const narrowUpper = upperLines(innerLines(narrowLines));
		assert.equal(narrowUpper.filter(isPureGridLine).length, 9, "窄屏初始按当前窄宽上下堆叠");
		const usageBeforeResize = usageCalls;

		terminal.columns = 120;
		const wideWidth = layout.width;
		assert.ok(wideWidth > narrowWidth, `放大后浮层宽度应跟随终端恢复：${narrowWidth} -> ${wideWidth}`);
		assert.equal(wideWidth, 94, "宽屏应恢复到 /context 自然上限 90 内宽（含边框 94）");
		const wideLines = component!.render(layout.width);
		assert.ok(wideLines.every((line) => visibleWidth(line) <= wideWidth), "放大后输出不得超宽");
		assert.ok(wideLines.length < narrowLines.length, "放大后按宽屏重新排版（左右并排），不锁在初始窄宽");
		const wideUpper = upperLines(innerLines(wideLines));
		assert.equal(wideUpper.filter(isPureGridLine).length, 0, "放大后恢复常规左右并排");
		assert.ok(
			wideUpper.some((line) => line.includes("提示词") && (line.match(/[⛁⛀⛶]/gu) ?? []).length > 3),
			"网格与汇总回到同一行"
		);
		assert.equal(usageCalls, usageBeforeResize, "缩放重排不得重新请求上下文");
		assert.equal(customCalls, 1, "缩放不重新打开浮层");
	} finally {
		Object.defineProperty(process.stdout, "columns", {
			value: previousColumns,
			configurable: true,
			writable: true,
		});
	}
});
