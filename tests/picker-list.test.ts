/**
 * C/E 选择弹窗真实视图测试：动态缩放、滚动跟随、命中、渲染缓存失效、
 * 紧凑降级隐藏按钮与 Esc 可用、文件 `..` 双击只返回一层。
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";

const strip = (text: string): string =>
	text.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/gu, "").replace(/\x1b\[[0-9;]*m/gu, "");

const makeTheme = (color = "\x1b[38;2;100;100;100m") => ({
	fg: (_token: string, text: string) => `${color}${text}\x1b[39m`,
});

const waitFor = async (predicate: () => boolean, label: string): Promise<void> => {
	for (let i = 0; i < 400; i += 1) {
		if (predicate()) return;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error(`等待超时：${label}`);
};

const click = (
	view: { handleMouse(event: never): unknown },
	x: number,
	y: number,
	clickCount = 1,
): void => {
	view.handleMouse({
		type: "click",
		button: "left",
		x,
		y,
		width: 80,
		height: 20,
		clickCount,
	} as never);
};

test("模型弹窗：动态布局缩放保持活动项可见、命中跟随实际渲染行、极矮时隐藏关闭按钮且 Esc 可用", async () => {
	const { createPickerLayout } = await import("../extensions/ui-style.modules/picker-layout.ts");
	const { ModelPickerView, buildModelPickerLayout, hitTestModelPicker } = await import(
		"../extensions/ui-style.modules/model-picker.ts"
	);
	const models = ["m0", "m1", "m2", "m3"].map((id) => ({ id, provider: "prov" })) as never[];
	let size = { cols: 120, rows: 40 };
	const picker = createPickerLayout({
		kind: "model",
		size: () => size,
		anchor: { row: 30, col: 2 },
		itemCount: models.length,
		preferredWidth: 36,
	});
	const chosen: string[] = [];
	let closes = 0;
	const view = new ModelPickerView({
		models,
		currentKey: "prov/m0",
		theme: makeTheme() as never,
		width: Number(picker.layout.width),
		viewportRows: picker.viewportRows(),
		layout: picker,
		choose: async (m: never) => { chosen.push((m as { id: string }).id); return true; },
		onClose: () => { closes += 1; },
		requestRender() {},
	});

	// 向下滚 3 格到 m3，初始列表足够高，全部模型可见。
	for (let i = 0; i < 3; i += 1) {
		view.handleMouse({ type: "wheel", button: 65, wheelDelta: 1, x: 2, y: 2, width: 40, height: 8 } as never);
	}
	let lines = view.render(Number(picker.layout.width));
	assert.ok(lines.map(strip).some((line) => line.includes("m3(prov)")), "滚轮选中 m3 后可见");

	// 终端变窄变矮：可用 4 行 -> 紧凑降级成 1 行列表 + 余量控件，活动项仍可见。
	size = { cols: 20, rows: 14 };
	assert.equal(picker.layout.width, 20);
	assert.equal(picker.viewportRows(), 1);
	lines = view.render(Number(picker.layout.width));
	assert.ok(lines.length <= 4, `紧凑弹窗不超过可用高度：${lines.length}`);
	assert.ok(lines.length >= 1, "至少保留一行");
	for (const line of lines) assert.ok(visibleWidth(line) <= 20, `不超宽：${visibleWidth(line)}`);
	const flat = lines.map(strip).join("\n");
	assert.ok(flat.includes("m3"), `活动项 m3 跟随缩放仍在视口：${flat}`);

	// 命中按实际渲染的 listStart/footerRow：紧凑 4 行布局列表在第 2 行（index 1）。
	const listRow = lines.findIndex((line) => strip(line).includes("m3"));
	assert.ok(listRow >= 0);
	click(view as never, 3, listRow);
	await new Promise((resolve) => setTimeout(resolve, 5));
	assert.deepEqual(chosen, ["m3"], "点紧凑布局实际列表行选中 m3");
	assert.equal(closes, 1, "切换成功关窗一次");

	// 极矮紧凑：只显示可选项一行，底栏按钮不渲染也不可命中。
	const compact = buildModelPickerLayout({
		width: 30,
		viewportRows: 1,
		availableHeight: 1,
		query: "",
		models,
		currentKey: "prov/m0",
		activeIndex: 0,
		scrollOffset: 0,
		busy: false,
		border: (t) => t,
	});
	assert.equal(compact.lines.length, 1);
	assert.ok(strip(compact.lines[0]!).includes("m0(prov)"));
	assert.equal(compact.geometry.footerRow, -1);
	assert.deepEqual(compact.geometry.closeRange, { start: 0, end: 0 });
	assert.deepEqual(hitTestModelPicker(28, 0, compact.geometry), { kind: "model", index: 0 });

	// 真实视图只渲染一行时点隐藏的旧关闭坐标无效，按 Esc 仍能关闭。
	let escCloses = 0;
	const tiny = new ModelPickerView({
		models,
		currentKey: "prov/m0",
		theme: makeTheme() as never,
		width: 30,
		viewportRows: 1,
		layout: { viewportRows: () => 1, availableHeight: () => 1 },
		choose: async () => true,
		onClose: () => { escCloses += 1; },
		requestRender() {},
	});
	const tinyLines = tiny.render(30);
	assert.equal(tinyLines.length, 1);
	for (const line of tinyLines) assert.ok(visibleWidth(line) <= 30);
	tiny.handleMouse({ type: "click", button: "left", x: 28, y: 5, width: 30, height: 6, clickCount: 1 } as never);
	assert.equal(escCloses, 0, "点到未显示的底栏按钮不关闭");
	tiny.handleInput("\x1b");
	assert.equal(escCloses, 1, "紧凑降级时 Esc 仍关闭");
});

test("思考弹窗：动态缩放滚动跟随、紧凑命中与极窄宽度安全", async () => {
	const { createPickerLayout } = await import("../extensions/ui-style.modules/picker-layout.ts");
	const { ThinkingPickerView, buildThinkingPickerLayout, hitTestThinkingPicker } = await import(
		"../extensions/ui-style.modules/thinking-picker.ts"
	);
	const levels = ["off", "low", "medium", "high"];
	let size = { cols: 100, rows: 40 };
	const picker = createPickerLayout({
		kind: "thinking",
		size: () => size,
		anchor: { row: 20, col: 3 },
		itemCount: levels.length,
		preferredWidth: 30,
	});
	const chosen: string[] = [];
	let closes = 0;
	const view = new ThinkingPickerView({
		levels,
		currentLevel: "off",
		theme: makeTheme() as never,
		width: Number(picker.layout.width),
		viewportRows: picker.viewportRows(),
		layout: picker,
		choose: (lv: string) => chosen.push(lv),
		onClose: () => { closes += 1; },
		requestRender() {},
	});
	for (let i = 0; i < 3; i += 1) {
		view.handleMouse({ type: "wheel", button: 65, wheelDelta: 1, x: 2, y: 1, width: 30, height: 7 } as never);
	}
	// 锚点在 20 行，rows=21 时可用 1 行 -> 只剩活动项 high。
	size = { cols: 30, rows: 21 };
	assert.equal(picker.viewportRows(), 1);
	const lines = view.render(Number(picker.layout.width));
	assert.equal(lines.length, 1, "极矮时只渲染可选项一行");
	assert.ok(strip(lines[0]!).includes("high"), `活动档位 high 跟随缩放可见：${strip(lines[0]!)}`);
	for (const line of lines) assert.ok(visibleWidth(line) <= 30);
	click(view as never, 2, 0);
	assert.deepEqual(chosen, ["high"], "紧凑布局第 1 行点击命中 high");
	assert.equal(closes, 1);

	// 无底栏的极矮布局：隐藏按钮热区为 0。
	const compact = buildThinkingPickerLayout({
		width: 30,
		viewportRows: 1,
		availableHeight: 1,
		levels,
		currentLevel: "off",
		activeIndex: 0,
		scrollOffset: 0,
		border: (t) => t,
	});
	assert.equal(compact.lines.length, 1);
	assert.equal(compact.geometry.footerRow, -1);
	assert.deepEqual(compact.geometry.closeRange, { start: 0, end: 0 });
	assert.deepEqual(hitTestThinkingPicker(5, 0, compact.geometry), { kind: "level", index: 0 });
	assert.deepEqual(hitTestThinkingPicker(5, 2, compact.geometry), { kind: "none" });

	// 极窄宽度不超列且仍有一项可见。
	const narrow = buildThinkingPickerLayout({
		width: 2,
		viewportRows: 2,
		levels,
		currentLevel: "off",
		activeIndex: 1,
		scrollOffset: 1,
		border: (t) => t,
	});
	for (const line of narrow.lines) assert.ok(visibleWidth(line) <= 2, `窄屏行不超宽：${JSON.stringify(line)}`);
	const narrowText = narrow.lines.map(strip).join("").trim();
	assert.ok(narrowText.length > 0, "极窄宽度仍能看到列表内容");
});

test("渲染缓存：模型视图无变化复用同一数组，缩放/查询/主题 invalidate/dispose 全部失效", async () => {
	const { ModelPickerView } = await import("../extensions/ui-style.modules/model-picker.ts");
	const models = ["a", "b", "c"].map((id) => ({ id, provider: "p" })) as never[];
	let color = "\x1b[38;2;10;20;30m";
	const theme = {
		fg: (_token: string, text: string) => `${color}${text}\x1b[39m`,
	};
	let viewportRows = 3;
	let availableHeight = 7;
	let chosen = 0;
	const view = new ModelPickerView({
		models,
		currentKey: "p/a",
		theme: theme as never,
		width: 40,
		viewportRows: 3,
		layout: { viewportRows: () => viewportRows, availableHeight: () => availableHeight },
		choose: async () => { chosen += 1; return false; },
		onClose() {},
		requestRender() {},
	});
	const first = view.render(40);
	const second = view.render(40);
	assert.equal(second, first, "状态/宽度不变时返回同一个缓存数组");
	assert.ok(first.some((line) => line.includes(color)));

	// 主题变更 + invalidate：重新渲染并返回新数组。
	color = "\x1b[38;2;200;100;50m";
	view.invalidate();
	const themed = view.render(40);
	assert.notEqual(themed, first, "invalidate 后缓存失效");
	assert.ok(themed.some((line) => line.includes(color)), "主题变化反映到新渲染");

	// 宽高变化（同一个 width 但动态高度/行数变化）：缓存键含动态指标，几何随之更新。
	viewportRows = 1;
	availableHeight = 1;
	const shrunk = view.render(40);
	assert.notEqual(shrunk, themed, "动态布局变化缓存失效");
	assert.equal(shrunk.length, 1);
	for (const line of shrunk) assert.ok(visibleWidth(line) <= 40);

	// 宽度变化：新数组且行宽跟随实际 width。
	viewportRows = 3;
	availableHeight = 7;
	const narrow = view.render(24);
	assert.notEqual(narrow, shrunk);
	for (const line of narrow) assert.ok(visibleWidth(line) <= 24);

	// 查询变化：过滤只在源/query 变化时重算，渲染缓存也失效。
	const beforeQuery = view.render(40);
	view.handleInput("b");
	const filtered = view.render(40);
	assert.notEqual(filtered, beforeQuery, "查询变化后缓存失效");
	assert.ok(filtered.some((line) => strip(line).includes("b(p)")));
	assert.equal(chosen, 0, "过滤不触发切换");

	// dispose：清空数据并让缓存失效，旧模型不再出现。
	view.dispose();
	const disposed = view.render(40);
	assert.notEqual(disposed, filtered, "dispose 后缓存失效");
	assert.ok(!disposed.map(strip).join("\n").includes("b(p)"), "dispose 后不残留旧模型");
});

test("文件弹窗：双击首行 .. 只返回一层、单击返回保留、直接 clickCount=2 的正常目录/文件仍可用", async () => {
	const fs = await import("node:fs");
	const os = await import("node:os");
	const path = await import("node:path");
	const { FilePickerView } = await import("../extensions/ui-style.modules/file-picker.ts");
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "picker-list-"));
	const l1 = path.join(root, "l1");
	const l2 = path.join(l1, "l2");
	const l3 = path.join(l2, "l3");
	fs.mkdirSync(l3, { recursive: true });
	fs.writeFileSync(path.join(l1, "note.txt"), "n\n");
	const waitIdle = async (view: { render(width: number): string[] }) => {
		await waitFor(
			() => !view.render(100).map(strip).some((line) => line.includes("读取目录中")),
			"目录加载",
		);
		return view.render(100).map(strip).join("\n");
	};

	try {
		// 1) 单击 .. (clickCount=1) 紧接同一次双击的第二击 (clickCount=2)：只上一级到 l2。
		let inserted: string[] = [];
		let closes = 0;
		const view = new FilePickerView({
			cwd: l3,
			theme: makeTheme() as never,
			width: 100,
			viewportRows: 6,
			onInsert: (t: string) => inserted.push(t),
			onClose: () => { closes += 1; },
			requestRender() {},
		});
		await waitIdle(view);
		click(view as never, 5, 3, 1);
		click(view as never, 5, 3, 2);
		const afterOne = await waitIdle(view);
		assert.ok(afterOne.includes("l3"), `只返回一层到 l2（应看到 l3）：${afterOne}`);
		assert.ok(!afterOne.includes("l2/"), "第二击不继续返回到 l1");
		assert.deepEqual(inserted, []);
		assert.equal(closes, 0);

		// 2) 单击返回仍保留：从 l2 单击 .. 到 l1。
		click(view as never, 5, 3, 1);
		const atL1 = await waitIdle(view);
		assert.ok(atL1.includes("l2"), `单击 .. 正常返回上一层 l1：${atL1}`);
		assert.ok(atL1.includes("note.txt"), "返回后列出 l1 文件");

		// 3) 旧测试口径：直接模拟 clickCount=2 的双击正常目录仍进入。
		// displayItems: ..=0, l2=1 -> list y = 3 + 1 = 4。
		click(view as never, 6, 4, 2);
		const entered = await waitIdle(view);
		assert.ok(entered.includes("l3"), `直接双击目录进入 l2 并列出 l3：${entered}`);
		view.dispose();

		// 4) 旧测试口径：直接 clickCount=2 双击正常文件仍插入并关闭。
		const inserted2: string[] = [];
		let closes2 = 0;
		const fileView = new FilePickerView({
			cwd: l1,
			theme: makeTheme() as never,
			width: 100,
			viewportRows: 6,
			onInsert: (t: string) => inserted2.push(t),
			onClose: () => { closes2 += 1; },
			requestRender() {},
		});
		await waitIdle(fileView);
		// displayItems: ..=0, l2=1(dir), note.txt=2 -> y=5。
		click(fileView as never, 6, 5, 2);
		assert.deepEqual(inserted2, ["note.txt "]);
		assert.equal(closes2, 1);
		fileView.dispose();
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("文件弹窗异步目录：返回前打字/滚动不激活占位 ..，返回后优先首个真实匹配，保留无匹配返回", async () => {
	const fs = await import("node:fs");
	const os = await import("node:os");
	const path = await import("node:path");
	const { FilePickerView } = await import("../extensions/ui-style.modules/file-picker.ts");
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "picker-async-dir-"));
	const work = path.join(root, "work");
	fs.mkdirSync(work);
	fs.writeFileSync(path.join(work, "alpha.txt"), "a\n");
	fs.writeFileSync(path.join(work, "beta-1.txt"), "b1\n");
	fs.writeFileSync(path.join(work, "beta-2.txt"), "b2\n");
	const waitIdle = async (view: { render(width: number): string[] }) => {
		await waitFor(
			() => !view.render(100).map(strip).some((line) => line.includes("读取目录中")),
			"目录加载",
		);
		return view.render(100).map(strip).join("\n");
	};
	const highlight = (view: { render(width: number): string[] }): string =>
		strip(view.render(100).find((line) => line.includes("\x1b[7m")) ?? "");
	try {
		// 1) 读取中滚动 + 打字过滤：数据未返回前不激活占位 ..，返回后优先首个真实匹配 beta-1.txt。
		const inserted: string[] = [];
		let closes = 0;
		const typed = new FilePickerView({
			cwd: work, theme: makeTheme() as never, width: 100, viewportRows: 6,
			onInsert: (t) => inserted.push(t), onClose: () => { closes += 1; }, requestRender() {},
		});
		assert.ok(typed.render(100).map(strip).some((line) => line.includes("读取目录中")), "构造后仍在异步读取");
		typed.handleMouse({ type: "wheel", button: 65, wheelDelta: 1, x: 2, y: 3, width: 100, height: 20 } as never);
		typed.handleInput("\x1b[B");
		assert.ok(!typed.render(100).some((line) => line.includes("\x1b[7m")), "异步期间占位 .. 不高亮激活");
		for (const ch of "beta") typed.handleInput(ch);
		await waitIdle(typed);
		assert.ok(highlight(typed).includes("beta-1.txt"), `数据回来优先首个真实匹配：${highlight(typed)}`);
		typed.handleInput("\r");
		assert.deepEqual(inserted, ["beta-1.txt "], "Enter 插入匹配文件而不是占位 .. 退上级");
		assert.equal(closes, 1);
		typed.dispose();

		// 2) 只滚动不打字：返回后仍高亮第一个真实条目 alpha.txt，而不是占位 ..。
		const inserted2: string[] = [];
		let closes2 = 0;
		const scrolled = new FilePickerView({
			cwd: work, theme: makeTheme() as never, width: 100, viewportRows: 6,
			onInsert: (t) => inserted2.push(t), onClose: () => { closes2 += 1; }, requestRender() {},
		});
		assert.ok(scrolled.render(100).map(strip).some((line) => line.includes("读取目录中")));
		scrolled.handleMouse({ type: "wheel", button: 65, wheelDelta: 1, x: 2, y: 3, width: 100, height: 20 } as never);
		scrolled.handleInput("\x1b[B");
		await waitIdle(scrolled);
		assert.ok(highlight(scrolled).includes("alpha.txt"), `只滚动不把选中落到占位 ..：${highlight(scrolled)}`);
		scrolled.handleInput("\r");
		assert.deepEqual(inserted2, ["alpha.txt "], "不误把 Enter 用于返回上一级");
		assert.equal(closes2, 1);
		scrolled.dispose();

		// 3) 无匹配语义保留：过滤无结果时首行 .. 可选中并由用户主动 Enter 返回上一层。
		const returned: string[] = [];
		let closes3 = 0;
		const noMatch = new FilePickerView({
			cwd: work, theme: makeTheme() as never, width: 100, viewportRows: 6,
			onInsert: (t) => returned.push(t), onClose: () => { closes3 += 1; }, requestRender() {},
		});
		for (const ch of "zzz") noMatch.handleInput(ch);
		await waitIdle(noMatch);
		assert.ok(highlight(noMatch).includes("..(返回上一层)"), `无匹配选中首行 ..：${highlight(noMatch)}`);
		noMatch.handleInput("\r");
		const atParent = await waitIdle(noMatch);
		assert.ok(atParent.includes("work"), `用户主动按 Enter 返回上层目录：${atParent}`);
		assert.deepEqual(returned, []);
		assert.equal(closes3, 0);
		noMatch.dispose();
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("文件弹窗异步盘符：返回前打字/滚动不激活占位 ..，返回后优先首个匹配盘符，保留无匹配返回", async () => {
	const fs = await import("node:fs");
	const os = await import("node:os");
	const path = await import("node:path");
	const { FilePickerView, buildPickerLayout } = await import(
		"../extensions/ui-style.modules/file-picker.ts"
	);
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "picker-async-drive-"));
	const driveC = path.join(tmp, "C-mark");
	const driveD = path.join(tmp, "D-mark");
	fs.mkdirSync(driveC);
	fs.mkdirSync(driveD);
	fs.writeFileSync(path.join(driveC, "c-only.txt"), "c\n");
	fs.writeFileSync(path.join(driveD, "d-only.txt"), "d\n");
	const geom = buildPickerLayout({
		width: 100, viewportRows: 6, currentDir: driveC, query: "", items: [],
		activeIndex: 0, scrollOffset: 0, busy: false, border: (t) => t,
	}).geometry;
	const clickDrives = (view: { handleMouse(event: never): unknown }): void => {
		click(view, Math.floor((geom.positionRange.start + geom.positionRange.end) / 2), geom.positionRow, 1);
	};
	const waitIdle = async (view: { render(width: number): string[] }) => {
		await waitFor(
			() => !view.render(100).map(strip).some((line) => line.includes("读取目录中")),
			"目录加载",
		);
		return view.render(100).map(strip).join("\n");
	};
	const highlight = (view: { render(width: number): string[] }): string =>
		strip(view.render(100).find((line) => line.includes("\x1b[7m")) ?? "");
	try {
		// 1) 盘符探测未返回时滚动 + 打字过滤：不激活占位 ..，返回后第一个匹配盘符优先。
		let release!: (roots: string[]) => void;
		const gate = new Promise<string[]>((resolve) => { release = resolve; });
		const inserted: string[] = [];
		let closes = 0;
		const view = new FilePickerView({
			cwd: driveC, theme: makeTheme() as never, width: 100, viewportRows: 6,
			onInsert: (t) => inserted.push(t), onClose: () => { closes += 1; }, requestRender() {},
			discoverDrives: () => gate,
		});
		await waitIdle(view);
		clickDrives(view);
		assert.ok(view.render(100).map(strip).some((line) => line.includes("盘符列表")), "已进入盘符视图");
		assert.ok(view.render(100).map(strip).some((line) => line.includes("读取目录中")), "盘符探测仍在异步");
		view.handleMouse({ type: "wheel", button: 65, wheelDelta: 1, x: 2, y: 3, width: 100, height: 20 } as never);
		view.handleInput("\x1b[B");
		assert.ok(!view.render(100).some((line) => line.includes("\x1b[7m")), "盘符异步期间占位 .. 不高亮激活");
		for (const ch of "d-mark") view.handleInput(ch);
		release([driveC, driveD]);
		await waitIdle(view);
		assert.ok(highlight(view).includes("D-mark"), `盘符返回后优先首个真实匹配：${highlight(view)}`);
		view.handleInput("\r");
		await waitFor(
			() => view.render(100).map(strip).some((line) => line.includes("d-only.txt")),
			"切入 D-mark",
		);
		assert.ok(view.render(100).map(strip).some((line) => line.includes("d-only.txt")), "Enter 切入匹配盘符而非返回之前目录");
		assert.deepEqual(inserted, []);
		assert.equal(closes, 0);
		view.dispose();

		// 2) 盘符视图无匹配时保留 .. 语义：Enter 仍由用户主动返回之前目录。
		const noMatch = new FilePickerView({
			cwd: driveC, theme: makeTheme() as never, width: 100, viewportRows: 6,
			onInsert() {}, onClose() {}, requestRender() {},
			discoverDrives: async () => [driveC, driveD],
		});
		await waitIdle(noMatch);
		clickDrives(noMatch);
		await waitIdle(noMatch);
		for (const ch of "zzz") noMatch.handleInput(ch);
		assert.ok(highlight(noMatch).includes("..(返回上一层)"), `盘符无匹配选中首行 ..：${highlight(noMatch)}`);
		noMatch.handleInput("\r");
		const back = await waitIdle(noMatch);
		assert.ok(back.includes("c-only.txt"), `盘符无匹配时 Enter 仍返回之前目录：${back}`);
		noMatch.dispose();
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test("文件弹窗：动态缩放、滚动命中、异步加载与 invalidate/dispose 缓存失效", async () => {
	const fs = await import("node:fs");
	const os = await import("node:os");
	const path = await import("node:path");
	const { createPickerLayout } = await import("../extensions/ui-style.modules/picker-layout.ts");
	const { FilePickerView, buildPickerLayout, hitTestPicker } = await import(
		"../extensions/ui-style.modules/file-picker.ts"
	);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "picker-list-resize-"));
	for (let i = 0; i < 6; i += 1) {
		fs.writeFileSync(path.join(dir, `f${i}.txt`), "x\n");
	}
	const waitIdle = async (view: { render(width: number): string[] }, width: number) => {
		await waitFor(
			() => !view.render(width).map(strip).some((line) => line.includes("读取目录中")),
			"目录加载",
		);
	};
	try {
		let size = { cols: 100, rows: 24 };
		const picker = createPickerLayout({ kind: "file", size: () => size });
		const inserted: string[] = [];
		const view = new FilePickerView({
			cwd: dir,
			theme: makeTheme() as never,
			width: Number(picker.layout.width),
			viewportRows: picker.viewportRows(),
			layout: picker,
			onInsert: (t: string) => inserted.push(t),
			onClose() {},
			requestRender() {},
		});
		// 先渲染一次（加载中状态），再等待异步加载完成：缓存必须失效。
		const initial = view.render(Number(picker.layout.width));
		await waitIdle(view, Number(picker.layout.width));
		const loaded = view.render(Number(picker.layout.width));
		assert.notEqual(loaded, initial, "异步加载完成缓存失效");
		assert.ok(loaded.map(strip).join("\n").includes("f0.txt"));

		const cachedAgain = view.render(Number(picker.layout.width));
		assert.equal(cachedAgain, loaded, "无变化时复用缓存数组");
		view.invalidate();
		const afterInvalidate = view.render(Number(picker.layout.width));
		assert.notEqual(afterInvalidate, loaded, "invalidate 后缓存失效");

		// 移动高亮到最后一项（..=0, f0=1 ... f5=6），再缩到极矮高度。
		for (let i = 0; i < 5; i += 1) view.handleInput("\x1b[B");
		size = { cols: 40, rows: 8 };
		const narrowWidth = Number(picker.layout.width);
		const narrowLines = view.render(narrowWidth);
		assert.notEqual(narrowLines, afterInvalidate, "缩放后缓存失效");
		assert.ok(narrowLines.length <= picker.availableHeight(), `高度适配：${narrowLines.length}`);
		for (const line of narrowLines) {
			assert.ok(visibleWidth(line) <= narrowWidth, `不超宽 ${visibleWidth(line)} <= ${narrowWidth}`);
		}
		const flat = narrowLines.map(strip).join("\n");
		assert.ok(flat.includes("f5.txt"), `活动项 f5 跟随缩小仍可见：${flat}`);

		// 点击实际渲染出来的活动项行插入并关闭（几何来自实际紧凑布局，不是旧行号）。
		const activeRow = narrowLines.findIndex((line) => strip(line).includes("f5.txt"));
		assert.ok(activeRow >= 0);
		click(view as never, 2, activeRow, 2);
		assert.deepEqual(inserted, ["f5.txt "]);
		view.dispose();

		// 紧凑到只剩 1 行时底栏热区消失，几何从实际渲染返回。
		const compact = buildPickerLayout({
			width: 30,
			viewportRows: 2,
			availableHeight: 1,
			currentDir: dir,
			query: "",
			items: [
				{ name: "..", path: dir, kind: "up" },
				{ name: "f0.txt", path: path.join(dir, "f0.txt"), kind: "file" },
			],
			activeIndex: 1,
			scrollOffset: 1,
			busy: false,
			border: (t) => t,
		});
		assert.equal(compact.lines.length, 1);
		assert.equal(compact.geometry.listStart, 0);
		assert.equal(compact.geometry.footerRow, -1);
		assert.deepEqual(compact.geometry.buttonRanges, []);
		assert.deepEqual(hitTestPicker(5, 0, compact.geometry), { kind: "entry", index: 1 });
		assert.deepEqual(hitTestPicker(5, 2, compact.geometry), { kind: "none" });
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("极窄底栏：1-30 列三类弹窗只给完整可见按钮热区，不超列", async () => {
	const { buildPickerLayout, hitTestPicker } = await import("../extensions/ui-style.modules/file-picker.ts");
	const { buildModelPickerLayout, hitTestModelPicker } = await import("../extensions/ui-style.modules/model-picker.ts");
	const { buildThinkingPickerLayout, hitTestThinkingPicker } = await import("../extensions/ui-style.modules/thinking-picker.ts");
	const sliceColumns = (line: string, start: number, end: number): string => {
		let col = 0;
		let out = "";
		for (const ch of Array.from(strip(line))) {
			const w = visibleWidth(ch);
			if (col >= start && col + w <= end) out += ch;
			col += w;
		}
		return out;
	};
	const fileClose = new Set(["关闭(ESC)", "关闭"]);
	const fileInsert = new Set(["插入所选(ENTER)", "插入"]);
	const pickerClose = new Set(["[关闭]", "关闭"]);
	const models = ["m0", "m1"].map((id) => ({ id, provider: "prov" }));
	const levels = ["off", "high"];

	for (let width = 1; width <= 30; width += 1) {
		const file = buildPickerLayout({
			width,
			viewportRows: 2,
			currentDir: "/w",
			query: "",
			items: [
				{ name: "..", path: "/w", kind: "up" },
				{ name: "a.txt", path: "/w/a.txt", kind: "file" },
			],
			activeIndex: 1,
			scrollOffset: 0,
			busy: false,
			border: (t) => t,
		});
		for (const line of file.lines) assert.ok(visibleWidth(line) <= width, `file width=${width} 行不超列`);
		assert.ok(file.geometry.footerRow >= 0, `file width=${width} 底栏可见`);
		const fileFooter = file.lines[file.geometry.footerRow]!;
		if (width <= 5) assert.deepEqual(file.geometry.buttonRanges, [], `file width=${width} 不画按钮`);
		for (const btn of file.geometry.buttonRanges) {
			assert.ok(btn.start >= 0 && btn.end > btn.start && btn.end <= width - 1, `file width=${width} 热区不超列`);
			const visible = sliceColumns(fileFooter, btn.start, btn.end);
			const allowed = btn.action === "close" ? fileClose : fileInsert;
			assert.ok(allowed.has(visible), `file width=${width} ${btn.action} 热区对应完整文案：${JSON.stringify(visible)}`);
			assert.equal(visibleWidth(visible), btn.end - btn.start, `file width=${width} ${btn.action} 热区宽度匹配`);
			for (let x = btn.start; x < btn.end; x += 1) {
				assert.deepEqual(
					hitTestPicker(x, file.geometry.footerRow, file.geometry),
					{ kind: "button", action: btn.action },
				);
			}
		}

		const model = buildModelPickerLayout({
			width,
			viewportRows: 2,
			query: "",
			models,
			currentKey: "prov/m0",
			activeIndex: 0,
			scrollOffset: 0,
			busy: false,
			border: (t) => t,
		});
		for (const line of model.lines) assert.ok(visibleWidth(line) <= width, `model width=${width} 行不超列`);
		assert.ok(model.geometry.footerRow >= 0, `model width=${width} 底栏可见`);
		const modelFooter = model.lines[model.geometry.footerRow]!;
		const mClose = model.geometry.closeRange;
		if (width <= 5) assert.deepEqual(mClose, { start: 0, end: 0 }, `model width=${width} 不画关闭`);
		if (mClose.end > mClose.start) {
			assert.ok(mClose.start >= 0 && mClose.end <= width - 1, `model width=${width} 关闭热区不超列`);
			const visible = sliceColumns(modelFooter, mClose.start, mClose.end);
			assert.ok(pickerClose.has(visible), `model width=${width} 关闭热区对应完整文案：${JSON.stringify(visible)}`);
			assert.equal(visibleWidth(visible), mClose.end - mClose.start);
			for (let x = mClose.start; x < mClose.end; x += 1) {
				assert.deepEqual(hitTestModelPicker(x, model.geometry.footerRow, model.geometry), { kind: "close" });
			}
		}

		const thinking = buildThinkingPickerLayout({
			width,
			viewportRows: 2,
			levels,
			currentLevel: "off",
			activeIndex: 0,
			scrollOffset: 0,
			border: (t) => t,
		});
		for (const line of thinking.lines) assert.ok(visibleWidth(line) <= width, `thinking width=${width} 行不超列`);
		assert.ok(thinking.geometry.footerRow >= 0, `thinking width=${width} 底栏可见`);
		const thinkingFooter = thinking.lines[thinking.geometry.footerRow]!;
		const tClose = thinking.geometry.closeRange;
		if (width <= 5) assert.deepEqual(tClose, { start: 0, end: 0 }, `thinking width=${width} 不画关闭`);
		if (tClose.end > tClose.start) {
			assert.ok(tClose.start >= 0 && tClose.end <= width - 1, `thinking width=${width} 关闭热区不超列`);
			const visible = sliceColumns(thinkingFooter, tClose.start, tClose.end);
			assert.ok(pickerClose.has(visible), `thinking width=${width} 关闭热区对应完整文案：${JSON.stringify(visible)}`);
			assert.equal(visibleWidth(visible), tClose.end - tClose.start);
			for (let x = tClose.start; x < tClose.end; x += 1) {
				assert.deepEqual(hitTestThinkingPicker(x, thinking.geometry.footerRow, thinking.geometry), { kind: "close" });
			}
		}
	}

	// 报告的几个极窄案例：页脚不再出现被省略号截断却仍可点击的按钮。
	const file14 = buildPickerLayout({
		width: 14, viewportRows: 2, currentDir: "/w", query: "", items: [],
		activeIndex: 0, scrollOffset: 0, busy: false, border: (t) => t,
	});
	assert.ok(!strip(file14.lines[file14.geometry.footerRow]!).includes("…"));
	assert.ok(file14.geometry.buttonRanges.some((b) => b.action === "insert"));
	const file18 = buildPickerLayout({
		width: 18, viewportRows: 2, currentDir: "/w", query: "", items: [],
		activeIndex: 0, scrollOffset: 0, busy: false, border: (t) => t,
	});
	assert.ok(!strip(file18.lines[file18.geometry.footerRow]!).includes("…"));
	const model8 = buildModelPickerLayout({
		width: 8, viewportRows: 2, query: "", models, currentKey: "prov/m0",
		activeIndex: 0, scrollOffset: 0, busy: false, border: (t) => t,
	});
	assert.ok(!strip(model8.lines[model8.geometry.footerRow]!).includes("…"));
	const think8 = buildThinkingPickerLayout({
		width: 8, viewportRows: 2, levels, currentLevel: "off",
		activeIndex: 0, scrollOffset: 0, border: (t) => t,
	});
	assert.ok(!strip(think8.lines[think8.geometry.footerRow]!).includes("…"));
});
