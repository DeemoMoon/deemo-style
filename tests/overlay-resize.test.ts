/**
 * 真实组件的行为测试：通用浮层与结果弹窗的实时缩放、滚动与命中同源。
 *
 * 宿主模拟 pi 1.12.0 的真实调用顺序：`overlayOptions` 回调只调用一次，
 * 返回的选项对象靠 getter 每帧重读；`ui.custom` 在关闭 / dispose 前不结算，
 * `onHandle` 提供可查询的实时外框。
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
	OverlayPanelView,
	openOverlay,
} from "../extensions/ui-style.modules/overlay.ts";
import {
	isResultOverlayActive,
	setOverlayUiForTest,
	showResultOverlay,
} from "../extensions/ui-style.modules/result-overlay.ts";

const strip = (text: string): string =>
	text.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/gu, "").replace(/\x1b\[[0-9;]*m/gu, "");

const theme = {
	appearance: "dark",
	fg: (_token: string, text: string): string => text,
	bg: (_token: string, text: string): string => text,
	bold: (text: string): string => text,
	italic: (text: string): string => text,
	underline: (text: string): string => text,
	inverse: (text: string): string => text,
	strikethrough: (text: string): string => text,
	getThinkingBorderColor: () => (text: string): string => text,
	borderColor: (text: string): string => text,
	selectList: { selectedText: (text: string): string => text },
};

interface Terminal {
	columns: number;
	rows: number;
}

function mountOpenOverlay(terminal: Terminal, screen: string[]) {
	const tui = {
		terminal,
		requestRender() {},
		getScreenLines: () => {
			screenCalls += 1;
			return screen;
		},
	};
	let screenCalls = 0;
	let customOptions: Record<string, unknown> | undefined;
	let view: OverlayPanelView | undefined;
	let settle: (() => void) | undefined;
	const pending = new Promise<void>((resolve) => { settle = resolve; });
	const ctx = {
		mode: "tui",
		ui: {
			theme,
			custom: (factory: Function, options: Record<string, unknown>) => {
				customOptions = options;
				view = factory(tui, theme, {}, () => settle?.());
				return pending;
			},
		},
	};
	const promise = openOverlay(ctx as never, {
		title: "兼容性自检",
		lines: Array.from({ length: 40 }, (_, i) => `诊断行 ${i + 1}`),
		innerWidth: 50,
	});
	assert.ok(view && customOptions, "应同步挂载组件并拿到 overlayOptions");
	const options = customOptions as {
		overlayOptions: () => {
			readonly width: number;
			readonly maxHeight: number;
			readonly row: string;
			readonly offsetY: number;
			readonly margin: { top: number; bottom: number; left: number; right: number };
		};
	};
	const layout = options.overlayOptions(); // pi 只在挂载时调用一次回调，之后重读 getter
	return {
		tui,
		view: view as OverlayPanelView,
		layout,
		screenCalls: () => screenCalls,
		dispose: async () => {
			(view as OverlayPanelView).handleInput("\x1b");
			await promise;
		},
	};
}

interface Bounds {
	row: number;
	col: number;
	width: number;
	height: number;
}

function mountResultHost(
	terminal: Terminal,
	payload: { title: string; body: string },
	opts: { useHandle?: boolean } = {},
) {
	let listener: ((data: string) => unknown) | undefined;
	let unsubscribed = 0;
	let component: {
		render(width: number): string[];
		handleInput(data: string): void;
		dispose(): void;
		getBounds(): Bounds;
	} | undefined;
	let customOptions: {
		overlayOptions: () => {
			readonly width: number;
			readonly maxHeight: number;
			readonly anchor: string;
			readonly margin: number;
		};
		onHandle?: (handle: { getBounds: () => Bounds }) => void;
	} | undefined;
	let settle: (() => void) | undefined;
	const pending = new Promise<void>((resolve) => { settle = resolve; });
	const tui = { terminal, requestRender() {} };
	const handleBounds: Bounds = { row: 2, col: 2, width: 20, height: 5 };
	const ui = {
		theme,
		custom: (factory: Function, options: NonNullable<typeof customOptions>) => {
			customOptions = options;
			component = factory(tui, theme, {}, () => settle?.());
			if (opts.useHandle) options.onHandle?.({ getBounds: () => handleBounds });
			return pending;
		},
		onTerminalInput: (handler: (data: string) => unknown) => {
			listener = handler;
			return () => {
				unsubscribed += 1;
				listener = undefined;
			};
		},
	};
	setOverlayUiForTest(ui as never);
	const promise = showResultOverlay(payload);
	assert.ok(component && customOptions, "应同步创建组件");
	const options = customOptions as NonNullable<typeof customOptions>;
	const layout = options.overlayOptions();
	return {
		component: component!,
		layout,
		promise,
		handleBounds,
		listener: () => listener,
		unsubscribed: () => unsubscribed,
		settle: () => settle?.(),
		cleanup: async () => {
			component?.dispose();
			settle?.();
			await promise.catch(() => {});
			setOverlayUiForTest(undefined);
		},
	};
}

test("通用浮层：真实缩放重算宽高与区域，丢底栏后恢复，极小窗口不越界", async () => {
	const terminal: Terminal = { columns: 120, rows: 40 };
	const screen = Array.from({ length: 40 }, () => "");
	screen[31] = "╭────────╮";
	const host = mountOpenOverlay(terminal, screen);
	try {
		// 原定位策略：区域 [1, 31) 内居中再上移 2 行；宽度 54。
		assert.equal(host.layout.width, 54);
		assert.equal(host.layout.row, "50%");
		assert.equal(host.layout.offsetY, -2);
		assert.deepEqual(host.layout.margin, { top: 1, bottom: 9, left: 1, right: 1 });
		assert.equal(host.screenCalls(), 1, "挂载时只读一次屏幕找输入框，不重复 getScreenLines");

		// 120x40 → 50x11：宽度夹到 46、区域按底部留白平移，底栏仍在且不越界。
		terminal.columns = 50;
		terminal.rows = 11;
		assert.equal(host.layout.width, 46);
		assert.equal(host.layout.maxHeight, 3);
		assert.deepEqual(host.layout.margin, { top: 1, bottom: 7, left: 1, right: 1 });
		const narrow = host.view.render(host.layout.width);
		assert.ok(narrow.length <= 3, `收窄后盒高不超过区域：${narrow.length}`);
		assert.ok(narrow.every((line) => visibleWidth(line) <= terminal.columns));
		const narrowBottom = strip(narrow.at(-1) ?? "");
		assert.match(narrowBottom, /^╰.*╯$/u, "底边框不能丢");
		assert.match(narrowBottom, /Esc|滚动/u, "底栏提示不能整行丢");
		assert.equal(host.screenCalls(), 1, "缩放重读 getter 不应再次调用 getScreenLines");

		// 极小窗口：宽高都不得超出终端。
		terminal.columns = 6;
		terminal.rows = 2;
		assert.ok(host.layout.width <= 6);
		const tiny = host.view.render(host.layout.width);
		assert.ok(tiny.length <= 2, `极小窗口行数不超界：${tiny.length}`);
		for (const line of tiny) assert.ok(visibleWidth(line) <= 6, `极小窗口超宽：${visibleWidth(line)}`);
		assert.equal(host.screenCalls(), 1);

		// 放大恢复：宽度、区域、内容和底栏回来。
		terminal.columns = 120;
		terminal.rows = 40;
		assert.equal(host.layout.width, 54);
		assert.equal(host.layout.maxHeight, 28);
		assert.deepEqual(host.layout.margin, { top: 1, bottom: 9, left: 1, right: 1 });
		const restored = host.view.render(host.layout.width);
		assert.equal(restored.length, 28);
		assert.ok(restored.every((line) => visibleWidth(line) <= 54));
		assert.match(strip(restored.at(-1) ?? ""), /Esc 关闭/);
	} finally {
		await host.dispose();
	}
});

test("结果弹窗：70 段按 G 看末尾，大尺寸缩到 50x11 后按 G 仍能看到最后一段", async () => {
	const terminal: Terminal = { columns: 120, rows: 40 };
	const paragraphs = Array.from({ length: 70 }, (_, i) =>
		i === 69
			? "段落 70 结尾标记"
			: `段落 ${String(i + 1).padStart(2, "0")} ${"内容".repeat(20)}`,
	);
	const host = mountResultHost(terminal, {
		title: "长结果",
		body: paragraphs.join("\n\n"),
	});
	try {
		const large = host.component.render(host.layout.width);
		assert.equal(host.layout.anchor, "center");
		assert.equal(host.layout.margin, 1);
		assert.equal(large.length, host.layout.maxHeight, "maxHeight 与实际渲染行数一致");
		assert.ok(large.length <= 38);
		assert.ok(large.every((line) => visibleWidth(line) <= terminal.columns));

		host.listener()?.("G");
		const largeEnd = host.component.render(host.layout.width);
		const largeText = strip(largeEnd.join("\n"));
		assert.match(largeText, /段落 70 结尾标记/, "大尺寸按 G 应到达末尾");
		assert.match(largeText, /Esc 关闭/);

		// 大尺寸查看末尾后缩到 50x11，再按 G，不能因旧视口停在中间。
		terminal.columns = 50;
		terminal.rows = 11;
		host.listener()?.("G");
		const narrow = host.component.render(host.layout.width);
		const narrowText = strip(narrow.join("\n"));
		assert.ok(host.layout.width <= 48, `宽度应随终端收窄：${host.layout.width}`);
		assert.equal(narrow.length, host.layout.maxHeight, "缩放后 maxHeight 仍与实际行数一致");
		assert.ok(narrow.length <= 9, `不应超出 50x11 的可用高度：${narrow.length}`);
		assert.ok(narrow.every((line) => visibleWidth(line) <= terminal.columns));
		assert.match(narrowText, /段落 70 结尾标记/, "缩放后按 G 必须看到真正末尾");
		assert.match(narrowText, /Esc 关闭/, "底栏提示仍在");

		// 再次放大恢复宽高。
		terminal.columns = 120;
		terminal.rows = 40;
		const restored = host.component.render(host.layout.width);
		assert.equal(restored.length, host.layout.maxHeight);
		assert.ok(host.layout.width > 48, `放大后宽度恢复：${host.layout.width}`);
		assert.match(strip(restored.join("\n")), /段落 70 结尾标记/);
	} finally {
		await host.cleanup();
	}
});

test("结果弹窗：命中优先用 onHandle.getBounds，随外框变化而不是旧 placedBox", async () => {
	const terminal: Terminal = { columns: 100, rows: 30 };
	const host = mountResultHost(terminal, { title: "命中", body: "短正文" }, { useHandle: true });
	const mouse = (x: number, y: number) => `\x1b[<0;${x + 1};${y + 1}M`;
	try {
		const input = host.listener();
		assert.ok(input);
		// onHandle 给出的初始外框 row=2,col=2,width=20,height=5
		assert.equal(input!(mouse(5, 3)), undefined, "实时外框内放行给宿主解码");
		assert.deepEqual(input!(mouse(50, 20)), { consume: true }, "实时外框外模态吞掉");

		// 宿主 onHandle 返回的外框变化（模拟重排/缩放）后，命中立即跟随。
		host.handleBounds.row = 8;
		host.handleBounds.col = 40;
		assert.equal(input!(mouse(45, 10)), undefined, "新外框内放行");
		assert.deepEqual(input!(mouse(5, 3)), { consume: true }, "旧外框位置不再放行");
	} finally {
		await host.cleanup();
	}
});

test("结果弹窗：没有 onHandle 时命中回退按实时终端重算，缩放后跟随", async () => {
	const terminal: Terminal = { columns: 100, rows: 30 };
	const host = mountResultHost(terminal, { title: "回退命中", body: "短正文" });
	const mouse = (x: number, y: number) => `\x1b[<0;${x + 1};${y + 1}M`;
	try {
		const input = host.listener();
		assert.ok(input);
		const oldBounds = host.component.getBounds();
		const insideOldX = oldBounds.col + 1;
		const insideOldY = oldBounds.row + 1;
		assert.equal(input!(mouse(insideOldX, insideOldY)), undefined, "当前外框内放行");

		terminal.columns = 50;
		terminal.rows = 11;
		const newBounds = host.component.getBounds();
		assert.notDeepEqual(newBounds, oldBounds, "缩放后外框应重算");
		assert.deepEqual(
			input!(mouse(insideOldX, oldBounds.row + 1)),
			{ consume: true },
			"缩放后旧位置必须重新按新外框判定",
		);
		assert.equal(
			input!(mouse(newBounds.col + 1, newBounds.row + 1)),
			undefined,
			"新外框内继续放行",
		);
	} finally {
		await host.cleanup();
	}
});

test("结果弹窗：dispose 与 finally 幂等释放 guard 和输入监听", async () => {
	const terminal: Terminal = { columns: 100, rows: 30 };
	assert.equal(isResultOverlayActive(), false);
	const host = mountResultHost(terminal, { title: "生命周期", body: "正文" });
	try {
		assert.equal(isResultOverlayActive(), true, "打开后阻塞下层点击");
		assert.ok(host.listener(), "已注册输入监听");
		assert.equal(host.unsubscribed(), 0);
		assert.equal(host.listener()?.("\x1b[99;5u"), undefined, "CSI-u Ctrl+C 放行");
		assert.equal(isResultOverlayActive(), true, "放行 Ctrl+C 不释放守卫");

		host.component.dispose();
		host.component.dispose();
		assert.equal(isResultOverlayActive(), false, "dispose 立即释放 guard");
		assert.equal(host.unsubscribed(), 1, "监听只解除一次");
		assert.equal(host.listener(), undefined);

		host.settle();
		await host.promise;
		assert.equal(host.unsubscribed(), 1, "finally 再释放必须幂等");
		assert.equal(isResultOverlayActive(), false);
	} finally {
		await host.cleanup();
	}

	// 关闭路径：Esc / q 释放监听并解除 guard；再次 finally 不重复注销。
	const host2 = mountResultHost(terminal, { title: "关闭", body: "正文" });
	try {
		assert.equal(isResultOverlayActive(), true);
		const listener = host2.listener();
		assert.ok(listener);
		assert.deepEqual(listener!("q"), { consume: true });
		await host2.promise;
		assert.equal(host2.unsubscribed(), 1);
		assert.equal(isResultOverlayActive(), false);
	} finally {
		await host2.cleanup();
	}
});

test("结果弹窗：挂载失败 finally 幂等释放 guard 与监听", async () => {
	let listener: ((data: string) => unknown) | undefined;
	let unsubscribed = 0;
	setOverlayUiForTest({
		onTerminalInput(handler: (data: string) => unknown) {
			listener = handler;
			return () => {
				unsubscribed += 1;
				listener = undefined;
			};
		},
		custom: async (factory: Function) => {
			factory({ terminal: { columns: 100, rows: 30 }, requestRender() {} }, theme, {}, () => {});
			throw new Error("host rejected overlay");
		},
	} as never);
	try {
		await assert.rejects(showResultOverlay({ title: "失败", body: "正文" }), /host rejected overlay/);
		assert.equal(isResultOverlayActive(), false, "失败后 guard 必须归还");
		assert.equal(unsubscribed, 1, "失败后监听只解除一次");
		assert.equal(listener, undefined);
	} finally {
		setOverlayUiForTest(undefined);
	}
});

test("结果弹窗：极小窗口宽高不越界，且 maxHeight 与实际渲染一致", async () => {
	const cases: Array<{ cols: number; rows: number }> = [
		{ cols: 10, rows: 3 },
		{ cols: 5, rows: 2 },
		{ cols: 3, rows: 2 },
		{ cols: 1, rows: 1 },
	];
	for (const size of cases) {
		const terminal: Terminal = { columns: size.cols, rows: size.rows };
		const host = mountResultHost(terminal, { title: "极小", body: "第一段\n\n第二段" });
		try {
			const lines = host.component.render(host.layout.width);
			assert.ok(lines.length <= size.rows, `${size.cols}x${size.rows} 高度越界：${lines.length}`);
			assert.equal(lines.length, host.layout.maxHeight, `${size.cols}x${size.rows} maxHeight 应等于实际行数`);
			for (const line of lines) {
				assert.ok(visibleWidth(line) <= size.cols, `${size.cols}x${size.rows} 宽度越界：${visibleWidth(line)}`);
			}
		} finally {
			await host.cleanup();
		}
	}
});
