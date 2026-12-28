/**
 * D 宿主挂载 / 状态栏热点 / 信息条曲别针的真实回归测试。
 *
 * 覆盖：响应式 size 实时读取与兜底、异步切模型锁（关闭弹窗后仍生效、
 * 成功/失败/异常释放、新会话不继承旧锁）、长会话名截断后不误触 Skill 计数、
 * 编辑草稿命中窗口与渲染同源、第一行截断热区不命中省略号/外部、曲别针热区
 * 与渲染宽度同源且窄屏不超宽。
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
	togglePicker,
} from "../extensions/ui-style.modules/picker-coordinator.ts";
import { setupStatusline } from "../extensions/ui-style.modules/statusline.ts";
import { setupInfoBar } from "../extensions/ui-style.modules/infobar.ts";
import { CHROME_LEFT_PAD } from "../extensions/ui-style.modules/theme.ts";

const strip = (text: string): string =>
	text.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/gu, "").replace(/\x1b\[[0-9;]*m/gu, "");

const color = (text: string): string => `\x1b[38;2;100;100;100m${text}\x1b[39m`;
const theme = {
	fg: (_token: string, text: string) => color(text),
	bg: (_token: string, text: string) => text,
	bold: (text: string) => text,
	italic: (text: string) => text,
	underline: (text: string) => text,
	inverse: (text: string) => text,
	strikethrough: (text: string) => text,
	getThinkingBorderColor: () => (text: string) => text,
	borderColor: (text: string) => text,
	selectList: { selectedText: (text: string) => text },
};

interface HostComponent {
	render(width: number): string[];
	invalidate(): void;
	handleMouse(event: unknown): unknown;
	handleInput(data: string): void;
	dispose(): void;
}

interface PickerRecord {
	kind: "model" | "thinking" | "file";
	opts: {
		theme: unknown;
		cols: number;
		rows: number;
		size: () => { cols: number; rows: number };
		lifecycle: {
			onClose(): void;
			onDispose(): void;
			requestRender(): void;
			runModelChange(choose: () => Promise<boolean>): Promise<boolean>;
		};
	};
	closes: number;
	disposes: number;
	renderCalls: number;
	invalidateCalls: number;
	mouseCalls: number;
	inputCalls: number;
	view: {
		render(width: number): string[];
		invalidate(): void;
		handleMouse(event: unknown): unknown;
		handleInput(data: string): void;
		dispose(): void;
		close(): void;
	};
}

function makeCoordinatorHarness(sessionId: string, terminal = { columns: 100, rows: 30 }) {
	const notifications: string[] = [];
	const tui = { terminal, requestRender() {} };
	let hostComponent: HostComponent | undefined;
	const ctx = {
		mode: "tui",
		isIdle: () => true,
		sessionManager: { getSessionId: () => sessionId },
		ui: {
			notify(message: string) {
				notifications.push(message);
			},
			custom(factory: Function) {
				return new Promise<void>((resolve) => {
					let finished = false;
					let component: HostComponent | undefined;
					const done = () => {
						finished = true;
						// 真实宿主在 done() 中同步 dispose 组件。
						component?.dispose();
						resolve();
					};
					component = factory(tui, theme, {}, done) as HostComponent | undefined;
					if (component) hostComponent = component;
					if (finished) component?.dispose();
				});
			},
		},
	} as never;
	return { ctx, notifications, tui, get hostComponent() { return hostComponent; } };
}

function startPicker(ctx: never, kind: "model" | "thinking" | "file") {
	let record: PickerRecord | undefined;
	const promise = togglePicker(ctx, kind, (opts) => {
		const current: PickerRecord = {
			kind,
			opts,
			closes: 0,
			disposes: 0,
			renderCalls: 0,
			invalidateCalls: 0,
			mouseCalls: 0,
			inputCalls: 0,
			view: {
				render: (_width: number) => {
					current.renderCalls += 1;
					return ["view"];
				},
				invalidate() {
					current.invalidateCalls += 1;
				},
				handleMouse(event: unknown) {
					current.mouseCalls += 1;
					return { handled: event };
				},
				handleInput(_data: string) {
					current.inputCalls += 1;
				},
				dispose() {
					current.disposes += 1;
					opts.lifecycle.onDispose();
				},
				close() {
					current.closes += 1;
					opts.lifecycle.onDispose();
					opts.lifecycle.onClose();
				},
			},
		};
		record = current;
		return { view: current.view, layout: {} };
	});
	return { promise, get record() { return record; } };
}

test("picker-coordinator：宿主只保留可置空空壳，done/重置同步 dispose 且幂等释放业务视图", async () => {
	const h = makeCoordinatorHarness("shell-session");
	const picker = startPicker(h.ctx, "file");
	const record = picker.record!;
	const shell = h.hostComponent!;
	assert.ok(shell, "宿主应收到挂载组件");
	assert.notEqual(shell, record.view, "宿主拿到的应是空壳而非业务视图");
	assert.equal(shell.constructor.name, "PickerViewShell");
	assert.deepEqual(Object.keys(shell), ["view"], "空壳只持有一个可置空的 view 字段");

	assert.deepEqual(shell.render(80), ["view"]);
	shell.invalidate();
	assert.deepEqual(shell.handleMouse({ type: "click" }), { handled: { type: "click" } });
	shell.handleInput("x");
	assert.equal(record.renderCalls, 1);
	assert.equal(record.invalidateCalls, 1);
	assert.equal(record.mouseCalls, 1);
	assert.equal(record.inputCalls, 1);

	record.view.close();
	// done() 同步调用宿主组件 dispose，空壳立即丢弃业务视图引用。
	assert.equal((shell as unknown as { view?: unknown }).view, undefined);
	assert.equal(record.disposes, 1, "宿主 dispose 应调用原 view.dispose");
	assert.equal(record.closes, 1);
	await picker.promise;

	assert.deepEqual(shell.render(100), []);
	shell.invalidate();
	assert.equal(shell.handleMouse({ type: "click" }), undefined);
	shell.handleInput("y");
	assert.equal(record.renderCalls, 1, "dispose 后不再转发 render");
	assert.equal(record.invalidateCalls, 1, "dispose 后不再转发 invalidate");
	assert.equal(record.mouseCalls, 1, "dispose 后不再转发 handleMouse");
	assert.equal(record.inputCalls, 1, "dispose 后不再转发 handleInput");
	shell.dispose();
	assert.equal(record.disposes, 1, "重复 dispose 必须幂等");

	// 宿主重置只调用组件 dispose，不结算 custom。
	const resetPicker = startPicker(h.ctx, "file");
	const resetRecord = resetPicker.record!;
	const resetShell = h.hostComponent!;
	resetShell.dispose();
	assert.equal((resetShell as unknown as { view?: unknown }).view, undefined);
	assert.equal(resetRecord.disposes, 1);
	resetShell.dispose();
	assert.equal(resetRecord.disposes, 1);
	resetRecord.view.close();
	await resetPicker.promise;

	const afterReset = startPicker(h.ctx, "file");
	assert.ok(afterReset.record, "重置释放后应能重新挂载");
	afterReset.record.view.close();
	await afterReset.promise;
});

test("picker-coordinator：size 实时读终端尺寸，缺失/非法值兜底 80x24", async () => {
	const h = makeCoordinatorHarness("size-session", { columns: 100, rows: 30 });
	const picker = startPicker(h.ctx, "file");
	assert.ok(picker.record, "create 应被调用");
	assert.equal(picker.record.opts.cols, 100);
	assert.equal(picker.record.opts.rows, 30);
	assert.deepEqual(picker.record.opts.size(), { cols: 100, rows: 30 });

	h.tui.terminal.columns = 42;
	h.tui.terminal.rows = 17;
	assert.deepEqual(picker.record.opts.size(), { cols: 42, rows: 17 });

	h.tui.terminal.columns = Number.NaN as never;
	(h.tui.terminal as { rows?: unknown }).rows = undefined;
	assert.deepEqual(picker.record.opts.size(), { cols: 80, rows: 24 });

	picker.record.view.close();
	await picker.promise;
});

test("picker-coordinator：异步切模型在途时关闭弹窗仍挡住模型/思考入口，文件可用，settle 释放", async () => {
	const h = makeCoordinatorHarness("lock-success");
	const first = startPicker(h.ctx, "model");
	assert.ok(first.record);
	const lifecycle = first.record.opts.lifecycle;

	let resolveGate!: (value: boolean) => void;
	let chooseCalls = 0;
	const gate = new Promise<boolean>((resolve) => { resolveGate = resolve; });
	const change = lifecycle.runModelChange(() => {
		chooseCalls += 1;
		return gate;
	});

	// 弹窗关闭不能释放锁：请求仍在途中。
	first.record.view.close();
	await first.promise;
	assert.equal(first.record.closes, 1);

	const blockedModel = startPicker(h.ctx, "model");
	await blockedModel.promise;
	assert.equal(blockedModel.record, undefined, "模型请求未完成时不能再开模型选择");
	const blockedThinking = startPicker(h.ctx, "thinking");
	await blockedThinking.promise;
	assert.equal(blockedThinking.record, undefined, "模型请求未完成时不能按旧等级开思考列表");
	assert.equal(h.notifications.length, 2);
	assert.ok(h.notifications.every((message) => message.includes("稍后重试")));

	// 同一会话内直接并发第二次切模型也要被拦住，不能再调 choose。
	let secondChooseCalls = 0;
	const second = await lifecycle.runModelChange(() => {
		secondChooseCalls += 1;
		return Promise.resolve(true);
	});
	assert.equal(second, false);
	assert.equal(secondChooseCalls, 0);

	// 文件选择不受模型切换锁影响。
	const file = startPicker(h.ctx, "file");
	assert.ok(file.record, "文件选择不应被模型切换锁挡住");
	file.record.view.close();
	await file.promise;

	resolveGate(true);
	assert.equal(await change, true);
	assert.equal(chooseCalls, 1);

	const after = startPicker(h.ctx, "thinking");
	assert.ok(after.record, "请求完成后应恢复打开思考列表");
	after.record.view.close();
	await after.promise;
});

test("picker-coordinator：切模型失败/抛异常都会释放锁", async () => {
	const h = makeCoordinatorHarness("lock-failure");

	const failedModel = startPicker(h.ctx, "model");
	assert.ok(failedModel.record);
	const failed = await failedModel.record.opts.lifecycle.runModelChange(async () => false);
	assert.equal(failed, false);
	failedModel.record.view.close();
	await failedModel.promise;

	const afterFail = startPicker(h.ctx, "model");
	assert.ok(afterFail.record, "失败后锁应释放");
	const thrown = await afterFail.record.opts.lifecycle.runModelChange(async () => {
		throw new Error("setModel exploded");
	}).then(() => "resolved", () => "rejected");
	assert.equal(thrown, "rejected", "异常应继续传给调用方");
	const afterThrow = startPicker(h.ctx, "thinking");
	assert.ok(afterThrow.record, "异常后锁也应释放");
	afterThrow.record.view.close();
	await afterThrow.promise;
	afterFail.record.view.close();
	await afterFail.promise;
});

test("picker-coordinator：旧会话锁不泄露到新会话，旧请求晚结算也不清掉新会话的锁", async () => {
	const oldSession = makeCoordinatorHarness("lock-old");
	const oldPicker = startPicker(oldSession.ctx, "model");
	assert.ok(oldPicker.record);
	let resolveOld!: (value: boolean) => void;
	const oldChange = oldPicker.record.opts.lifecycle.runModelChange(
		() => new Promise<boolean>((resolve) => { resolveOld = resolve; }),
	);
	// 模拟宿主 UI 重置：只 dispose 宿主组件，不结算 custom。
	oldSession.hostComponent!.dispose();
	assert.equal(oldPicker.record.disposes, 1);

	const newSession = makeCoordinatorHarness("lock-new");
	const newModel = startPicker(newSession.ctx, "model");
	assert.ok(newModel.record, "新会话不能继承旧会话的模型锁");
	let resolveNew!: (value: boolean) => void;
	const newChange = newModel.record.opts.lifecycle.runModelChange(
		() => new Promise<boolean>((resolve) => { resolveNew = resolve; }),
	);

	const blockedNew = startPicker(newSession.ctx, "thinking");
	await blockedNew.promise;
	assert.equal(blockedNew.record, undefined, "新会话自己的切模型请求仍应互斥");

	resolveOld(true);
	assert.equal(await oldChange, true, "旧会话请求正常结算");
	const stillBlocked = startPicker(newSession.ctx, "thinking");
	await stillBlocked.promise;
	assert.equal(stillBlocked.record, undefined, "旧请求结算不能误清新会话的锁");

	resolveNew(false);
	assert.equal(await newChange, false);
	const recovered = startPicker(newSession.ctx, "thinking");
	assert.ok(recovered.record, "新会话请求结算后应恢复");
	recovered.record.view.close();
	await recovered.promise;
	newModel.record.view.close();
	await newModel.promise;
});

test("picker-coordinator：宿主仅 dispose 重置会释放旧锁，同 ctx 重开不被锁死", async () => {
	const h = makeCoordinatorHarness("lock-reset-same");
	const model = startPicker(h.ctx, "model");
	assert.ok(model.record);
	let resolveGate!: (value: boolean) => void;
	const change = model.record.opts.lifecycle.runModelChange(
		() => new Promise<boolean>((resolve) => { resolveGate = resolve; }),
	);
	h.hostComponent!.dispose();

	const thinking = startPicker(h.ctx, "thinking");
	assert.ok(thinking.record, "只 dispose 的重置不应把锁留给重开后的弹窗");
	thinking.record.view.close();
	await thinking.promise;

	resolveGate(true);
	assert.equal(await change, true, "旧请求仍正常结算，只是不再持有锁");
});

function skillPrompt(count: number): string {
	const skills = Array.from({ length: count }, (_, i) =>
		`<skill><name>skill-${i}</name><description>demo</description><location>/x/skill-${i}/SKILL.md</location></skill>`,
	).join("\n");
	return `<available_skills>\n${skills}\n</available_skills>`;
}

interface StatuslineOptions {
	name?: string;
	model?: { id: string; provider: string; contextWindow?: number };
	thinking?: string;
	usage?: { tokens?: number; contextWindow?: number; percent?: number } | undefined;
	systemPrompt?: string;
	branch?: string;
	cwd?: string;
}

function mountStatusline(options: StatuslineOptions = {}) {
	const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
	let storedName = options.name ?? "会话";
	const anchors = { model: [] as Array<{ row: number; col: number }>, thinking: [] as Array<{ row: number; col: number }> };
	const pi = {
		on(event: string, handler: (...args: unknown[]) => unknown) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
		getThinkingLevel: () => options.thinking ?? "medium",
		setSessionName(name: string) {
			storedName = name;
		},
	};
	setupStatusline(
		pi as never,
		undefined,
		(_ctx, anchor) => { anchors.model.push(anchor); },
		(_ctx, anchor) => { anchors.thinking.push(anchor); },
	);
	let footer: {
		render(width: number): string[];
		handleMouse(event: Record<string, unknown>): unknown;
		handleInput(data: string): void;
		refresh(render?: boolean): void;
		capturesViewportInput: boolean;
		dispose(): void;
	} | undefined;
	let focused: unknown = null;
	const tui = {
		requestRender() {},
		terminal: { rows: 40, columns: 100 },
		getFocusedComponent: () => focused,
		setFocus(component: unknown) { focused = component; },
	};
	const footerData = {
		getGitBranch: () => options.branch ?? "",
		getExtensionStatuses: () => new Map<string, string>(),
		getAvailableProviderCount: () => 1,
		onBranchChange: () => () => {},
	};
	const model = options.model ?? { id: "gpt-x", provider: "prov", contextWindow: 100_000 };
	const manager = {
		getCwd: () => options.cwd ?? "/tmp/project",
		getSessionId: () => `statusline-${options.name ?? "case"}`,
		getSessionName: () => storedName,
		getLeafId: () => "leaf-1",
		getBranch: () => [],
		getEntries: () => [],
		getHeader: () => null,
	};
	const ctx = {
		mode: "tui",
		cwd: options.cwd ?? "/tmp/project",
		model,
		sessionManager: manager,
		getContextUsage: () => ("usage" in options ? options.usage : { tokens: 1000, contextWindow: 100_000, percent: 1 }),
		getSystemPrompt: () => options.systemPrompt,
		ui: {
			theme,
			setFooter(factory: Function) {
				footer = factory(tui, theme, footerData) as typeof footer;
			},
		},
	};
	for (const handler of handlers.get("session_start") ?? []) {
		handler({ type: "session_start" }, ctx);
	}
	return {
		get footer() { return footer!; },
		get name() { return storedName; },
		anchors,
		shutdown() {
			for (const handler of handlers.get("session_shutdown") ?? []) {
				handler({ type: "session_shutdown" }, ctx);
			}
		},
	};
}

function mouseEvent(type: string, x: number, y: number, width: number) {
	return {
		type,
		button: "left",
		x,
		y,
		width,
		height: 2,
		screenX: x,
		screenY: 20 + y,
	};
}

test("状态栏：长会话名被截断后点击 Skill 计数/省略号不触发改名，可见名字段仍可编辑", () => {
	const longName = "超长会话名称".repeat(8);
	const h = mountStatusline({ name: longName, systemPrompt: skillPrompt(2) });
	const width = 120;
	const line2 = strip(h.footer.render(width)[1] ?? "");
	assert.ok(line2.includes("Skill(0/2)"), `第二行应显示 Skill 计数：${line2}`);
	assert.ok(!line2.includes(longName), "长会话名应被截断显示");
	const skillIndex = line2.indexOf("Skill(0/2)");
	const nameIndex = line2.indexOf("超长");
	const skillColumn = visibleWidth(line2.slice(0, skillIndex));
	const nameColumn = visibleWidth(line2.slice(0, nameIndex));
	assert.ok(skillColumn > 0 && nameColumn >= 0);

	// 点击 Skill 计数（以及省略号/对齐空白）不应进入改名。
	h.footer.handleMouse(mouseEvent("click", skillColumn + 2, 1, width));
	assert.equal(h.footer.capturesViewportInput, false, "点 Skill 计数不应触发会话名编辑");
	h.footer.handleMouse(mouseEvent("click", skillColumn - 2, 1, width));
	assert.equal(h.footer.capturesViewportInput, false, "点截断省略号/对齐空白不应触发会话名编辑");

	// 可见的名字前缀仍然可点，并能正常编辑。
	h.footer.handleMouse(mouseEvent("click", nameColumn + 2, 1, width));
	assert.equal(h.footer.capturesViewportInput, true, "可见会话名应按原热区进入编辑");
	h.footer.handleInput("\x1b");
	assert.equal(h.footer.capturesViewportInput, false);
	h.shutdown();
});

test("状态栏：编辑草稿点击窗口与渲染使用同一预算，点光标处不改错位置", () => {
	const original = "0123456789".repeat(10);
	const h = mountStatusline({ name: original });
	const width = 81;
	const rawLine = h.footer.render(width)[1] ?? "";
	const nameColumn = strip(rawLine).indexOf(original.slice(0, 5));
	h.footer.handleMouse(mouseEvent("click", nameColumn + 1, 1, width));
	assert.equal(h.footer.capturesViewportInput, true, "点会话名进入编辑");

	const editingRaw = h.footer.render(width)[1] ?? "";
	const inverseIndex = editingRaw.indexOf("\x1b[7m");
	assert.ok(inverseIndex >= 0, "编辑态应渲染反显光标");
	const cursorX = visibleWidth(editingRaw.slice(0, inverseIndex));
	h.footer.handleMouse(mouseEvent("click", cursorX, 1, width));
	h.footer.handleInput("X");
	h.footer.handleInput("\r");
	assert.equal(h.name, `${original}X`, "点当前光标列后输入应插在原名末尾（命中窗口与渲染同宽）");
	h.shutdown();
});

test("状态栏：第一行截断时模型/思考热区不覆盖省略号或截断外区域", () => {
	const modelCase = mountStatusline({
		model: { id: "very-long-model-name-abcdefghijklmnopqrstuvwxyz", provider: "prov", contextWindow: 100_000 },
		usage: undefined,
	});
	const width = 80;
	const modelLine = strip(modelCase.footer.render(width)[0] ?? "");
	assert.ok(modelLine.includes("..."), `长模型名应被截断：${modelLine}`);
	modelCase.footer.handleMouse(mouseEvent("click", CHROME_LEFT_PAD + 5, 0, width));
	assert.equal(modelCase.anchors.model.length, 1, "可见模型名前缀应触发模型选择");
	modelCase.footer.handleMouse(mouseEvent("click", CHROME_LEFT_PAD + 36, 0, width));
	assert.equal(modelCase.anchors.model.length, 1, "模型名截断省略号不应触发模型选择");
	modelCase.shutdown();

	const thinkCase = mountStatusline({
		model: { id: "m", provider: "p", contextWindow: 100_000 },
		thinking: "super-long-thinking-level-name",
		usage: undefined,
	});
	const thinkWidth = 60;
	const thinkLine = strip(thinkCase.footer.render(thinkWidth)[0] ?? "");
	assert.ok(thinkLine.includes("..."), `长思考文案应被截断：${thinkLine}`);
	thinkCase.footer.handleMouse(mouseEvent("click", CHROME_LEFT_PAD + 10, 0, thinkWidth));
	assert.equal(thinkCase.anchors.thinking.length, 1, "可见思考文案前缀应触发思考列表");
	thinkCase.footer.handleMouse(mouseEvent("click", CHROME_LEFT_PAD + 27, 0, thinkWidth));
	assert.equal(thinkCase.anchors.thinking.length, 1, "思考文案截断省略号不应触发思考列表");
	thinkCase.footer.handleMouse(mouseEvent("click", CHROME_LEFT_PAD + 2, 0, thinkWidth));
	assert.equal(thinkCase.anchors.model.length, 1, "同窄屏下模型名热区仍正常");
	thinkCase.shutdown();
});

function mountInfoBar() {
	const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
	let clicks = 0;
	const pi = {
		on(event: string, handler: (...args: unknown[]) => unknown) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
	};
	setupInfoBar(pi as never, undefined, () => { clicks += 1; });
	let widget: { render(width: number): string[]; handleMouse?(event: Record<string, unknown>): unknown } | undefined;
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		sessionManager: { getSessionId: () => "infobar-case", getLeafId: () => "leaf-1" },
		getContextUsage: () => undefined,
		ui: {
			theme,
			setWidget(key: string, factory: unknown) {
				if (key === "input-info-bar" && typeof factory === "function") {
					widget = (factory as (tui: unknown, theme: unknown) => typeof widget)({ requestRender() {} }, theme);
				}
			},
			setWorkingIndicator() {},
			setWorkingMessage() {},
		},
	};
	for (const handler of handlers.get("session_start") ?? []) {
		handler({ type: "session_start" }, ctx);
	}
	return {
		get widget() { return widget!; },
		get clicks() { return clicks; },
		shutdown() {
			for (const handler of handlers.get("session_shutdown") ?? []) {
				handler({ type: "session_shutdown" }, ctx);
			}
		},
	};
}

test("信息条：曲别针热区等于实际渲染宽度，窄屏显示不超宽且放不下时安全隐藏", () => {
	const h = mountInfoBar();
	const width = 90;
	const line = h.widget.render(width)[0] ?? "";
	assert.ok(strip(line).includes("\uf0c6"), "宽屏应显示曲别针入口");
	const paperWidth = visibleWidth("\uf0c6  ");
	assert.ok(paperWidth > 0);
	const lastPaperColumn = CHROME_LEFT_PAD + paperWidth - 1;
	h.widget.handleMouse?.({ type: "press", button: "left", x: lastPaperColumn, y: 0, width, height: 1 });
	h.widget.handleMouse?.({ type: "click", button: "left", x: lastPaperColumn, y: 0, width, height: 1 });
	assert.equal(h.clicks, 1, "曲别针前缀最后一列应命中");
	h.widget.handleMouse?.({ type: "press", button: "left", x: CHROME_LEFT_PAD + paperWidth, y: 0, width, height: 1 });
	h.widget.handleMouse?.({ type: "click", button: "left", x: CHROME_LEFT_PAD + paperWidth, y: 0, width, height: 1 });
	assert.equal(h.clicks, 1, "曲别针右侧正文不应误触文件弹窗");

	const fits = CHROME_LEFT_PAD + paperWidth;
	assert.ok(strip(h.widget.render(fits)[0] ?? "").includes("\uf0c6"), "窄屏只要放得下曲别针就仍显示");
	assert.ok(!strip(h.widget.render(fits - 1)[0] ?? "").includes("\uf0c6"), "放不下时安全隐藏曲别针");

	for (const narrowWidth of [1, 2, 3, 4, 5, 6, 10, 12, 24]) {
		const lines = h.widget.render(narrowWidth);
		assert.equal(lines.length, 1);
		assert.ok(
			visibleWidth(lines[0] ?? "") <= narrowWidth,
			`width=${narrowWidth} 信息条超宽：${visibleWidth(lines[0] ?? "")}`,
		);
	}
	h.shutdown();
});
