/**
 * 会话信息面板交互回归：直接用公开入口 setupSessionInfoPanel + mock ctx，
 * 通过真实组件的 handleInput / handleMouse / render 验证鼠标、终端缩放、键盘协议与异步关闭。
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { createJiti } from "jiti";
import { visibleWidth } from "@earendil-works/pi-tui";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const piMain = await jiti.import("@earendil-works/pi-coding-agent");
piMain.initTheme("dark");
const { setupSessionInfoPanel } = await jiti.import(
	"../extensions/ui-style.modules/info-panel.ts",
);

const theme = {
	fg: (_token, text) => text,
	bg: (_token, text) => text,
	bold: (text) => text,
	italic: (text) => text,
	underline: (text) => text,
	inverse: (text) => text,
	strikethrough: (text) => text,
	getThinkingBorderColor: () => (text) => text,
	borderColor: (text) => text,
	selectList: { selectedText: (text) => text },
};

const strip = (text) =>
	text.replace(/\x1b\][^\x07]*\x07/g, "").replace(/\x1b\[[0-9;]*m/g, "");

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const mouseEvent = (over = {}) => ({
	type: "click",
	button: "left",
	clickCount: 1,
	x: 0,
	y: 0,
	width: 0,
	height: 0,
	shift: false,
	alt: false,
	ctrl: false,
	...over,
});

function defaultModels() {
	return [
		{ id: "model-a", provider: "p1", contextWindow: 200000, reasoning: true },
		{ id: "model-b", provider: "p2", contextWindow: 400000, reasoning: true },
		{ id: "model-c", provider: "p3", contextWindow: 100000, reasoning: false },
	];
}

async function openInfoPanel(options = {}) {
	const models = options.models ?? defaultModels();
	const sessionManager = {
		getCwd: () => options.cwd ?? "/tmp",
		getSessionId: () => "session-info-test",
		getSessionName: () => options.sessionName ?? "测试会话名",
		getLeafId: () => "leaf",
		getBranch: () => [],
		getEntries: () => [],
		getHeader: () => null,
	};
	const calls = [];
	const handlers = new Map();
	let shortcut;
	let panel = null;
	let overlayOptions = null;
	const terminal = {
		rows: options.rows ?? 40,
		columns: options.columns ?? 100,
	};
	const tui = {
		requestRender() {},
		terminal,
	};
	const ctx = {
		mode: "tui",
		cwd: options.cwd ?? "/tmp",
		model: options.currentModel ?? models[0],
		scopedModels: [],
		modelRegistry: { getAvailable: () => models },
		sessionManager,
		isIdle: () => options.idle ?? true,
		ui: {
			theme,
			custom(factory, opts) {
				overlayOptions = opts;
				panel = factory(tui, theme, undefined, () => {});
				return Promise.resolve();
			},
		},
	};
	const pi = {
		on(event, handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
		registerShortcut(key, opts) {
			if (key === "alt+i") shortcut = opts;
		},
		getThinkingLevel: () => options.thinking ?? "medium",
		async setModel(model) {
			calls.push(["model", model.id]);
			if (options.modelGate) await options.modelGate;
			return true;
		},
		setThinkingLevel(level) {
			calls.push(["level", level]);
		},
		setSessionName(name) {
			calls.push(["name", name]);
		},
	};
	setupSessionInfoPanel(pi);
	assert.ok(shortcut, "没有注册 alt+i");
	await shortcut.handler(ctx);
	assert.ok(panel, "面板没有打开");
	const width = () => {
		const opts = overlayOptions?.overlayOptions;
		return typeof opts === "function" ? opts().width : opts?.width;
	};
	return { ctx, panel, tui, width, calls, handlers, shortcut };
}

test("信息面板：下拉外 press 同步收起且不递归，后续 click 只行动一次", async () => {
	const h = await openInfoPanel({ models: defaultModels() });
	const { panel } = h;
	const render = () => panel.render(h.width()).map(strip);

	panel.handleInput("\t");
	panel.handleInput("\r");
	let lines = render();
	assert.ok(lines.join("\n").includes("→ model-a"), lines.join("\n"));

	const y = lines.findIndex((line) => line.includes("模型") && line.includes("model-a"));
	assert.ok(y >= 0);
	const arrowCol = visibleWidth(lines[y].slice(0, lines[y].indexOf("›")));
	assert.ok(arrowCol > 0);

	// 下拉打开时按到下拉外的模型箭头：press 只同步收起，不再递归重分类。
	const press = panel.handleMouse(mouseEvent({ type: "press", x: arrowCol, y }));
	assert.equal(press?.handled, true);
	assert.equal(h.calls.filter(([kind]) => kind === "model").length, 0);
	assert.ok(!render().join("\n").includes("→ model-a"), "press 后下拉应已收起");

	// 随后的 click 命中收起后的同一行，只切一次模型。
	panel.handleMouse(mouseEvent({ type: "click", x: arrowCol, y }));
	await tick();
	assert.deepEqual(h.calls.filter(([kind]) => kind === "model"), [["model", "model-b"]]);
});

test("信息面板：箭头 press+click 只在 click 切换一次，busy 期间鼠标不能绕过", async () => {
	let release;
	const gate = new Promise((resolve) => {
		release = resolve;
	});
	const h = await openInfoPanel({ modelGate: gate });
	const { panel } = h;
	const render = () => panel.render(h.width()).map(strip);
	const modelCalls = () => h.calls.filter(([kind]) => kind === "model");

	let lines = render();
	const y = lines.findIndex((line) => line.includes("模型") && line.includes("model-a"));
	assert.ok(y >= 0);
	const arrowCol = visibleWidth(lines[y].slice(0, lines[y].indexOf("›")));

	// 单击会同时收到 press + click；press 不能触发 setModel。
	panel.handleMouse(mouseEvent({ type: "press", x: arrowCol, y }));
	assert.equal(modelCalls().length, 0);
	panel.handleMouse(mouseEvent({ type: "click", x: arrowCol, y }));
	assert.equal(modelCalls().length, 1, "click 只应触发一次 setModel");

	// setModel 在途（busy）：重复点箭头、点值展开下拉、点会话名改名都不生效。
	panel.handleMouse(mouseEvent({ type: "click", x: arrowCol, y }));
	const modelLine = render()[y];
	const valueX = visibleWidth(modelLine.slice(0, modelLine.indexOf("model-a"))) + 1;
	panel.handleMouse(mouseEvent({ type: "click", x: valueX, y }));
	assert.equal(modelCalls().length, 1);
	assert.ok(!render().join("\n").includes("→ model-a"), "busy 时点值不应展开下拉");

	lines = render();
	const nameY = lines.findIndex((line) => line.includes("测试会话名"));
	const nameX = visibleWidth(lines[nameY].slice(0, lines[nameY].indexOf("测试会话名"))) + 1;
	panel.handleMouse(mouseEvent({ type: "click", x: nameX, y: nameY }));
	assert.ok(!render().join("\n").includes("输入名称"), "busy 时不能进入改名");

	release();
	await tick();
	assert.equal(modelCalls().length, 1);
	assert.ok(render().join("\n").includes("已切换到 model-b"));
});

test("信息面板：终端从 40 行缩到 8 行，下拉容量/query/选中项稳定且不震荡", async () => {
	const models = Array.from({ length: 40 }, (_, index) => ({
		id: `model-${String(index).padStart(2, "0")}`,
		provider: "p",
		contextWindow: 200000,
		reasoning: true,
	}));
	const h = await openInfoPanel({ models, currentModel: models[20], rows: 40 });
	const { panel, tui } = h;
	const width = h.width();
	const render = () => panel.render(width).map(strip);

	panel.handleInput("\t");
	panel.handleInput("\r");
	panel.handleInput("\x1b[B");
	panel.handleInput("\x1b[B");
	panel.handleInput("model"); // 查询在所有模型上都命中，用来确认缩放后 query 保留。
	let out = render().join("\n");
	assert.ok(out.includes("过滤：model"), out);
	assert.ok(out.includes("→ model-22"), out);

	// 40 行缩到 8 行：容量应动态收缩，外层视口优先保住选中项，且 top 不来回震荡。
	tui.terminal.rows = 8;
	const first = render();
	const second = render();
	assert.deepEqual(second, first, "缩小后连续两帧不应上下震荡");
	out = first.join("\n");
	assert.ok(out.includes("过滤：model"), "缩放后 query 必须保留");
	assert.ok(out.includes("→ model-22"), "缩放后选中项必须在视口内可见");

	// 略高一点能看到整个下拉框时，确认 SelectList 容量确实缩到 3（不是原 8 行）。
	tui.terminal.rows = 18;
	out = render().join("\n");
	const shown = new Set([...out.matchAll(/model-\d\d/g)].map((match) => match[0]));
	assert.ok(shown.size <= 4, `下拉容量应随终端收缩，实际可见：${[...shown].join(",")}`);
	assert.ok(out.includes("过滤：model"));
	assert.ok(out.includes("→ model-22"));
});

test("信息面板：普通面板滚轮滚动后不会被每帧 revealFocus 拉回焦点行", async () => {
	const h = await openInfoPanel({ rows: 10, sessionName: "独特会话名" });
	const { panel } = h;
	const render = () => panel.render(h.width()).map(strip);

	const before = render();
	const result = panel.handleMouse(
		mouseEvent({ type: "wheel", x: 5, y: 5, wheelDelta: 50 }),
	);
	assert.equal(result?.handled, true);
	const after = render();
	const again = render();
	assert.deepEqual(again, after, "连续渲染不应改变滚动位置");
	assert.notDeepEqual(after, before);
	assert.ok(
		!after.join("\n").includes("独特会话名"),
		`滚轮后不应被拉回焦点行：\n${after.join("\n")}`,
	);
});

test("信息面板改名：CSI-u、括号粘贴、双击全选、点击定位与编辑快捷键", async () => {
	const h = await openInfoPanel({ sessionName: "原名" });
	const { panel } = h;
	const render = () => panel.render(h.width()).map(strip);
	const nameCalls = () => h.calls.filter(([kind]) => kind === "name");

	let lines = render();
	let row = lines.findIndex((line) => line.includes("原名"));
	assert.ok(row > 0);
	let valueCol = visibleWidth(lines[row].slice(0, lines[row].indexOf("原名")));

	// 双击全选 → CSI-u 'a' 整体替换 → 括号粘贴追加 → Enter 提交。
	panel.handleMouse(
		mouseEvent({ type: "click", x: valueCol + 1, y: row, clickCount: 2 }),
	);
	panel.handleInput("\x1b[97u");
	let out = render().join("\n");
	assert.ok(out.includes("a"), out);
	assert.ok(!out.includes("[97u"), `CSI-u 不应落成 [97u：\n${out}`);
	panel.handleInput("\x1b[200~bc\x1b[201~");
	panel.handleInput("\r");
	await tick();
	assert.deepEqual(nameCalls(), [["name", "abc"]]);

	// 单击定位光标 + 编辑快捷键（End / 输入 / Left / Backspace）。
	lines = render();
	row = lines.findIndex((line) => line.includes("原名"));
	assert.ok(row > 0);
	valueCol = visibleWidth(lines[row].slice(0, lines[row].indexOf("原名")));
	panel.handleMouse(mouseEvent({ type: "click", x: valueCol + 2, y: row }));
	panel.handleInput("X");
	out = render().join("\n");
	assert.ok(out.includes("原X▏名"), `点击定位光标失效：\n${out}`);
	panel.handleInput("\x05"); // Ctrl+E → 行尾
	panel.handleInput("!");
	panel.handleInput("\x1b[D"); // ←
	panel.handleInput("\x7f"); // Backspace
	out = render().join("\n");
	assert.ok(out.includes("原X▏!"), `编辑快捷键失效：\n${out}`);
	panel.handleInput("\x1b");
});

test("信息面板下拉：CSI-u 可打印键与括号粘贴进入过滤词", async () => {
	const models = [
		{ id: "alpha", provider: "p", contextWindow: 200000, reasoning: true },
		{ id: "beta", provider: "p", contextWindow: 200000, reasoning: true },
		{ id: "gamma", provider: "p", contextWindow: 200000, reasoning: true },
	];
	const h = await openInfoPanel({ models });
	const { panel } = h;
	const render = () => panel.render(h.width()).map(strip);

	panel.handleInput("\t");
	panel.handleInput("\r");
	panel.handleInput("\x1b[97u"); // CSI-u 'a'
	let out = render().join("\n");
	assert.ok(out.includes("过滤：a"), out);
	assert.ok(!out.includes("[97u"), `CSI-u 不应落成过滤词 [97u：\n${out}`);

	panel.handleInput("\x1b[200~lph\x1b[201~"); // 括号粘贴 → 过滤词 alph
	out = render().join("\n");
	assert.ok(out.includes("过滤：alph"), out);
	assert.ok(out.includes("→ alpha"), out);
	assert.ok(!out.includes("beta"), out);
	panel.handleInput("\x1b");
});

test("信息面板：异步 git 查询期间 session_shutdown 后不用旧 ctx 打开", async () => {
	const handlers = new Map();
	let shortcut;
	const pi = {
		on(event, handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
		registerShortcut(key, options) {
			if (key === "alt+i") shortcut = options;
		},
		getThinkingLevel: () => "medium",
		async setModel() {
			return true;
		},
		setThinkingLevel() {},
		setSessionName() {},
	};
	setupSessionInfoPanel(pi);
	assert.ok(shortcut, "没有注册 alt+i");

	let customCalls = 0;
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		model: { id: "m", provider: "p" },
		scopedModels: [],
		modelRegistry: { getAvailable: () => [] },
		sessionManager: {
			getCwd: () => "/tmp",
			getSessionName: () => "测试",
			getBranch: () => [],
			getHeader: () => null,
		},
		ui: {
			custom() {
				customCalls += 1;
				return Promise.resolve();
			},
		},
	};

	const opening = shortcut.handler(ctx);
	for (const handler of handlers.get("session_shutdown") ?? []) {
		handler({ type: "session_shutdown", reason: "reload" }, ctx);
	}
	await opening;
	assert.equal(customCalls, 0, "shutdown 后旧 ctx 不能再打开浮层");
});
