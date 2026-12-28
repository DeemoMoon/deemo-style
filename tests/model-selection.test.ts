/**
 * 模型选择业务回归：统一清单来源/合并、会话内模型变更锁，以及状态栏与
 * alt+i 两个真实入口双向的异步并发与忙/非空闲检查。
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
	isModelChangePending,
	modelKey,
	modelsFromContext,
	mergePickerModels,
	runModelChange,
} from "../extensions/ui-style.modules/model-selection.ts";
import { setupSessionInfoPanel } from "../extensions/ui-style.modules/info-panel.ts";
import { openModelPicker } from "../extensions/ui-style.modules/model-picker.ts";
import { openThinkingPicker } from "../extensions/ui-style.modules/thinking-picker.ts";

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

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
	const started = Date.now();
	while (!predicate()) {
		if (Date.now() - started > timeoutMs) throw new Error("等待超时");
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

function defaultModels() {
	return [
		{ id: "model-a", provider: "p1", contextWindow: 200000, reasoning: true },
		{ id: "model-b", provider: "p2", contextWindow: 400000, reasoning: true },
	];
}

function makeSessionManager(sessionId: string) {
	return {
		getCwd: () => "/tmp",
		getSessionId: () => sessionId,
		getSessionName: () => "测试会话",
		getLeafId: () => "leaf",
		getBranch: () => [],
		getEntries: () => [],
		getHeader: () => null,
	};
}

function makePi() {
	const shortcuts = new Map<string, { handler: (ctx: never) => Promise<void> }>();
	const state = {
		gate: null as Promise<void> | null,
		modelCalls: [] as string[],
		levelCalls: [] as string[],
	};
	const pi = {
		on() {},
		registerShortcut(key: string, opts: { handler: (ctx: never) => Promise<void> }) {
			shortcuts.set(key, opts);
		},
		getThinkingLevel: () => "medium",
		setThinkingLevel(level: string) {
			state.levelCalls.push(level);
		},
		async setModel(model: { id: string }) {
			state.modelCalls.push(model.id);
			if (state.gate) await state.gate;
			return true;
		},
		setSessionName() {},
	};
	setupSessionInfoPanel(pi as never);
	return { pi: pi as never, state, shortcut: shortcuts.get("alt+i")! };
}

interface Host {
	ctx: never;
	notifications: string[];
	components: Array<{ render(width: number): string[]; preferredWidth?(): number; handleInput(data: string): void; dispose?(): void }>;
	setIdle(value: boolean): void;
}

function makeHost(pi: never, sessionManager: unknown, options: { idle?: boolean; models?: ReturnType<typeof defaultModels> } = {}): Host {
	void pi;
	const models = options.models ?? defaultModels();
	const notifications: string[] = [];
	const components: Host["components"] = [];
	let idle = options.idle ?? true;
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		model: models[0],
		scopedModels: [],
		modelRegistry: { getAvailable: () => models },
		sessionManager,
		isIdle: () => idle,
		getContextUsage: () => undefined,
		ui: {
			theme,
			notify(message: string) {
				notifications.push(message);
			},
			custom(factory: Function) {
				return new Promise<void>((resolve) => {
					const tui = { requestRender() {}, terminal: { rows: 34, columns: 100 } };
					const done = () => resolve();
					const component = factory(tui, theme, undefined, done) as Host["components"][number];
					components.push(component);
				});
			},
		},
	};
	return {
		ctx: ctx as never,
		notifications,
		components,
		setIdle(value: boolean) {
			idle = value;
		},
	};
}

function renderPanel(panel: { render(width: number): string[]; preferredWidth?(): number }): string {
	const width = panel.preferredWidth ? panel.preferredWidth() : 80;
	return panel.render(width).map(strip).join("\n");
}

async function openInfoPanel(shortcut: { handler(ctx: never): Promise<void> }, host: Host) {
	const before = host.components.length;
	const opening = shortcut.handler(host.ctx);
	await waitFor(() => host.components.length > before);
	const panel = host.components[host.components.length - 1]!;
	return { panel, opening };
}

async function openModel(pi: never, host: Host) {
	const before = host.components.length;
	const opening = openModelPicker(pi, host.ctx, { row: 30, col: 4 });
	await waitFor(() => host.components.length > before);
	const shell = host.components[host.components.length - 1]!;
	return { shell, opening };
}

function makeLockCtx(sessionId: string, idle = true) {
	const notifications: string[] = [];
	const ctx = {
		mode: "tui",
		isIdle: () => idle,
		sessionManager: { getSessionId: () => sessionId },
		ui: { notify: (message: string) => notifications.push(message) },
	} as never;
	return { ctx, notifications };
}

test("模型选择业务：ModelLike/modelKey/mergePickerModels 统一清单来源，scoped 优先去重并过滤非法项", () => {
	const merged = mergePickerModels(
		[{ model: { id: "a", provider: "p1" } }, { model: { id: "b", provider: "p2" } }, { model: null }],
		[{ id: "a", provider: "p1" }, { id: "c", provider: "p3" }, { bad: true }, null],
	);
	assert.deepEqual(merged.map(modelKey), ["p1/a", "p2/b", "p3/c"], "scoped 在前并按 provider/id 去重");
	assert.equal(modelKey(undefined), "");

	const fromCtx = modelsFromContext({
		scopedModels: [{ model: { id: "s", provider: "scoped" } }],
		modelRegistry: { getAvailable: () => [{ id: "s", provider: "scoped" }, { id: "a", provider: "available" }] },
	});
	assert.deepEqual(fromCtx.map(modelKey), ["scoped/s", "available/a"], "两个入口共用同一来源合并");

	const fallback = modelsFromContext({
		scopedModels: [{ model: { id: "s", provider: "scoped" } }],
		modelRegistry: {
			getAvailable() {
				throw new Error("registry unavailable");
			},
		},
	});
	assert.deepEqual(fallback.map(modelKey), ["scoped/s"], "注册表异常时保留 scoped 清单");
});

test("模型变更锁：并发拒绝、失败/异常释放、旧会话迟到不误清新锁、reset 释放", async () => {
	const { ctx } = makeLockCtx("lock-unit-a");
	let releaseFirst!: (value: boolean) => void;
	const first = runModelChange(ctx, () => new Promise<boolean>((resolve) => { releaseFirst = resolve; }));
	assert.equal(isModelChangePending(ctx), true);
	let concurrentCalls = 0;
	const second = await runModelChange(ctx, async () => {
		concurrentCalls += 1;
		return true;
	});
	assert.equal(second, false, "同一会话并发请求应被拒绝");
	assert.equal(concurrentCalls, 0, "被拒绝时不能执行 choose");
	releaseFirst(true);
	assert.equal(await first, true);
	assert.equal(isModelChangePending(ctx), false);

	assert.equal(await runModelChange(ctx, async () => false), false, "失败结果原样返回");
	assert.equal(isModelChangePending(ctx), false, "失败后释放锁");
	const thrown = await runModelChange(ctx, async () => {
		throw new Error("setModel exploded");
	}).then(() => "resolved", () => "rejected");
	assert.equal(thrown, "rejected", "异常应继续抛给调用方");
	assert.equal(isModelChangePending(ctx), false, "异常后释放锁");

	// 同一会话在途锁不阻碍其他会话；旧会话迟到结算不能清掉新会话的锁。
	const old = makeLockCtx("lock-unit-old");
	const fresh = makeLockCtx("lock-unit-new");
	let releaseOld!: (value: boolean) => void;
	const oldChange = runModelChange(old.ctx, () => new Promise<boolean>((resolve) => { releaseOld = resolve; }));
	let releaseFresh!: (value: boolean) => void;
	const freshChange = runModelChange(fresh.ctx, () => new Promise<boolean>((resolve) => { releaseFresh = resolve; }));
	assert.equal(isModelChangePending(fresh.ctx), true);
	releaseOld(true);
	assert.equal(await oldChange, true);
	assert.equal(isModelChangePending(fresh.ctx), true, "旧会话迟到结算不能误清新会话锁");
	releaseFresh(false);
	assert.equal(await freshChange, false);
	assert.equal(isModelChangePending(fresh.ctx), false);

	// wasReset 释放旧锁；旧请求迟到结算也不能清掉重开后的新锁。
	const reset = makeLockCtx("lock-unit-reset");
	let resetFlag = false;
	let releaseReset!: (value: boolean) => void;
	const resetChange = runModelChange(
		reset.ctx,
		() => new Promise<boolean>((resolve) => { releaseReset = resolve; }),
		{ wasReset: () => resetFlag },
	);
	assert.equal(isModelChangePending(reset.ctx), true);
	resetFlag = true;
	assert.equal(isModelChangePending(reset.ctx), false, "重置后旧锁应失效");
	let releaseNew!: (value: boolean) => void;
	const newChange = runModelChange(reset.ctx, () => new Promise<boolean>((resolve) => { releaseNew = resolve; }));
	assert.equal(isModelChangePending(reset.ctx), true);
	releaseReset(true);
	assert.equal(await resetChange, true);
	assert.equal(isModelChangePending(reset.ctx), true, "重置前的迟到请求不能清新锁");
	releaseNew(true);
	assert.equal(await newChange, true);
	assert.equal(isModelChangePending(reset.ctx), false);
});

test("真实异步锁：状态栏模型在途挡住 Alt+i 下拉/快切/思考，结算后恢复", async () => {
	const sessionManager = makeSessionManager("lock-statusline-alti");
	const { pi, state, shortcut } = makePi();
	let releaseGate!: () => void;
	state.gate = new Promise<void>((resolve) => { releaseGate = resolve; });
	const statusHost = makeHost(pi, sessionManager);
	const infoHost = makeHost(pi, sessionManager);

	const { shell, opening: pickerOpening } = await openModel(pi, statusHost);
	shell.handleInput("\x1b[B"); // 高亮 model-b
	shell.handleInput("\r"); // 提交切换
	await waitFor(() => state.modelCalls.length === 1);
	assert.equal(isModelChangePending(statusHost.ctx), true);

	const { panel, opening: panelOpening } = await openInfoPanel(shortcut, infoHost);
	panel.handleInput("\t"); // 焦点 → 模型
	panel.handleInput("\x1b[C"); // 快切被在途锁挡住
	await tick();
	let out = renderPanel(panel);
	assert.ok(out.includes("模型切换中"), `Alt+i 快切应提示模型切换中：\n${out}`);
	assert.equal(state.modelCalls.length, 1, "在途期间不能再调 setModel");

	panel.handleInput("\r"); // 打开下拉也应被挡住
	out = renderPanel(panel);
	assert.ok(out.includes("模型切换中"), out);
	assert.ok(!out.includes("→ model-a"), "在途期间不应打开模型下拉");

	panel.handleInput("\t"); // 焦点 → 思考
	panel.handleInput("\x1b[C"); // 思考快切同样被挡住
	await tick();
	out = renderPanel(panel);
	assert.ok(out.includes("模型切换中"), out);
	assert.equal(state.levelCalls.length, 0, "在途期间不能切思考档位");

	panel.handleInput("\x1b"); // 正常关闭不受影响
	await panelOpening;

	releaseGate();
	await pickerOpening; // 成功切换后模型弹窗关闭
	await waitFor(() => !isModelChangePending(statusHost.ctx));
	state.gate = null;

	const { panel: panel2, opening: panel2Opening } = await openInfoPanel(shortcut, infoHost);
	panel2.handleInput("\t");
	panel2.handleInput("\x1b[C");
	await waitFor(() => state.modelCalls.length === 2);
	await tick();
	out = renderPanel(panel2);
	assert.ok(out.includes("已切换到"), `结算后 Alt+i 快切应恢复：\n${out}`);
	panel2.handleInput("\x1b");
	await panel2Opening;
});

test("真实异步锁：Alt+i 模型在途挡住状态栏模型/思考入口，busy 仍可正常关闭，结算后恢复", async () => {
	const sessionManager = makeSessionManager("lock-alti-statusline");
	const { pi, state, shortcut } = makePi();
	let releaseGate!: () => void;
	state.gate = new Promise<void>((resolve) => { releaseGate = resolve; });
	const infoHost = makeHost(pi, sessionManager);
	const statusHost = makeHost(pi, sessionManager);

	const { panel, opening: panelOpening } = await openInfoPanel(shortcut, infoHost);
	panel.handleInput("\t"); // 焦点 → 模型
	panel.handleInput("\x1b[C"); // 发起 Alt+i 模型切换（异步未完成）
	await waitFor(() => state.modelCalls.length === 1);
	assert.equal(isModelChangePending(infoHost.ctx), true);

	await openModelPicker(pi, statusHost.ctx, { row: 30, col: 4 });
	assert.equal(statusHost.components.length, 0, "模型变更在途时不能打开状态栏模型选择");
	assert.equal(statusHost.notifications.length, 1);
	assert.ok(statusHost.notifications[0]!.includes("稍后重试"), statusHost.notifications[0]);
	await openThinkingPicker(pi, statusHost.ctx, { row: 30, col: 40 });
	assert.equal(statusHost.components.length, 0, "模型变更在途时不能打开状态栏思考选择");
	assert.equal(statusHost.notifications.length, 2);

	// Alt+i 自己 busy 期间 Esc 仍能关闭面板，不能被锁困住。
	panel.handleInput("\x1b");
	await panelOpening;

	releaseGate();
	await waitFor(() => !isModelChangePending(infoHost.ctx));
	state.gate = null;

	const openingThinking = openThinkingPicker(pi, statusHost.ctx, { row: 30, col: 40 });
	await waitFor(() => statusHost.components.length > 0);
	statusHost.components[statusHost.components.length - 1]!.handleInput("\x1b");
	await openingThinking;
});

test("真实入口/提交统一检查 isIdle：非空闲不打开/不提交并提示", async () => {
	initTheme("dark");
	const sessionManager = makeSessionManager("idle-entry-commit");
	const { pi, state, shortcut } = makePi();
	const idleHost = makeHost(pi, sessionManager, { idle: false });
	await openModelPicker(pi, idleHost.ctx, { row: 30, col: 4 });
	assert.equal(idleHost.components.length, 0, "生成中不能打开状态栏模型选择");
	assert.ok(idleHost.notifications.at(-1)?.includes("正在生成"), idleHost.notifications.join("|"));
	await openThinkingPicker(pi, idleHost.ctx, { row: 30, col: 4 });
	assert.equal(idleHost.components.length, 0, "生成中不能打开状态栏思考选择");
	assert.equal(idleHost.notifications.length, 2);
	assert.equal(state.modelCalls.length, 0);
	assert.equal(state.levelCalls.length, 0);

	// Alt+i：打开下拉时还空闲，提交前开始生成 → 提交同样被挡住。
	const infoHost = makeHost(pi, sessionManager, { idle: true });
	const { panel, opening } = await openInfoPanel(shortcut, infoHost);
	panel.handleInput("\t"); // 模型
	panel.handleInput("\r"); // 打开下拉
	assert.ok(renderPanel(panel).includes("→ model-a"));
	infoHost.setIdle(false);
	panel.handleInput("\x1b[B"); // 选中 model-b
	panel.handleInput("\r"); // 提交
	await tick();
	assert.equal(state.modelCalls.length, 0, "Alt+i 提交时非空闲不应切换模型");
	assert.ok(renderPanel(panel).includes("正在生成"));
	panel.handleInput("\x1b");
	await opening;

	// 状态栏模型弹窗：打开时还空闲，提交前开始生成 → 提交被挡住并提示。
	const statusHost = makeHost(pi, sessionManager, { idle: true });
	const { shell, opening: pickerOpening } = await openModel(pi, statusHost);
	statusHost.setIdle(false);
	shell.handleInput("\x1b[B");
	shell.handleInput("\r");
	await tick();
	assert.equal(state.modelCalls.length, 0, "状态栏提交时非空闲不应切换模型");
	assert.ok(statusHost.notifications.at(-1)?.includes("正在生成"), statusHost.notifications.join("|"));
	assert.ok(renderPanel(shell).includes("正在生成"), "弹窗底行应显示生成中提示");
	shell.handleInput("\x1b");
	await pickerOpening;
});

test("Alt+i 宿主重置只 dispose 也释放模型锁，不把旧请求留给重开", async () => {
	const sessionManager = makeSessionManager("reset-alti");
	const { pi, state, shortcut } = makePi();
	let releaseGate!: () => void;
	state.gate = new Promise<void>((resolve) => { releaseGate = resolve; });
	const infoHost = makeHost(pi, sessionManager);
	const statusHost = makeHost(pi, sessionManager);

	const { panel } = await openInfoPanel(shortcut, infoHost);
	panel.handleInput("\t");
	panel.handleInput("\x1b[C");
	await waitFor(() => state.modelCalls.length === 1);
	assert.equal(isModelChangePending(infoHost.ctx), true);

	panel.dispose?.(); // 模拟宿主重置：只 dispose，不走 close/done
	assert.equal(isModelChangePending(infoHost.ctx), false, "重置后旧锁应立即失效");

	const openingThinking = openThinkingPicker(pi, statusHost.ctx, { row: 30, col: 4 });
	await waitFor(() => statusHost.components.length === 1);
	statusHost.components[0]!.handleInput("\x1b");
	await openingThinking;

	releaseGate();
	await tick();
});
