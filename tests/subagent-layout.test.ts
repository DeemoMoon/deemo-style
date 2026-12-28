/**
 * 子代理 4b：标题与正文的块族对齐、窄宽保状态标与紧凑入口、热区同源、无 task 首行连接符。
 *
 * 运行：bash tests/run.sh
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";

initTheme("dark");

import { stripAnsi } from "../extensions/ui-style.modules/ansi.ts";
import {
	mixRgb,
	PALETTE_TOOL_REGISTERED,
	PREVIEW_CONNECTOR_FIRST,
	UI_INDENT,
	sgr,
} from "../extensions/ui-style.modules/theme.ts";
import { spiralCometFrame } from "../extensions/ui-style.modules/motion.ts";
import {
	layoutSubagentTitle,
	subagentTitleData,
} from "../extensions/ui-style.modules/subagent-data.ts";
import { subagentPanel } from "../extensions/ui-style.modules/subagent-panel.ts";
import { setOverlayUiForTest } from "../extensions/ui-style.modules/result-overlay.ts";

const theme = { fg: (_token, text) => text };

function baseContext(args, overrides = {}) {
	return {
		args,
		state: {},
		cwd: "/tmp",
		executionStarted: true,
		argsComplete: true,
		isPartial: false,
		expanded: false,
		isError: false,
		invalidate() {},
		...overrides,
	};
}

function connectorCount(lines) {
	return lines.join("\n").match(/⎿/gu)?.length ?? 0;
}

test("子代理标题：左端用 UI_INDENT，宽屏 full 入口、窄屏保状态标与紧凑 ↗ 且热区同源", () => {
	const clock = { startedAt: 1_000, endedAt: 2_500 };
	const data = subagentTitleData("reviewer", { kind: "ok" }, clock, false, 2_500);
	const wide = layoutSubagentTitle(data, { width: 100, showResult: true });
	const widePlain = stripAnsi(wide.line);
	assert.ok(wide.line.startsWith(UI_INDENT), `标题左端应与工具标题一致（UI_INDENT）：${JSON.stringify(widePlain)}`);
	assert.ok(widePlain.slice(UI_INDENT.length).startsWith("\uF4BE"), `缩进后紧接子代理图标：${widePlain}`);
	assert.match(widePlain, /子代理 · reviewer/);
	assert.match(widePlain, /✔/);
	assert.match(widePlain, /\[查看结果 ↗\]/);
	assert.ok(visibleWidth(wide.line) <= 100);
	const fullAction = "[查看结果 ↗]";
	const fullIndex = widePlain.lastIndexOf(fullAction);
	const fullStart = visibleWidth(widePlain.slice(0, fullIndex));
	assert.deepEqual(wide.actionRange, { start: fullStart, end: fullStart + visibleWidth(fullAction) });

	for (const width of [12, 16, 18, 24, 32]) {
		const layout = layoutSubagentTitle(data, { width, showResult: true });
		const plain = stripAnsi(layout.line);
		assert.ok(visibleWidth(layout.line) <= width, `width=${width} 超宽：${visibleWidth(layout.line)} ${plain}`);
		assert.ok(layout.line.startsWith(UI_INDENT), `width=${width} 标题左端仍应缩进`);
		assert.ok(plain.includes("✔"), `width=${width} 应尽量保留状态标：${plain}`);
		assert.ok(plain.includes("↗"), `width=${width} 应尽量保留紧凑查看结果入口：${plain}`);
		assert.ok(layout.actionRange, `width=${width} 紧凑入口应可点：${plain}`);
		const arrowIndex = plain.lastIndexOf("↗");
		const arrowStart = visibleWidth(plain.slice(0, arrowIndex));
		assert.deepEqual(
			layout.actionRange,
			{ start: arrowStart, end: arrowStart + visibleWidth("↗") },
			`width=${width} 热区必须来自最终渲染行：${plain}`,
		);
	}
	for (let width = 1; width <= 80; width += 1) {
		for (const showResult of [false, true]) {
			const layout = layoutSubagentTitle(data, { width, showResult });
			const plain = stripAnsi(layout.line);
			assert.ok(visibleWidth(layout.line) <= width, `width=${width} showResult=${showResult} 超宽：${plain}`);
			if (layout.actionRange) {
				assert.ok(layout.actionRange.start >= 0 && layout.actionRange.end <= width, `width=${width} 热区越界`);
				assert.ok(plain.endsWith("↗") || plain.endsWith("[查看结果 ↗]"), `width=${width} 热区必须落在末尾入口：${plain}`);
			}
		}
	}
});

test("子代理标题：保留排队暗蓝与运行末尾彗星扫光", () => {
	const queued = layoutSubagentTitle(
		subagentTitleData("reviewer", { kind: "queued" }, { startedAt: 1_000 }, false, 1_500),
		{ width: 80 },
	);
	const queuedGlyph = spiralCometFrame(1_500, 1_000);
	assert.ok(stripAnsi(queued.line).includes(queuedGlyph), "排队标题仍带螺旋彗星");
	const queuedDim = sgr(mixRgb(PALETTE_TOOL_REGISTERED, [0, 0, 0], 0.25));
	assert.ok(queued.line.includes(queuedDim), "排队标题标记仍用暗注册蓝");
	assert.ok(queued.line.includes(`${sgr(mixRgb(PALETTE_TOOL_REGISTERED, [0, 0, 0], 0.25))}${queuedGlyph}`));

	const data = subagentTitleData("reviewer", { kind: "running" }, { startedAt: 1_000 }, true, 1_500);
	const running = layoutSubagentTitle(data, { width: 80 });
	const plain = stripAnsi(running.line);
	assert.ok(plain.includes("\uF4BE 子代理 · reviewer"), "运行标题格式保留");
	assert.ok(plain.includes(" · " + data.glyph), "运行状态彗星仍在标题末尾");
	assert.ok(!running.line.includes(queuedDim), "运行标题标记随整行扫光，不用静态暗蓝");
});

test("HeaderView：cache miss 每帧只算一次标题数据，缩进与窄屏点击热区同步", async () => {
	const panel = subagentPanel();
	const state = { startedAt: 1_000, endedAt: 1_500 };
	let markReads = 0;
	Object.defineProperty(state, "mark", {
		configurable: true,
		get() {
			markReads += 1;
			return { kind: "ok" };
		},
	});
	const ctx = baseContext({ role: "reviewer", task: "检查这个模块的接口" }, { state });
	const args = ctx.args;
	const view = panel.renderCall(args, theme, ctx);
	view.render(80);
	assert.equal(markReads, 1, "cache miss 不应在 cacheKey 与 renderLines 各算一次");
	view.invalidate();
	const readsBefore = markReads;
	view.render(80);
	assert.equal(markReads - readsBefore, 1, "invalidate 后 cache miss 仍只算一次");

	const opened = [];
	setOverlayUiForTest({
		onTerminalInput: () => () => {},
		custom: async (factory) => {
			opened.push(factory({ terminal: { rows: 30 } }, theme, {}, () => {}));
		},
	});
	try {
		const clickState = { startedAt: 1_000, endedAt: 1_500, mark: { kind: "ok" } };
		const clickArgs = { role: "reviewer", task: "检查这个模块的接口" };
		const clickCtx = baseContext(clickArgs, { state: clickState });
		panel.renderResult(
			{
				content: [],
				details: { role: "reviewer", status: "completed", output: "结论正文" },
				isError: false,
			},
			{ expanded: false, isPartial: false },
			theme,
			clickCtx,
		);
		const titleView = panel.renderCall(clickArgs, theme, clickCtx);
		const wideLine = titleView.render(100)[0] ?? "";
		const widePlain = stripAnsi(wideLine);
		assert.ok(wideLine.startsWith(UI_INDENT));
		const wideX = visibleWidth(widePlain.slice(0, widePlain.indexOf("[查看结果")));
		const click = (x, width) => titleView.handleMouse({
			type: "click", button: "left", x, y: 0, width, height: 10, screenX: x, screenY: 0,
		});
		assert.equal(click(wideX, 100)?.handled, true);
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.equal(opened.length, 1, "宽屏点完整入口应开弹窗");

		const narrowLine = titleView.render(18)[0] ?? "";
		const narrowPlain = stripAnsi(narrowLine);
		assert.ok(visibleWidth(narrowLine) <= 18, `窄屏标题不超宽：${visibleWidth(narrowLine)} ${narrowPlain}`);
		assert.ok(narrowPlain.includes("✔") && narrowPlain.includes("↗"), `窄屏保状态标与紧凑入口：${narrowPlain}`);
		const arrowX = visibleWidth(narrowPlain.slice(0, narrowPlain.lastIndexOf("↗")));
		assert.equal(click(arrowX, 18)?.handled, true);
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.equal(opened.length, 2, "窄屏点紧凑 ↗ 也应开弹窗");

		assert.equal(click(UI_INDENT.length, 18)?.handled, true);
		assert.equal(opened.length, 2, "点标题其它位置只切换展开，不误开弹窗");
	} finally {
		setOverlayUiForTest(undefined);
	}
});

test("子代理正文：无 task 时首行有且仅有一个 ⎿；有 task 时正文续行不双画", () => {
	const panel = subagentPanel();
	const progressDetails = {
		role: "reviewer", status: "running", phase: "child",
		current: { tool: "read", target: "src/index.ts" },
	};
	const renderProgress = (args) => {
		const ctx = baseContext(args);
		const view = panel.renderResult(
			{ content: [], details: progressDetails, isError: false },
			{ expanded: false, isPartial: true },
			theme,
			ctx,
		);
		return view.render(80);
	};

	const noTaskLines = renderProgress({ role: "reviewer" });
	const noTaskPlain = noTaskLines.map(stripAnsi);
	assert.ok(noTaskPlain[0]?.startsWith(`${UI_INDENT}${PREVIEW_CONNECTOR_FIRST}`), `无 task 首行应有连接符：${noTaskPlain[0]}`);
	assert.equal(connectorCount(noTaskLines), 1, `无 task 只应有一个首行连接符：\n${noTaskPlain.join("\n")}`);
	assert.ok(noTaskLines.every((line) => visibleWidth(line) <= 80));

	const withTaskLines = renderProgress({ role: "reviewer", task: "检查这个模块" });
	const withTaskPlain = withTaskLines.map(stripAnsi);
	assert.ok(withTaskPlain[0]?.startsWith(UI_INDENT), "正文仍从块族缩进开始");
	assert.ok(!withTaskPlain[0]?.includes("⎿"), `有 task 时正文不应再画首个 ⎿：${withTaskPlain[0]}`);
	assert.equal(connectorCount(withTaskLines), 0, "任务组件之外的正文行都为续行前缀");

	const taskCtx = baseContext({ role: "reviewer", task: "检查这个模块" });
	const taskHeader = panel.renderCall(taskCtx.args, theme, taskCtx).render(80);
	const combined = [...taskHeader, ...withTaskLines];
	assert.equal(connectorCount(combined), 1, `有 task 时整块只应有一个 ⎿：\n${combined.map(stripAnsi).join("\n")}`);

	const candidateDetails = {
		role: "implementer", status: "completed", output: "结论正文",
		candidate: { commit: "a1b2c3d4e5f60718", base: "9f8e7d6c5b4a3928", worktree: "/tmp/w" },
	};
	const resultCtx = baseContext({ role: "implementer" });
	const resultLines = panel.renderResult(
		{ content: [], details: candidateDetails, isError: false },
		{ expanded: false, isPartial: false },
		theme,
		resultCtx,
	).render(80);
	const resultPlain = resultLines.map(stripAnsi);
	assert.ok(resultPlain[0]?.startsWith(`${UI_INDENT}${PREVIEW_CONNECTOR_FIRST}`), `无 task 完成态首行应有连接符：${resultPlain[0]}`);
	assert.ok(resultPlain[0]?.includes("候选提交"));
	assert.equal(connectorCount(resultLines), 1, `候选与结论只共享一个首行 ⎿：\n${resultPlain.join("\n")}`);

	const fallbackCtx = baseContext({ role: "scout" });
	const fallbackLines = panel.renderResult(
		{ content: [{ type: "text", text: "FALLBACK-TEXT" }], details: undefined, isError: false },
		{ expanded: false, isPartial: false },
		theme,
		fallbackCtx,
	).render(80);
	assert.ok(stripAnsi(fallbackLines[0] ?? "").startsWith(`${UI_INDENT}${PREVIEW_CONNECTOR_FIRST}`));
	assert.match(stripAnsi(fallbackLines.join("\n")), /FALLBACK-TEXT/);
});
