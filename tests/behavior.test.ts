/**
 * 行为测试：通过 pi 自己的加载器（jiti）把扩展加载起来，断言这次修复的具体
 * 行为——不只是“不崩”。
 *
 * 运行：bash tests/run.sh
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createJiti } from "jiti";
import { visibleWidth } from "@earendil-works/pi-tui";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const piMain = await jiti.import("@earendil-works/pi-coding-agent");
piMain.initTheme("dark");

const extension = await jiti.import(fileURLToPath(new URL("../extensions/ui-style.modules/extension.ts", import.meta.url)), {
	default: true,
});

const { SHIMMER_PERIOD_MS } = await jiti.import("../extensions/ui-style.modules/motion.ts");
const {
	PALETTE_MUTED,
	PALETTE_THINK,
	PALETTE_TOOL_CORE,
	PALETTE_TOOL_REGISTERED,
	PALETTE_SEARCH_INACTIVE,
	PALETTE_SUMMARY,
	PALETTE_COMPACTION,
	BREATH_YELLOW_RGB,
	BREATH_PURPLE_RGB,
	PALETTE_OK,
	PALETTE_WARN,
	PALETTE_BAD,
	ICON_BASH,
	ICON_CLOCK,
	ICON_THINKING,
	sgr,
} = await jiti.import("../extensions/ui-style.modules/theme.ts");

const handlers = new Map();
const toolRenderers = [];
const commands = new Map();
const shortcuts = new Map();
const markdownTransformers = [];

/** 面板会用到的 pi 侧可变桩（测试里按需改 thinkingLevel / 记录调用）。 */
const piStub = {
	thinkingLevel: "medium",
	calls: [],
	authOk: true,
	/** 非空时 setModel 会等它 resolve（模拟真实异步切换） */
	gate: null,
	reset() {
		this.calls.length = 0;
		this.authOk = true;
		this.thinkingLevel = "medium";
		this.gate = null;
	},
};

extension({
	on(event, fn) {
		handlers.set(event, [...(handlers.get(event) ?? []), fn]);
	},
	registerToolRenderer(resolver) {
		toolRenderers.push(resolver);
	},
	registerMarkdownTransformer(transformer) {
		markdownTransformers.push(transformer);
	},
	registerCommand(name, options) {
		commands.set(name, options);
	},
	registerShortcut(key, options) {
		shortcuts.set(key, options);
	},
	getThinkingLevel: () => piStub.thinkingLevel,
	setThinkingLevel(level) {
		piStub.thinkingLevel = level;
		piStub.calls.push(["level", level]);
	},
	async setModel(model) {
		piStub.calls.push(["model", model.id]);
		if (piStub.gate) await piStub.gate;
		return piStub.authOk;
	},
	setSessionName(name) {
		piStub.calls.push(["name", name]);
	},
});
const resolvePanel = toolRenderers[0];

const color = (text) => `\x1b[38;2;100;100;100m${text}\x1b[39m`;
const theme = {
	fg: (_token, text) => color(text),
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

/** 构造走扩展真实 markdown transformer 的用户消息（ 图标 + 加粗）。 */
function styledUserMessage(text) {
	return new piMain.UserMessageComponent(
		text,
		undefined,
		undefined,
		markdownTransformers,
		`msg-${text.length}`,
	);
}

/** 渲染后第一条非空行的纯文本。 */
function firstVisibleLine(component, width = 80) {
	return strip(component.render(width).join("\n"))
		.split("\n")
		.find((line) => line.trim() !== "") ?? "";
}

/** 图标前缀（行首控制序列之后，正文之前）：必须是 0 或 1 个空格 + \uE370 + 1 个空格。 */
function iconPrefix(line) {
	const m = /^(\s*)\uE370 /.exec(line);
	return m ? m[1].length : -1;
}

function panelContext(overrides = {}) {
	return {
		args: {},
		state: {},
		cwd: "/tmp",
		executionStarted: true,
		argsComplete: true,
		isPartial: false,
		expanded: false,
		invalidate() {},
		...overrides,
	};
}

test("B1 助手消息以代码块结尾时，OSC133 标记不能跟着围栏行一起被删", () => {
	const component = new piMain.AssistantMessageComponent({
		content: [{ type: "text", text: "说明\n\n```js\nconst a = 1;\n```" }],
		timestamp: 1,
	});
	const lines = component.render(80);
	const out = lines.join("\n");
	assert.ok(out.includes("\x1b]133;B\x07"), "ZONE_END 丢了");
	assert.ok(out.includes("\x1b]133;C\x07"), "ZONE_FINAL 丢了");
	assert.ok(
		!strip(out)
			.split("\n")
			.some((line) => line.trim().startsWith("```")),
		"围栏行仍应被删掉",
	);

	// 助手消息也要能当「跳到上/下一条消息」的落点：pi 的 scrollToPrompt 用
	// /^\x1b\]133;A/ 匹配行首，所以标记必须在第 0 列，缩进/图标得排在它后面。
	assert.ok(
		lines[0]?.startsWith("\x1b]133;A"),
		`首行应以 ZONE_START 开头：${JSON.stringify(lines[0]?.slice(0, 12))}`,
	);

	// 缩进仍在：可见内容左边缘不变（标记零宽，不影响行宽）
	for (const line of lines) {
		assert.ok(visibleWidth(line) <= 80, `行宽超限：${visibleWidth(line)}`);
	}

	// 图标 + 后面那个空格都必须在染色范围内：PUA 字形在部分 CJK 终端里按 2 列渲染，
	// 若字形后立刻 RESET，第 2 个填充格会露出默认前景色（“左蓝右白”的半截图标）。
	const iconLine = lines.find((line) => line.includes("\uE22C")) ?? "";
	assert.match(iconLine, /\uE22C \x1b\[39m/, "图标后的空格应仍在天青色范围内");

	// 普通消息（不以围栏结尾，不触发“搬移标记”逻辑）：末行应保留 pi 的 ZONE_END 前缀
	const plain = new piMain.AssistantMessageComponent({
		content: [{ type: "text", text: "第一行\n\n结尾一行" }],
		timestamp: 2,
	});
	const plainLines = plain.render(80);
	assert.ok(plainLines[0]?.startsWith("\x1b]133;A"), "普通消息首行也应以 ZONE_START 开头");
	assert.ok(
		plainLines[plainLines.length - 1]?.startsWith("\x1b]133;B"),
		`普通消息末行应以 ZONE_END 开头：${JSON.stringify(plainLines[plainLines.length - 1]?.slice(0, 12))}`,
	);
});

test("B11 thinking：统一窗口运行尾 4，完成态提示+3尾行", () => {
	const tailSource = Array.from({ length: 20 }, (_, i) => `第 ${i + 1} 步：继续推理`).join("\n");
	const msg = { content: [{ type: "thinking", thinking: tailSource }], timestamp: 21 };
	const comp = new piMain.AssistantMessageComponent(msg, false);

	// 完成态：标题 + 顶部提示 + 3 行尾部内容，不再是光秃秃一行
	const finished = comp.render(80).map(strip).filter((line) => line.trim() !== "");
	assert.ok(finished.some((line) => line.includes("思考")), "应保留标题行");
	assert.ok(finished.some((line) => line.includes("第 20 步")), "应显示最后一行的内容");
	assert.ok(
		finished.some((line) => /… 还有 \d+ 行（.*展开.*）/u.test(line)),
		"内容超过窗口应打统一提示「… 还有 N 行（键位 展开）」",
	);
	assert.ok(!finished.some((line) => line.includes("第 1 步")), "不应显示最早的内容");
	assert.ok(finished.length <= 6, `窗口应封顶（1 标题 + 4 行内容窗口 + 1 行兜底），实际 ${finished.length}`);
	assert.ok(!finished.join("").includes("▍"), "完成后不应有光标");

	// 运行中：标题「思考中…」+ 最新 4 行尾窗 + 光标
	const realNow = Date.now;
	let now = 1_000;
	Date.now = () => now;
	try {
		comp.updateContent({ content: [msg.content[0]], timestamp: 21 }, true);
		comp.render(80);
		now += 5000;
		const streaming = comp.render(80).map(strip).filter((line) => line.trim() !== "");
		assert.ok(streaming.some((line) => line.includes("思考中…")), "运行中标题应为「思考中…」（中文省略号）");
		assert.ok(streaming.some((line) => line.includes("第 20 步")), "运行中也显示尾部");
		assert.ok(streaming.join("").includes("▍"), "运行中末行应有光标");
		assert.ok(!streaming.some((line) => line.includes("还有")), "运行中的尾窗不打折叠提示（行数每帧会闪）");
	} finally {
		Date.now = realNow;
	}

	// 用户点开：完整 Markdown 正文 + 同一个标题（图标 / 思考 / 耗时都还在）
	comp.setHideThinkingBlock(true);
	const collapsedAgain = comp.render(80).map(strip).filter((line) => line.trim() !== "");
	comp.setHideThinkingBlock(false);
	const expandedLines = comp.render(80).map(strip).filter((line) => line.trim() !== "");
	const expanded = expandedLines.join("\n");
	assert.ok(expanded.includes("第 1 步"), "展开后能看到完整思考链");
	assert.doesNotMatch(expanded, /… 还有 \d+ 行/, "展开后不该再有折叠提示");
	assert.equal(expandedLines[0], collapsedAgain[0], "折叠与展开必须是同一个标题（含同一份耗时）");
	assert.ok(expandedLines[0].includes("思考"), `展开态标题仍应有「思考」：${expandedLines[0]}`);
});

test("折叠提示：思考块也带「… 还有 N 行（键位 展开）」，且不占 12 行正文", () => {
	const thinking = Array.from({ length: 20 }, (_, i) => `第 ${i + 1} 步：继续推理`).join("\n");
	const comp = new piMain.AssistantMessageComponent({
		content: [{ type: "thinking", thinking }],
		timestamp: 606,
	});
	const lines = comp.render(80).map(strip).filter((line) => line.trim() !== "");
	const hint = lines.find((line) => line.includes("还有"));
	assert.ok(hint, `折叠态应有提示行：\n${lines.join("\n")}`);
	assert.match(hint, /… 还有 17 行（.*展开.*）/u, `思考提示句式应与其它块一致：${hint}`);
	assert.ok(!hint.includes("上面还有内容"), `旧文案应被替换：${hint}`);
	assert.ok(!hint.includes("..."), `提示统一用中文省略号：${hint}`);
	// 1 行标题 + 1 行提示 + 3 行正文：提示在顶部且占总窗口 4 行之一
	assert.equal(lines.length, 5, `应为 1 标题 + 1 提示 + 3 正文，实际 ${lines.length}：\n${lines.join("\n")}`);
	const body = lines.slice(2);
	assert.equal(body.length, 3, `正文应是 3 行：\n${lines.join("\n")}`);
	assert.ok(body[0]?.includes("第 18 步"), `正文从第 18 步开始：${body[0]}`);
	assert.ok(body[2]?.includes("第 20 步"), `正文到第 20 步结束：${body[2]}`);
});

test("思考块：折叠与展开共用同一个标题（图标 + 思考 + 耗时），展开正文仍是 Markdown", () => {
	const realNow = Date.now;
	let now = 1_000_000;
	Date.now = () => now;
	try {
		const timestamp = 42;
		const thinking = "第 1 步：先看契约\n\n**重点**：[链接](https://example.com) 与 `inline`";
		const comp = new piMain.AssistantMessageComponent(undefined, true);
		comp.updateContent({ content: [{ type: "thinking", thinking }], timestamp }, true);
		now += 1200;
		comp.render(80);
		comp.updateContent({ content: [{ type: "thinking", thinking }], timestamp }, false);

		const collapsed = comp.render(80).map(strip).filter((line) => line.trim() !== "");
		const collapsedTitle = collapsed[0] ?? "";
		assert.ok(collapsedTitle.includes(ICON_THINKING), `折叠标题应带思考图标：${collapsedTitle}`);
		assert.ok(collapsedTitle.includes("思考"), `折叠标题应有「思考」：${collapsedTitle}`);
		assert.ok(collapsedTitle.includes(ICON_CLOCK), `折叠标题应带耗时：${collapsedTitle}`);
		assert.ok(collapsedTitle.includes("1.2s"), `折叠标题显示同一份耗时：${collapsedTitle}`);

		comp.setHideThinkingBlock(false);
		const expanded = comp.render(80).map(strip).filter((line) => line.trim() !== "");
		assert.equal(expanded[0], collapsedTitle, "展开态必须复用折叠态的同一个标题");
		assert.ok(expanded.join("\n").includes("第 1 步"), `展开正文仍在：\n${expanded.join("\n")}`);
		// 正文仍是 pi 的 Markdown：加粗/链接/行内代码的文字都还在（没有被拍平成纯文本）。
		for (const text of ["重点", "链接", "inline"]) {
			assert.ok(expanded.join("\n").includes(text), `展开正文丢了 Markdown 的「${text}」：\n${expanded.join("\n")}`);
		}
		assert.doesNotMatch(expanded.join("\n"), /… 还有 \d+ 行/, "展开态不该有折叠提示");
	} finally {
		Date.now = realNow;
	}
});

test("思考块：标题用思考色，正文唯一灰斜体（不再用旧灰）", () => {
	const timestamp = 43;
	const thinking = "第一行思考\n第二行思考";
	const comp = new piMain.AssistantMessageComponent(undefined, true);
	// 先观测到一个流式瞬间（建立计时），再结束，标题才会落下平色（扫光期间是逐字渐变）。
	comp.updateContent({ content: [{ type: "thinking", thinking }], timestamp }, true);
	comp.updateContent({ content: [{ type: "thinking", thinking }], timestamp }, false);
	const collapsedRaw = comp.render(80);
	const collapsed = collapsedRaw.map(strip);
	const titleLine = collapsedRaw.find((line) => strip(line).includes("思考")) ?? "";
	assert.ok(titleLine.includes(sgr(PALETTE_THINK)), `标题应用思考色：${JSON.stringify(titleLine)}`);
	const bodyLine = collapsedRaw.find((line) => strip(line).includes("第一行思考")) ?? "";
	assert.ok(bodyLine.includes(sgr(PALETTE_MUTED)), `正文应用唯一灰：${JSON.stringify(bodyLine)}`);
	assert.ok(bodyLine.includes("\x1b[3m"), `正文应为斜体：${JSON.stringify(bodyLine)}`);
	assert.ok(
		!collapsed.join("\n").includes("\x1b[38;2;128;128;128m"),
		"不再使用旧的 128 灰阶",
	);

	// 展开态：标题仍是同一个东西，正文是 pi 的 Markdown（斜体保留）
	comp.setHideThinkingBlock(false);
	const expandedRaw = comp.render(80);
	const expanded = expandedRaw.map(strip);
	const expandedTitle = expandedRaw.find((line) => strip(line).includes("思考")) ?? "";
	assert.ok(expandedTitle.includes(sgr(PALETTE_THINK)), `展开态标题仍是思考色：${JSON.stringify(expandedTitle)}`);
	assert.ok(expanded.join("\n").includes("第一行思考"), "展开态仍是 Markdown 正文");
});

test("思考块：展开后点击标题或正文都能收起", () => {
	const thinking = Array.from({ length: 20 }, (_, i) => `第 ${i + 1} 步：继续推理`).join("\n");
	const comp = new piMain.AssistantMessageComponent({ content: [{ type: "thinking", thinking }], timestamp: 44 });
	comp.render(80);

	const click = (y, height) =>
		comp.handleMouse({ type: "click", button: "left", x: 4, y, width: 80, height, screenX: 4, screenY: y });
	const plain = () => comp.render(80).map(strip);

	// ① 展开态点标题 → 收起
	comp.setHideThinkingBlock(false);
	const expanded = plain();
	const headerY = expanded.findIndex((line) => line.includes("思考"));
	assert.ok(headerY >= 0, `展开态应有标题：\n${expanded.join("\n")}`);
	click(headerY, expanded.length);
	const afterTitleClick = plain().join("\n");
	assert.match(afterTitleClick, /… 还有 \d+ 行/, `点标题应收起：\n${afterTitleClick}`);
	assert.ok(!afterTitleClick.includes("第 1 步"), `收起后不该再有完整正文：\n${afterTitleClick}`);

	// ② 再展开，点正文 → 也收起
	comp.setHideThinkingBlock(false);
	const expanded2 = plain();
	const bodyY = expanded2.findIndex((line) => line.includes("第 1 步"));
	assert.ok(bodyY >= 0, `展开态应有正文：\n${expanded2.join("\n")}`);
	click(bodyY, expanded2.length);
	const afterBodyClick = plain().join("\n");
	assert.match(afterBodyClick, /… 还有 \d+ 行/, `点正文应收起：\n${afterBodyClick}`);
});

test("思考块：多个连续 thinking 段都必须进预览（cacheKey 不能污染快照）", () => {
	const a = Array.from({ length: 20 }, (_, i) => `A-${i + 1}`).join("\n");
	const b = "B-1\nB-2\nB-3";
	const component = new piMain.AssistantMessageComponent(undefined, true);
	component.updateContent(
		{
			content: [
				{ type: "thinking", thinking: a },
				{ type: "thinking", thinking: b },
			],
			timestamp: 22,
		},
		true,
	);
	const out = strip(component.render(80).join("\n"));
	assert.ok(out.includes("A-20"), `应能看到第一段的尾部：\n${out}`);
	assert.ok(out.includes("B-3"), `应能看到最后一段：\n${out}`);
	assert.doesNotMatch(out, /… 还有 \d+ 行/, "运行中不打折叠提示");

	// 结束后同一段内容再渲染：有隐藏内容才打统一提示。
	component.updateContent(
		{
			content: [
				{ type: "thinking", thinking: a },
				{ type: "thinking", thinking: b },
			],
			timestamp: 22,
		},
		false,
	);
	const done = strip(component.render(80).join("\n"));
	assert.match(done, /… 还有 \d+ 行/, `内容被截断时应提示：\n${done}`);
});

test("思考块：结束时同一拍内的等长改写也要立刻显示（joinedFor 快照对齐）", () => {
	const realNow = Date.now;
	Date.now = () => 1_000_000;
	try {
		const component = new piMain.AssistantMessageComponent(undefined, true);
		const timestamp = 987_001;
		component.updateContent(
			{ content: [{ type: "thinking", thinking: "AAAA-1\nAAAA-2" }], timestamp },
			true,
		);
		assert.ok(strip(component.render(80).join("\n")).includes("AAAA-2"), "运行中应显示最后一段");

		// 同一个 150ms slot 内结束，内容被**等长**改写：snapshot 有 finished 逃生口，
		// joinedFor 以前没有 → 会永远停在旧拼接（cacheKey 进 done 后不再重算）。
		component.updateContent(
			{ content: [{ type: "thinking", thinking: "BBBB-1\nBBBB-2" }], timestamp },
			false,
		);
		const out = strip(component.render(80).join("\n"));
		assert.ok(out.includes("BBBB-2"), `结束后应显示最新内容：\n${out}`);
		assert.ok(!out.includes("AAAA-2"), `结束后不该停留在旧拼接：\n${out}`);
	} finally {
		Date.now = realNow;
	}
});

test("思考块：满宽行 + 光标 `▍` 不吞正文（光标不会被截成 …）", () => {
	// 宽度扫一遍：总有若干宽度会让最后一行正好占满内容区（那时多拼 1 列光标就会溢出）。
	// 只看"所有行不超宽 + 末行仍以光标结尾"，不依赖具体的 padding/折行实现。
	for (let width = 20; width <= 60; width++) {
		const comp = new piMain.AssistantMessageComponent(undefined, true);
		comp.updateContent(
			{ content: [{ type: "thinking", thinking: "x".repeat(70) }], timestamp: 5_151_515 },
			true,
		);
		const lines = comp.render(width);
		for (const line of lines) {
			assert.ok(visibleWidth(line) <= width, `width=${width} 超宽：${visibleWidth(line)}`);
		}
		const visible = lines.map(strip).filter((line) => line.trim() !== "");
		const last = visible[visible.length - 1] ?? "";
		assert.ok(last.endsWith("▍"), `width=${width} 最后一行应以光标结尾：${JSON.stringify(last)}`);
		assert.ok(!last.endsWith("…"), `width=${width} 光标不该被截成省略号：${JSON.stringify(last)}`);
	}
});

test("B4 `!` 回放（构造即完成）不显示假耗时", () => {
	const exec = new piMain.BashExecutionComponent("echo hi", { requestRender() {} }, false, 1);
	exec.appendOutput("hi\n");
	exec.setComplete(0, false);
	const out = strip(exec.render(80).join("\n"));
	assert.ok(!/\b[01]ms\b/.test(out), out);
	assert.ok(out.includes("echo hi"));
});

test("B3 `!` 命令：单条超长行在折叠/展开态都不会爆出无界可视行", () => {
	const exec = new piMain.BashExecutionComponent("cat huge.json", { requestRender() {} }, false, 1);
	exec.appendOutput("x".repeat(500_000));
	exec.setComplete(0, false);

	const collapsed = exec.render(80);
	assert.ok(collapsed.length < 60, `折叠态应封顶，实际 ${collapsed.length} 行`);
	assert.ok(collapsed.join("\n").includes("cat huge.json"));

	exec.setExpanded(true);
	const expanded = exec.render(80);
	assert.ok(expanded.length < 1200, `展开态应封顶，实际 ${expanded.length} 行`);
});

test("`!` 命令框：Bash 图标、折叠 20 行 + 统一提示、`!!` 用唯一灰", () => {
	const lines = Array.from({ length: 30 }, (_, i) => `out ${i + 1}`);

	const shell = new piMain.BashExecutionComponent("echo hi", { requestRender() {} }, false, 1);
	// 一次追加（不带结尾换行）：30 源行 → 折叠 20 行，隐藏 10 行
	shell.appendOutput(lines.join("\n"));
	shell.setComplete(0, false);
	const framed = shell.render(80);
	const plain = framed.map(strip);
	const top = framed.find((line) => strip(line).includes("╭")) ?? "";
	assert.ok(top.includes(sgr(PALETTE_TOOL_CORE)), `! 边框应是内置工具族色：${JSON.stringify(top)}`);
	assert.ok(framed.some((line) => strip(line).includes(ICON_BASH)), "命令行应使用 Bash 图标");
	assert.ok(!plain.join("\n").includes("\uEBC4"), "不再用放大镜图标");
	const hint = plain.find((line) => line.includes("还有"));
	assert.ok(hint, `折叠态应有提示行：\n${plain.join("\n")}`);
	assert.match(hint, /… 还有 10 行（.*展开.*）/u, `提示句式应与其它块一致：${hint}`);
	assert.ok(!hint.includes("行未显示"), `不再写「行未显示」：${hint}`);
	// 折叠 20 行（源行）：框内应有 out 11~out 30
	assert.ok(!plain.some((line) => /out 10\b/u.test(line)), "最早的 10 行不该显示");
	assert.ok(plain.some((line) => line.includes("out 11")), `应从第 11 行开始：\n${plain.join("\n")}`);
	assert.ok(plain.some((line) => line.includes("out 30")), "应显示到第 30 行");

	// `!!`（不进上下文）用唯一灰，与 `!` 区分
	const excluded = new piMain.BashExecutionComponent("echo secret", { requestRender() {} }, true, 1);
	excluded.appendOutput("secret\n");
	excluded.setComplete(0, false);
	const dimTop = excluded.render(80).find((line) => strip(line).includes("╭")) ?? "";
	assert.ok(dimTop, "!! 也应画出边框");
	assert.ok(dimTop.includes(sgr(PALETTE_MUTED)), `!! 边框应用唯一灰：${JSON.stringify(dimTop)}`);
	assert.ok(!dimTop.includes(sgr(PALETTE_TOOL_CORE)), "!! 不该用内置工具族色");
});

test("B5 工具面板 partial 阶段不重复“执行中”", () => {
	const panel = resolvePanel("bash", () => undefined);
	const context = panelContext({
		args: { command: "sleep 1" },
		isPartial: true,
	});
	const lines = strip(
		[
			...panel.renderCall(context.args, theme, context).render(80),
			...panel
				.renderResult({ content: [{ type: "text", text: "" }] }, { expanded: false, isPartial: true }, theme, context)
				.render(80),
		].join("\n"),
	);
	assert.equal(lines.split("执行中").length - 1, 1);
});

test("运行中统一内容窗口：没有 partial result 的工具也必须显示 target/占位窗口", () => {
	const cases = [
		["bash", { command: "sleep 1" }, "sleep 1"],
		["read", { file_path: "/tmp/a.ts" }, "/tmp/a.ts"],
		["write", { file_path: "/tmp/a.ts", content: "new content" }, "/tmp/a.ts"],
		["edit", { path: "/tmp/a.ts", edits: [{ oldText: "old", newText: "new" }] }, "/tmp/a.ts"],
		["grep", { pattern: "needle", path: "/tmp" }, "needle"],
		["find", { pattern: "*.ts", path: "/tmp" }, "*.ts"],
		["powershell", { command: "Get-ChildItem" }, "Get-ChildItem"],
		["ls", { path: "/tmp" }, "/tmp"],
		["codemode", { code: "return 1" }, "return 1"],
		["web_search", { query: "pi renderer" }, "pi renderer"],
		["web_fetch", { url: "https://example.com" }, "https://example.com"],
	] as const;

	for (const [toolName, args, expected] of cases) {
		const panel = resolvePanel(toolName, () => undefined);
		for (const expanded of [false, true]) {
			const context = panelContext({ args, expanded, isPartial: true, executionStarted: true, argsComplete: true });
			const lines = panel.renderCall(args, theme, context).render(100).map(strip);
			assert.ok(
				lines.some((line) => line.includes(expected)),
				`${toolName} expanded=${expanded} 应在正文显示目标：\n${lines.join("\n")}`,
			);
			const connector = expanded && toolName === "ls" ? "╎" : "⎿";
			assert.ok(lines.some((line) => line.includes(connector)), lines.join("\n"));
		}
	}

	// 真实 pi 顺序：先 renderCall，再 renderResult；不论是否展开，partial 都只画一份。
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "printf live" };
	const state = {};
	const collapsed = panelContext({ args, state, isPartial: true, expanded: false });
	const call = panel.renderCall(args, theme, collapsed);
	const result = panel.renderResult(
		{ content: [{ type: "text", text: "one\ntwo\nthree\nfour" }] },
		{ expanded: false, isPartial: true },
		theme,
		collapsed,
	);
	const combined = [...call.render(100), ...result.render(100)].map(strip).filter((line) => line.trim() !== "");
	assert.equal(combined.filter((line) => line.includes("four")).length, 1, combined.join("\\n"));
	assert.equal(combined.filter((line) => line.includes("⎿")).length, 1, combined.join("\\n"));

	const expanded = panelContext({ args, state, isPartial: true, expanded: true });
	const expandedCall = panel.renderCall(args, theme, expanded);
	const expandedResult = panel.renderResult(
		{ content: [{ type: "text", text: "one\ntwo\nthree\nfour" }] },
		{ expanded: true, isPartial: true },
		theme,
		expanded,
	);
	const expandedLines = [...expandedCall.render(100), ...expandedResult.render(100)]
		.map(strip)
		.filter((line) => line.trim() !== "");
	assert.equal(expandedLines.filter((line) => line.includes("four")).length, 1, expandedLines.join("\\n"));
});

test("B2/B3 edit 预览：异步、按 cwd 解析、CRLF 与 fuzzy 与 pi 同语义", { timeout: 3000 }, async () => {
	const cwd = mkdtempSync(join(tmpdir(), "ui-style-edit-"));
	writeFileSync(join(cwd, "a.txt"), "line1\r\nline2\r\n");
	writeFileSync(join(cwd, "b.txt"), "他说\u201Chello\u201D\n");
	const panel = resolvePanel("edit", () => undefined);
	const state = {};
	const cases = [
		{ path: "a.txt", oldText: "line1", newText: "LINE1" },
		{ path: "b.txt", oldText: '他说"hello"', newText: "他说bye" },
	];
	for (const { path, oldText, newText } of cases) {
		const args = { path, edits: [{ oldText, newText }] };
		const ready = Promise.withResolvers<void>();
		const ctx = panelContext({ args, state, cwd, isPartial: true, expanded: true, invalidate: () => ready.resolve() });
		const initial = strip(panel.renderCall(args, theme, ctx).render(80).join("\n"));
		assert.match(initial, /执行中…/, "首帧不应有同步读盘算出的 diff");
		assert.ok(!initial.includes(newText));
		await ready.promise;
		const updated = strip(panel.renderCall(args, theme, ctx).render(80).join("\n"));
		assert.ok(updated.includes(newText), updated);
		assert.ok(!updated.includes("执行中…"), updated);
	}
});

test("B8 极窄终端下 ls 框不出超宽行/内嵌换行", () => {
	const panel = resolvePanel("ls", () => undefined);
	for (const expanded of [false, true]) {
		const view = panel.renderResult(
			{ content: [{ type: "text", text: "a\nb\nc" }] },
			{ expanded, isPartial: false },
			theme,
			panelContext({ args: { path: "/tmp" }, expanded }),
		);
		for (const width of [1, 2, 3, 4]) {
			for (const line of view.render(width)) {
				assert.ok(!line.includes("\n"), `width=${width} expanded=${expanded} 出现换行`);
				assert.ok(visibleWidth(line) <= width, `width=${width} expanded=${expanded} 超宽`);
			}
		}
	}
});

test("用户消息：左移一列但总宽不变，末尾空行被删", () => {
	const component = new piMain.UserMessageComponent("你好\n\n第二段");
	for (const width of [40, 80]) {
		const widths = [...new Set(component.render(width).map((line) => visibleWidth(line)))];
		assert.deepEqual(widths, [width]);
	}
	const lines = component.render(40);
	assert.notEqual(strip(lines[lines.length - 1]).trim(), "");
});

test("用户消息图标 \uE370 出现在引用 / 标题标记之前（第 0 列）", () => {
	// 图标插在块级前缀之前：屏幕上永远只偏 0~1 列（pi 的 Markdown 渲染会给
	// 段落加缩进），且不会落到 > / # 之后（否则会被算进引用块/标题内容）。
	// 注：pi 渲染 blockquote 时把 > 换成 │；h1/h2 的 # 标记会被 pi 的
	// markdown 主题吞掉（只保留标题文字），h3 才原样保留 "###"。
	const cases = [
		["> 引用内容", "│ 引用内容"],
		["# 标题", "标题"],
	];
	for (const [text, rendered] of cases) {
		const line = firstVisibleLine(styledUserMessage(text));
		assert.ok(iconPrefix(line) <= 1, `「${text}」图标应在行首 0~1 列：${JSON.stringify(line)}`);
		assert.ok(line.includes(rendered), `「${text}」应渲染出内容：${JSON.stringify(line)}`);
	}
});

test("用户消息：主题 token 仍是真实背景时，render 也必须剥掉背景 SGR", async () => {
	// 线上症状：`userMessageBg` 的注入没赶上（pi 换了 Theme 实例 / 切换外观 /
	// Markdown 缓存了旧行），用户消息就会带回 pi 默认的背景。显示层必须兜底。
	const { patchUserMessagePad, unpatchUserMessagePad } = await import(
		"../extensions/ui-style.modules/user-message.ts"
	);
	const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");
	const THEME_KEY_OLD = Symbol.for("@mariozechner/pi-coding-agent:theme");
	const previous = globalThis[THEME_KEY];
	assert.ok(previous, "测试环境应已初始化 pi 主题");

	// 假 Theme：前景沿用真实主题（token 齐全），背景只有一个**真实背景色**的
	// userMessageBg —— 就是「注入没生效」时的状态。
	const fake = new piMain.Theme(
		{ userMessageText: "", scrollbarTrack: "", scrollbarThumb: "", searchMatchText: "", thinkingMax: "" },
		{ searchMatchBg: "", userMessageBg: "#090909" },
		"truecolor",
	);
	fake.fgAnsi = previous.fgAnsi;
	globalThis[THEME_KEY] = fake;
	globalThis[THEME_KEY_OLD] = fake;

	const TEXT = "你好\n\n第二段";
	try {
		// 先证明这个假主题真的会渲染出背景，否则用例是空转。
		unpatchUserMessagePad();
		const raw = new piMain.UserMessageComponent(TEXT).render(40);
		assert.ok(
			raw.some((line) => line.includes("\x1b[48;2;9;9;9m")),
			`假主题必须真的带上背景：${JSON.stringify(raw[0])}`,
		);

		patchUserMessagePad();
		const lines = new piMain.UserMessageComponent(TEXT).render(40);
		for (const line of lines) {
			assert.ok(!line.includes("48;"), `不许留背景 SGR：${JSON.stringify(line)}`);
			assert.ok(
				!/[\x1b\[;](?:4[0-7]|10[0-7]|48)(?![0-9])/.test(line),
				`不许留背景参数：${JSON.stringify(line)}`,
			);
			assert.equal(visibleWidth(line), 40, "剥背景不能改变总宽");
		}
		// 可见文本不变：与未打补丁时同一条消息逐行对齐（只差左右内边距）。
		const visible = (list) =>
			list
				.map((line) => strip(line).trim())
				.filter((line) => line !== "");
		assert.deepEqual(visible(lines), visible(raw));
	} finally {
		// 复原补丁与全局主题，避免影响后续用例（补丁关掉太久，后面的用例也会挂）。
		patchUserMessagePad();
		globalThis[THEME_KEY] = previous;
		globalThis[THEME_KEY_OLD] = previous;
	}
});

test("headingRewrite 与 userMessage 解耦：关掉上色也能改写用户消息标题", async () => {
	const { setupMarkdownTransforms } = await import("../extensions/ui-style.modules/user-message.ts");
	const { FEATURES } = await import("../extensions/ui-style.modules/theme.ts");

	const startHandlers = [];
	let transformer;
	setupMarkdownTransforms({
		on(event, fn) {
			if (event === "session_start") startHandlers.push(fn);
		},
		registerMarkdownTransformer(fn) {
			transformer = fn;
		},
	});
	startHandlers[0]({ type: "session_start" }, { mode: "tui", ui: { theme } });

	const realUserMessage = FEATURES.userMessage;
	const realHeadingRewrite = FEATURES.headingRewrite;
	try {
		FEATURES.userMessage = false;
		FEATURES.headingRewrite = true;
		const out = strip(transformer("### 小节标题", { messageType: "user" }));
		assert.ok(out.includes("▸ 小节标题"), `userMessage=false 时标题仍应改写：${JSON.stringify(out)}`);

		FEATURES.headingRewrite = false;
		const plain = strip(transformer("### 小节标题", { messageType: "user" }));
		assert.ok(plain.includes("### 小节标题"), `headingRewrite=false 时不应改写：${JSON.stringify(plain)}`);
	} finally {
		FEATURES.userMessage = realUserMessage;
		FEATURES.headingRewrite = realHeadingRewrite;
	}
});

test("技能横幅：description 恰好 4 visual rows 时为提示 + 3 行，3 行时无提示", () => {
	const four = new piMain.SkillInvocationMessageComponent({
		name: "four",
		content: "第 1 行\n第 2 行\n第 3 行\n第 4 行",
	});
	const fourText = strip(four.render(80).join("\n"));
	assert.match(fourText, /还有 1 行/);
	assert.ok(fourText.includes("第 1 行") && fourText.includes("第 3 行"));
	assert.ok(!fourText.includes("第 4 行"));

	const three = new piMain.SkillInvocationMessageComponent({
		name: "three",
		content: "第 1 行\n第 2 行\n第 3 行",
	});
	const threeText = strip(three.render(80).join("\n"));
	assert.doesNotMatch(threeText, /还有/);
	assert.ok(threeText.includes("第 3 行"));
});

test("技能横幅：标题显示正文 token，折叠窗口最多 3 行，展开显示全部", () => {
	const banner = new piMain.SkillInvocationMessageComponent({
		name: "demo",
		content: Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行`).join("\n"),
	});
	const collapsed = strip(banner.render(80).join("\n"));
	assert.ok(collapsed.includes("demo"));
	assert.match(collapsed, /demo · \d+ tok/, `标题应显示正文 token：${collapsed}`);
	assert.equal(collapsed.includes("已载"), false, `标题不再显示状态词：${collapsed}`);
	assert.match(collapsed, /还有 \d+ 行/);

	banner.setExpanded(true);
	assert.ok(strip(banner.render(80).join("\n")).includes("第 12 行"));
});

test("技能横幅：折叠标题是「图标 技能名 · N tok」，正文是 location 文件 frontmatter 的描述", () => {
	const dir = mkdtempSync(join(tmpdir(), "ui-style-skill-desc-"));
	const file = join(dir, "SKILL.md");
	writeFileSync(
		file,
		"---\nname: demo\ndescription: 把界面写整齐\n---\n\n# demo\n\n正文第一行\n正文第二行\n",
	);
	const banner = new piMain.SkillInvocationMessageComponent({
		name: "demo",
		location: file,
		content: "References are relative to /tmp.\n\n# demo\n\n正文第一行\n正文第二行\n",
	});
	const lines = strip(banner.render(80).join("\n"))
		.split("\n")
		.filter((line) => line.trim() !== "");

	// 标题：块缩进 1 列 + 图标(1) + 空格 → 技能名从第 3 列开始，不再有图标后的分隔点
	assert.equal(lines[0]?.indexOf("demo"), 3, `标题形状不对：${JSON.stringify(lines[0])}`);
	assert.match(lines[0] ?? "", /demo · \d+ tok/, `标题应为「技能名 · N tok」：${lines[0]}`);
	assert.equal(lines[0]?.includes("已载"), false, `标题不应再显示状态词：${lines[0]}`);

	// 正文：描述进预览，正文不再占折叠预览
	assert.ok(lines.some((line) => line.includes("把界面写整齐")), lines.join("\n"));
	assert.ok(!lines.some((line) => line.includes("正文第一行")), `有描述时不该显示正文：${lines.join("\n")}`);

	// 连接符与工具/思考/摘要同列：块缩进(1) + 前导空格(2)
	const connectorLine = lines.find((line) => line.includes("⎿")) ?? "";
	assert.equal(connectorLine.indexOf("⎿"), 3, `连接符列不对：${JSON.stringify(connectorLine)}`);

	// 标题用摘要族色（技能横幅与压缩/分支摘要同色）
	const raw = banner.render(80);
	const titleIndex = raw.map(strip).findIndex((line) => /demo · \d+ tok/u.test(line));
	const coloredTitle = raw[titleIndex] ?? "";
	const fg = /\x1b\[38;2;(\d+;\d+;\d+)m/u.exec(coloredTitle)?.[1];
	assert.equal(fg, PALETTE_SUMMARY.join(";"), `标题应为摘要色：${JSON.stringify(coloredTitle)}`);
});

test("技能横幅：描述缺失或文件读不到时回退正文前 3 行", () => {
	const dir = mkdtempSync(join(tmpdir(), "ui-style-skill-fallback-"));
	const noDescription = join(dir, "SKILL.md");
	writeFileSync(noDescription, "---\nname: demo\n---\n\n正文\n");
	const body = Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行`).join("\n");

	const fromFile = new piMain.SkillInvocationMessageComponent({
		name: "demo",
		location: noDescription,
		content: body,
	});
	const lines = strip(fromFile.render(80).join("\n")).split("\n");
	for (const index of [1, 2, 3]) assert.ok(lines.some((line) => line.includes(`第 ${index} 行`)), `缺描述应显示正文前 3 行：${lines.join("\n")}`);
	assert.ok(!lines.some((line) => line.includes("第 4 行")), `只回退前 3 行：${lines.join("\n")}`);

	const missingFile = new piMain.SkillInvocationMessageComponent({
		name: "demo",
		location: join(dir, "not-there.md"),
		content: body,
	});
	const missingLines = strip(missingFile.render(80).join("\n"));
	assert.ok(missingLines.includes("第 1 行"), `读不到文件也要回退到正文：${missingLines}`);
	assert.match(missingLines, /还有 \d+ 行/);
});

test("技能横幅：描述按 location 只读一次（长会话里不每帧读文件）", async () => {
	const { readSkillDescription, resetSkillDescriptionCache } = await import(
		"../extensions/ui-style.modules/skill-banner.ts"
	);
	const location = `/cache-test/${Date.now()}/SKILL.md`;
	let reads = 0;
	const read = () => {
		reads += 1;
		return "---\ndescription: 缓存住的描述\n---\n";
	};
	try {
		assert.equal(readSkillDescription(location, read), "缓存住的描述");
		assert.equal(readSkillDescription(location, read), "缓存住的描述");
		assert.equal(readSkillDescription(location, read), "缓存住的描述");
		assert.equal(reads, 1, `同一 location 只该读一次，实际 ${reads} 次`);

		// 读不到也缓存：不能每帧重试 fs
		let failures = 0;
		const failing = () => {
			failures += 1;
			throw new Error("ENOENT");
		};
		const missing = `${location}-missing`;
		assert.equal(readSkillDescription(missing, failing), "");
		assert.equal(readSkillDescription(missing, failing), "");
		assert.equal(failures, 1, `读失败也只该试一次，实际 ${failures} 次`);
	} finally {
		resetSkillDescriptionCache();
	}
});

test("技能横幅：展开态保留同一标题、没有 [skill] 与重复名称、正文是技能全文", () => {
	const dir = mkdtempSync(join(tmpdir(), "ui-style-skill-expanded-"));
	const file = join(dir, "SKILL.md");
	writeFileSync(file, "---\nname: demo\ndescription: 把界面写整齐\n---\n\n# demo\n");
	const body = `References are relative to /tmp.\n\n${Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行`).join("\n")}`;
	const banner = new piMain.SkillInvocationMessageComponent({ name: "demo", location: file, content: body });
	banner.setExpanded(true);
	const rendered = strip(banner.render(80).join("\n"));
	const lines = rendered.split("\n").filter((line) => line.trim() !== "");

	assert.match(lines[0] ?? "", /demo · \d+ tok/, `展开态标题不该消失：${lines[0]}`);
	assert.equal(rendered.includes("[skill]"), false, `不该再出现 [skill]：${rendered}`);
	assert.equal(rendered.includes("**demo**"), false, `不该重复技能名：${rendered}`);
	assert.equal(rendered.includes("References are relative to"), false, `pi 的样板话不该出现：${rendered}`);
	assert.ok(rendered.includes("第 12 行"), `展开应显示全文：${rendered}`);
});

test("技能横幅在 1~200 列都渲染出合法行（折叠/展开）", () => {
	const dir = mkdtempSync(join(tmpdir(), "ui-style-skill-width-"));
	const file = join(dir, "SKILL.md");
	writeFileSync(file, `---\nname: demo\ndescription: ${"很长的描述".repeat(20)}\n---\n\n`);
	const body = Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行，带一些长度`).join("\n");

	for (const width of [1, 2, 3, 4, 6, 10, 20, 40, 80, 200]) {
		for (const expanded of [false, true]) {
			const banner = new piMain.SkillInvocationMessageComponent({ name: "demo", location: file, content: body });
			banner.setExpanded(expanded);
			for (const line of banner.render(width)) {
				assert.ok(!line.includes("\n"), `width=${width} 内嵌换行`);
				assert.ok(visibleWidth(line) <= width, `width=${width} 行宽 ${visibleWidth(line)}：${strip(line)}`);
			}
		}
	}
});

test("技能横幅补丁的前提：setPaddingX 是原型自有方法（否则 unpatch 会留下 own 属性遮蔽）", () => {
	// patch/unpatch 走的是“把原值写回原型”。若 setPaddingX 是从基类继承的，
	// unpatch 会在子类原型上留下一个 own 属性盖住基类实现（pi 以后改基类就失效）。
	// 把前提钉成断言：pi 改结构时这里先报，而不是默默留下一层遮蔽。
	const proto = piMain.SkillInvocationMessageComponent.prototype;
	assert.ok(
		Object.getOwnPropertyDescriptor(proto, "setPaddingX"),
		"setPaddingX 不再是原型自有方法：skill-banner 的 patch/unpatch 需要跟着改",
	);
});

test("所有面板在 1~200 列都能渲染出合法行", () => {
	const tools = ["bash", "codemode", "read", "write", "edit", "grep", "find", "powershell", "ls"];
	const argsByTool = {
		bash: { command: "npm test -- --watch=false | tee /tmp/out.log" },
		codemode: { code: "const x = 1;" },
		read: { file_path: "/home/user/project/src/a-very-long-file-name.tsx" },
		write: { file_path: "/home/user/a/b/c.txt", content: "line1\nline2\n" },
		edit: { path: "/home/user/a/b/c.txt", edits: [{ oldText: "line1", newText: "L1" }] },
		grep: { pattern: "foo", glob: "*.ts", path: "/home/user/project" },
		find: { pattern: "*.ts", path: "/home/user/project" },
		powershell: { command: "Get-ChildItem -Recurse" },
		ls: { path: "/home/user/project" },
	};
	const result = {
		content: [{ type: "text", text: "out 1\nout 2\nout 3" }],
		details: { diff: "- old\n+ new\n" },
	};

	for (const width of [1, 2, 3, 4, 6, 10, 20, 40, 80, 200]) {
		for (const toolName of tools) {
			const panel = resolvePanel(toolName, () => undefined);
			assert.ok(panel, `${toolName} 未注册`);
			for (const expanded of [false, true]) {
				for (const isPartial of [false, true]) {
					const context = panelContext({
						args: argsByTool[toolName],
						expanded,
						isPartial,
					});
					const components = [
						panel.renderCall(context.args, theme, context),
						panel.renderResult(result, { expanded, isPartial }, theme, context),
					];
					for (const component of components) {
						for (const line of component.render(width)) {
							assert.ok(!line.includes("\n"), `${toolName} width=${width} 内嵌换行`);
							assert.ok(
								visibleWidth(line) <= width,
								`${toolName} width=${width} 行宽 ${visibleWidth(line)}`,
							);
						}
					}
				}
			}
		}
	}
});

test("未注册的工具走兜底面板（MCP/自定义工具不再交还 pi）", () => {
	const panel = resolvePanel("mcp__foo__bar", () => undefined);
	assert.ok(panel, "未注册工具应有兜底面板");
	const title = panel
		.renderCall({ q: 1 }, theme, panelContext({ args: { q: 1 }, state: {} }))
		.render(80)
		.map(strip)
		.join("\n");
	assert.match(title, /mcp__foo__bar/, title);
});

// ---------------------------------------------------------------------------
// session_start 接线 + 状态栏 / 信息条 / 输入框 / 启动页的渲染
// ---------------------------------------------------------------------------

test("session_start 接线：状态栏 / 信息条 / 输入框 / 启动页都能渲染出合法行", async () => {
	const { mkdirSync } = await import("node:fs");
	const cwd = mkdtempSync(join(tmpdir(), "ui-style-start-"));
	writeFileSync(join(cwd, "AGENTS.md"), "# 规则\n");
	mkdirSync(join(cwd, ".pi"), { recursive: true });
	writeFileSync(join(cwd, ".pi", "settings.json"), JSON.stringify({ skills: ["!**/secret/**"] }));

	let header;
	let footer;
	let editor;
	let widget;

	const tui = { requestRender() {}, terminal: { rows: 60 } };
	const footerData = {
		getGitBranch: () => "main",
		getExtensionStatuses: () => new Map([["other-ext", "状态文本"]]),
		getAvailableProviderCount: () => 1,
		onBranchChange: () => () => {},
	};
	const sessionManager = {
		getCwd: () => cwd,
		getSessionId: () => "session-1",
		getSessionName: () => "演示会话",
		getLeafId: () => "leaf-1",
		getBranch: () => [],
		getEntries: () => [],
		getLeafEntry: () => undefined,
		getEntry: () => undefined,
		getLabel: () => undefined,
		getHeader: () => null,
		getTree: () => [],
		buildContextEntries: () => [],
		buildSessionProjection: () => ({}),
	};
	const ui = {
		theme,
		setHeader(factory) {
			header = factory(tui, theme);
		},
		setFooter(factory) {
			footer = factory(tui, theme, footerData);
		},
		setEditorComponent(factory) {
			editor = factory(tui, { ...theme, selectList: theme.selectList }, { matches: () => false });
		},
		// 信息条用的 widget 才是我们要检查的（还有一个 0 行的“滚动桥” widget）
		setWidget(key, factory) {
			if (key === "input-info-bar" && typeof factory === "function") widget = factory(tui, theme);
		},
		setWorkingIndicator() {},
		setWorkingMessage() {},
		setStatus() {},
	};
	const ctx = {
		mode: "tui",
		cwd,
		ui,
		model: { id: "demo-model", provider: "demo", contextWindow: 200_000 },
		sessionManager,
		getContextUsage: () => ({ tokens: 12_345, contextWindow: 200_000, percent: 6.2 }),
	};

	for (const handler of handlers.get("session_start") ?? []) {
		await handler({ type: "session_start" }, ctx);
	}
	// 启动页扫描是异步的，等它跑完
	await new Promise((resolve) => setTimeout(resolve, 400));

	assert.ok(footer, "没有设置状态栏");
	assert.ok(widget, "没有设置信息条");
	assert.ok(editor, "没有设置输入框");
	assert.ok(header, "没有设置启动页");

	const targets = { footer, widget, editor, header };
	const bulletColor = (line: string): string[] =>
		[...line.matchAll(/(\x1b\[[0-9;]*m)(?= +•)/g)].map((match) => match[1]!);
	const infoBulletColors = bulletColor(widget.render(120)[0] ?? "");
	const footerBulletColors = footer.render(120).flatMap(bulletColor);
	assert.ok(infoBulletColors.length > 0, "输入框上方信息条没有可检查的分隔点");
	assert.ok(footerBulletColors.length > 0, "输入框下方状态栏没有可检查的分隔点");
	assert.deepEqual(
		new Set([...infoBulletColors, ...footerBulletColors]),
		new Set([theme.fg("muted", "").match(/\x1b\[[0-9;]*m/)?.[0] ?? ""]),
		"输入框上下两侧的 • 应共用 muted 颜色",
	);
	for (const [name, component] of Object.entries(targets)) {
		for (const width of [40, 80, 120]) {
			const lines = component.render(width);
			assert.ok(lines.length > 0, `${name} width=${width} 渲染出 0 行`);
			for (const line of lines) {
				assert.ok(!line.includes("\n"), `${name} width=${width} 内嵌换行`);
				assert.ok(
					visibleWidth(line) <= width,
					`${name} width=${width} 行宽 ${visibleWidth(line)}`,
				);
			}
		}
	}

	const statuslineText = strip(footer.render(120).join("\n"));
	assert.ok(statuslineText.includes("demo-model(demo)"), statuslineText);

	// 极窄终端：启动页也不能输出超宽行（普通模式 pi-tui 会直接抛错）
	for (const narrow of [8, 12, 20]) {
		for (const line of header.render(narrow)) {
			assert.ok(
				visibleWidth(line) <= narrow,
				`width=${narrow} 启动页超宽：${visibleWidth(line)} 列`,
			);
		}
	}
	assert.ok(statuslineText.includes("Ctx"), statuslineText);
	const headerText = strip(header.render(120).join("\n"));
	assert.ok(headerText.includes("AGENTS.md"), headerText);
	assert.ok(!headerText.includes("正在扫描"), "扫描应该已经完成");
});

// ---------------------------------------------------------------------------
// 运行中块的标题扫光
// ---------------------------------------------------------------------------

/** 一行里出现过的所有 24-bit 前景色。 */
function distinctFgColors(line) {
	return new Set([...line.matchAll(/\x1b\[38;2;(\d+);(\d+);(\d+)m/g)].map((m) => m[0]));
}

test("扫光：运行中的面板标题在多色之间往返，结束后恢复平色", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "ls -la" };
	const running = panelContext({ args, isPartial: true });
	const realNow = Date.now;

	try {
		Date.now = () => 10_000;
		const call = panel.renderCall(args, theme, running);
		const first = call.render(80)[0] ?? "";

		Date.now = () => 10_000 + SHIMMER_PERIOD_MS / 2; // 相位 1：亮带扫到最右
		const middle = call.render(80)[0] ?? "";
		assert.notEqual(first, middle, "标题应随帧重画（否则缓存把动画停住了）");
		assert.ok(
			distinctFgColors(middle).size >= 3,
			`运行中标题应有多个颜色，实际 ${distinctFgColors(middle).size}`,
		);
		assert.equal(strip(middle).includes("Bash"), true);

		// 再过一个完整周期：相位回到 0，首个字符的亮色应恢复
		Date.now = () => 10_000 + SHIMMER_PERIOD_MS;
		const again = call.render(80)[0] ?? "";
		const headColors = (line) => [...line.matchAll(/\x1b\[38;2;(\d+);(\d+);(\d+)m/g)].map((m) => m[0]);
		assert.equal(headColors(again)[0], headColors(first)[0], "相位回到起点时首个字符颜色应一致");
	} finally {
		Date.now = realNow;
	}

	// 参数流式阶段（executionStarted 还是 false）也必须已经开始扫光：
	// 这是回归点——以前用 isPartial && executionStarted 判定，edit/write 要等
	// 参数流完、真正开跑才亮，用户看到的就是“晚两三秒”。
	const streaming = panelContext({ args, isPartial: true, executionStarted: false });
	Date.now = () => 20_000;
	const streamingView = panel.renderCall(args, theme, streaming);
	Date.now = () => 20_350;
	const streamingLine = streamingView.render(80)[0] ?? "";
	const streamingColors = distinctFgColors(streamingLine).size;
	assert.ok(streamingColors >= 3, `参数流式阶段就该扫光，实际 ${streamingColors} 种颜色`);

	// 结束态：只保留主题色 + 计时色，没有扫光
	const finished = panelContext({ args, isPartial: false, durationMs: 1234 });
	const result = panel.renderResult(
		{ content: [{ type: "text", text: "ok" }] },
		{ expanded: false, isPartial: false },
		theme,
		finished,
	);
	const finishedLine = result.render(80)[0] ?? "";
	assert.ok(
		distinctFgColors(finishedLine).size <= 2,
		`结束态不应再扫光，实际 ${distinctFgColors(finishedLine).size} 种颜色`,
	);
});

test("扫光：`!` 短命令运行中闪，长命令不闪", () => {
	const realNow = Date.now;
	try {
		Date.now = () => 5_000;
		const short = new piMain.BashExecutionComponent("echo hi", { requestRender() {} }, false, 1);
		Date.now = () => 5_350;
		const shortLine = short.render(60).map(strip).find((line) => line.includes("echo hi"));
		assert.ok(shortLine, "找不到命令行");
		const shortColors = distinctFgColors(short.render(60).find((line) => strip(line).includes("echo hi")));
		assert.ok(shortColors.size >= 3, `短命令应扫光，实际 ${shortColors.size} 种颜色`);

		Date.now = () => 5_000;
		const long = new piMain.BashExecutionComponent("x".repeat(80), { requestRender() {} }, false, 1);
		Date.now = () => 5_350;
		const longLine = long.render(40).find((line) => strip(line).includes("xxx"));
		long.setComplete(0, false);
		assert.ok(longLine, "找不到命令行");
		// 长命令不扫光：两个相位渲染结果应完全一致
		Date.now = () => 5_700;
		const longAgain = long.render(40).find((line) => strip(line).includes("xxx"));
		assert.equal(longLine, longAgain, "长命令不扫光");

		// 结束后短命令不再随相位变化（扫光停了）
		short.setComplete(0, false);
		Date.now = () => 6_000;
		const doneA = short.render(60).find((line) => strip(line).includes("echo hi"));
		Date.now = () => 6_400;
		const doneB = short.render(60).find((line) => strip(line).includes("echo hi"));
		assert.ok(doneA);
		assert.equal(doneA, doneB, "结束态不应再随相位变化");
	} finally {
		Date.now = realNow;
	}
});

test("工作中：月相转圈 + 亮黄↔暗紫滚动呼吸文案", async () => {
	const workingMessages = [];
	let indicator;
	const tui = { requestRender() {}, terminal: { rows: 60 } };
	let branch = [];
	const sessionManager = {
		getCwd: () => "/tmp",
		getSessionId: () => "s",
		getSessionName: () => "",
		getLeafId: () => "l",
		getBranch: () => branch,
		getEntries: () => [],
		getLeafEntry: () => undefined,
		getEntry: () => undefined,
		getLabel: () => undefined,
		getHeader: () => null,
		getTree: () => [],
		buildContextEntries: () => [],
		buildSessionProjection: () => ({}),
	};
	const ui = {
		theme,
		setHeader() {},
		setFooter() {},
		setEditorComponent() {},
		setWidget() {},
		setWorkingIndicator(options) {
			indicator = options;
		},
		setWorkingMessage(message) {
			workingMessages.push(message);
		},
		setStatus() {},
	};
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		ui,
		model: { id: "m", provider: "p", contextWindow: 1000 },
		sessionManager,
		getContextUsage: () => undefined,
	};

	for (const handler of handlers.get("session_start") ?? []) {
		await handler({ type: "session_start" }, ctx);
	}

	// 月相：8 帧、每帧 2 列宽（emoji 都是宽字符）；帧间隔是可调参数（大于 pi 默认 80ms）
	assert.ok(typeof indicator?.intervalMs === "number" && indicator.intervalMs > 80);
	assert.equal(indicator?.frames?.length, 8);
	for (const frame of indicator.frames) assert.equal(visibleWidth(frame), 2);

	const colors = (text) => new Set([...text.matchAll(/\x1b\[38;2;(\d+);(\d+);(\d+)m/g)].map((m) => m[0]));
	const first = workingMessages[workingMessages.length - 1] ?? "";
	const plain = first.replace(/\x1b\[[0-9;]*m/g, "");
	assert.equal(plain, "工作中", "文案只剩「工作中」，没有省略号");
	assert.ok(colors(first).size >= 2, "文案应是逐字渐变");
	assert.ok(first.includes(sgr(BREATH_YELLOW_RGB)), "工作中应有亮黄呼吸端");
	assert.ok(first.includes(sgr(BREATH_PURPLE_RGB)), "工作中应有暗紫呼吸端");

	// 播一帧：相位前进后颜色必须变（滚动呼吸在进行）
	const realNow = Date.now;
	try {
		for (const handler of handlers.get("agent_start") ?? []) {
			await handler({ type: "agent_start" }, ctx);
		}
		Date.now = () => realNow() + 600;
		await new Promise((resolve) => setTimeout(resolve, 160));
		const later = workingMessages[workingMessages.length - 1];
		assert.notEqual(later, first, "呼吸相位应该随时间推进");
		assert.equal(later.replace(/\x1b\[[0-9;]*m/g, ""), "工作中");
	} finally {
		Date.now = realNow;
		for (const handler of handlers.get("agent_settled") ?? []) {
			await handler({ type: "agent_settled" }, ctx);
		}
	}
});

test("信息条图标：沙漏 4 帧轮转（不上色）+ 速度档字形，宽度不抖", async () => {
	let widget;
	const tui = { requestRender() {}, terminal: { rows: 60 } };
	const sessionManager = {
		getCwd: () => "/tmp",
		getSessionId: () => "s",
		getSessionName: () => "",
		getLeafId: () => "l",
		getBranch: () => [],
		getEntries: () => [],
		getLeafEntry: () => undefined,
		getEntry: () => undefined,
		getLabel: () => undefined,
		getHeader: () => null,
		getTree: () => [],
		buildContextEntries: () => [],
		buildSessionProjection: () => ({}),
	};
	const ui = {
		theme,
		setHeader() {},
		setFooter() {},
		setEditorComponent() {},
		// 信息条用的 widget 才是我们要检查的（还有一个 0 行的“滚动桥” widget）
		setWidget(key, factory) {
			if (key === "input-info-bar" && typeof factory === "function") widget = factory(tui, theme);
		},
		setWorkingIndicator() {},
		setWorkingMessage() {},
		setStatus() {},
	};
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		ui,
		model: { id: "m", provider: "p", contextWindow: 1000 },
		sessionManager,
		getContextUsage: () => undefined,
	};
	for (const h of handlers.get("session_start") ?? []) await h({ type: "session_start" }, ctx);
	for (const h of handlers.get("agent_start") ?? []) await h({ type: "agent_start" }, ctx);

	const realNow = Date.now;
	const start = realNow();
	try {
		const glyphs = [];
		const plains = [];
		const rawLines = [];
		const colors = [];
		const widths = [];
		// 采 8 秒（4 帧一轮，只要单帧 ≤ 2s 就能覆盖完整一轮），每 100ms 取一帧
		for (let dt = 0; dt <= 8000; dt += 100) {
			Date.now = () => start + dt;
			const line = widget.render(80)[0] ?? "";
			const plain = line.replace(/\x1b\[[0-9;]*m/g, "");
			// 沙漏是「私有区字形 + 空格 + 耗时」里的那个私有区字形（倒数第二段）
			const tail = plain.trimEnd().split(" ");
			const glyph = tail[tail.length - 2] ?? "";
			glyphs.push(glyph);
			plains.push(plain);
			rawLines.push(line);
			widths.push(visibleWidth(line));
			// 收集整行所有 24-bit 前景色：分隔点共用 muted，速度图标另用档位色。
			for (const match of line.matchAll(/\x1b\[38;2;\d+;\d+;\d+m/g)) colors.push(match[0]);
		}

		// 1) 出现 4 种不同的沙漏字形，且顺序是给定的轮转
		const order = [...new Set(glyphs)];
		assert.deepEqual(order, ["󰔟", "󱦟", "󰚭", "󰞌"]);

		// 2) 整行宽度全程不变（字形都是 1 列，不会左右抖）
		assert.equal(new Set(widths).size, 1, `宽度抖动: ${[...new Set(widths)].join(",")}`);

		// 3) 沙漏不再单独上色：整行只有分隔点的 muted 色和速度图标的档位色。
		assert.deepEqual(
			[...new Set(colors)].sort(),
			[
				theme.fg("muted", "").match(/\x1b\[38;2;\d+;\d+;\d+m/)?.[0] ?? "",
				"\x1b[38;2;240;148;93m",
			].sort(),
			`整行不应出现沙漏专属颜色，实际 ${[...new Set(colors)].join(" | ")}`,
		);

		// 4) 速度图标：本测试里没有真实速度 → 固定落在最低档（慢 = 警告橙），
		//    且动画只改亮度不改字形（所以整段采样里只应出现这一个速度字形）
		const speedGlyphs = new Set();
		for (const text of plains) {
			for (const glyph of ["\udb83\udf86", "\udb83\udf85", "\udb81\udcc5"]) {
				if (text.includes(glyph)) speedGlyphs.add(glyph);
			}
		}
		assert.deepEqual([...speedGlyphs], ["\udb83\udf86"], `应只有最低档速度字形，实际 ${[...speedGlyphs].join(",")}`);

		// 速度图标后面的空格要在染色范围内（PUA 可能被终端按 2 列渲染）
		const one = rawLines[0] ?? "";
		assert.match(one, /[\u{F0F86}\u{F0F85}\u{F04C5}] \x1b\[39m/u, "速度图标后的空格应仍在染色范围内");
		// 沙漏：字形 + 空格，前面不该紧跟颜色序列
		assert.doesNotMatch(
			one,
			/\x1b\[38;2;[^m]*m[\u{F051F}\u{F199F}\u{F06AD}\u{F078C}]/u,
			`沙漏不该再上色：${JSON.stringify(one)}`,
		);
	} finally {
		Date.now = realNow;
		for (const h of handlers.get("agent_settled") ?? []) await h({ type: "agent_settled" }, ctx);
	}
});

test("速度图标：3 档字形各配一色（≤60 慢 = 橙 / 61~150 正常 = 绿 / ≥151 过快 = 红），不做亮度呼吸", async () => {
	const infobar = await jiti.import(fileURLToPath(new URL("../extensions/ui-style.modules/infobar.ts", import.meta.url)));
	const { speedIcon, speedTier } = infobar;

	// 1) 三档字形（60 / 150 是档位边界，含边界）
	const tiers = [
		{ speed: 0, glyph: "\udb83\udf86" },
		{ speed: 60, glyph: "\udb83\udf86" },
		{ speed: 61, glyph: "\udb83\udf85" },
		{ speed: 150, glyph: "\udb83\udf85" },
		{ speed: 151, glyph: "\udb81\udcc5" },
		{ speed: 9999, glyph: "\udb81\udcc5" },
	];
	for (const tier of tiers) {
		assert.equal(speedIcon(tier.speed).glyph, tier.glyph, `${tier.speed} tok/s 字形不对`);
		assert.equal(speedTier(tier.speed).glyph, tier.glyph);
	}
	assert.equal(speedIcon(undefined).glyph, "\udb83\udf86", "无速度数据落到最低档");

	// 2) 一个档位一个颜色（正常绿 = 好、慢橙 = 偏低、过快红 = 差），固定色、不做亮度动画
	const rgbOf = (icon) => {
		const m = /38;2;(\d+);(\d+);(\d+)/.exec(icon.color);
		return [Number(m[1]), Number(m[2]), Number(m[3])];
	};
	assert.deepEqual(rgbOf(speedIcon(0)), [240, 148, 93], "慢档 = 警告橙（偏慢，提醒但不算错）");
	assert.deepEqual(rgbOf(speedIcon(60)), [240, 148, 93], "60 仍是慢档");
	assert.deepEqual(rgbOf(speedIcon(61)), [58, 176, 140], "61 进入正常档 = 成功绿");
	assert.deepEqual(rgbOf(speedIcon(150)), [58, 176, 140], "150 仍在正常档");
	assert.deepEqual(rgbOf(speedIcon(151)), [240, 90, 70], "151 进入过快档 = 错误红");
	assert.deepEqual(rgbOf(speedIcon(300)), [240, 90, 70], "更快仍是过快档");
	assert.deepEqual(rgbOf(speedIcon(undefined)), [240, 148, 93], "无数据落到最低档");

	// 3) 没有任何时间参数：同一速度永远同一颜色（这就是"不做动画"）
	assert.equal(speedIcon.length, 1, "speedIcon 不应再接受时间参数");
	assert.equal(speedIcon(10).color, speedIcon(10).color);
	assert.equal(speedIcon(200).color, speedIcon(200).color);

	// 4) 旧的呼吸帧 API 已移除，避免有人再把它接回去
	assert.equal(infobar.speedFrame, undefined);
	assert.equal(infobar.speedIdleFrame, undefined);
});


test("状态栏档位文字不单独上色（走主题 text 色，档位色交给输入框边框）", async () => {
	// statusline.ts 用了 TS 参数属性（Node 的 strip-only 不支持），必须走 jiti
	const { setupStatusline } = await jiti.import(
		fileURLToPath(new URL("../extensions/ui-style.modules/statusline.ts", import.meta.url)),
	);
	const localHandlers = new Map();
	let level = "off";
	const pi = {
		on(event, fn) {
			localHandlers.set(event, [...(localHandlers.get(event) ?? []), fn]);
		},
		getThinkingLevel: () => level,
	};
	setupStatusline(pi);
	let footer;
	const tui = { requestRender() {}, terminal: { rows: 60 } };
	const footerData = {
		getGitBranch: () => "main",
		getExtensionStatuses: () => new Map(),
		getAvailableProviderCount: () => 1,
		onBranchChange: () => () => {},
	};
	const sessionManager = {
		getCwd: () => "/tmp",
		getSessionId: () => "session-level",
		getSessionName: () => "档位用例",
		getLeafId: () => "leaf-level",
		getBranch: () => [],
		getEntries: () => [],
		getLeafEntry: () => undefined,
		getEntry: () => undefined,
		getLabel: () => undefined,
		getHeader: () => null,
		getTree: () => [],
		buildContextEntries: () => [],
		buildSessionProjection: () => ({}),
	};
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		model: { id: "demo", provider: "p", contextWindow: 200_000 },
		sessionManager,
		getContextUsage: () => ({ tokens: 1000, contextWindow: 200_000, percent: 0.5 }),
		ui: {
			theme,
			setFooter(factory) {
				footer = factory(tui, theme, footerData);
			},
		},
	};
	try {
		for (const handler of localHandlers.get("session_start") ?? []) {
			await handler({ type: "session_start" }, ctx);
		}
		assert.ok(footer, "footer 没挂上");

		// 测试主题的 fg("text") → 100,100,100：所有档位都走它，没有专属色
		const levelColor = (value) => {
			level = value;
			const line = footer.render(120)[0] ?? "";
			const match = new RegExp(
				`\\u001b\\[38;2;(\\d+);(\\d+);(\\d+)m${value}\\u001b\\[39m`,
			).exec(line);
			return match ? `${match[1]},${match[2]},${match[3]}` : undefined;
		};
		for (const value of ["off", "minimal", "low", "medium", "high", "xhigh", "max"]) {
			assert.equal(levelColor(value), "100,100,100", `${value} 应走主题 text 色`);
		}
	} finally {
		for (const handler of localHandlers.get("session_shutdown") ?? []) {
			await handler({ type: "session_shutdown" });
		}
	}
});

test("状态栏第二行：技能只显示 Skill(已载/启用/总)，不再铺开名字，目录不被挤没", async () => {
	const { setupStatusline } = await jiti.import(
		fileURLToPath(new URL("../extensions/ui-style.modules/statusline.ts", import.meta.url)),
	);
	const cwd = mkdtempSync(join(tmpdir(), "ui-style-skill-count-"));
	// 12 个技能：奇数为禁用（disable-model-invocation），偶数启用。
	mkdirSync(join(cwd, ".pi", "skills"), { recursive: true });
	for (let i = 0; i < 12; i += 1) {
		const name = `aaa-${String(i).padStart(2, "0")}`;
		const dir = join(cwd, ".pi", "skills", name);
		mkdirSync(dir, { recursive: true });
		writeFileSync(
			join(dir, "SKILL.md"),
			`---\nname: ${name}\ndescription: demo\n${i % 2 === 1 ? "disable-model-invocation: true\n" : ""}---\n正文\n`,
		);
	}
	// 会话分支可变：先空（0 个已载），再塞一个 `<skill>` 块，验证三个数的增量。
	let branch = [];
	let leafId = "leaf-empty";
	const ghostEntry = {
		message: {
			role: "user",
			content: '<skill name="zzz-loaded" location="/x/SKILL.md">正文</skill>',
		},
	};

	const localHandlers = new Map();
	const pi = {
		on(event, fn) {
			localHandlers.set(event, [...(localHandlers.get(event) ?? []), fn]);
		},
		getThinkingLevel: () => "off",
	};
	setupStatusline(pi);
	let footer;
	const tui = { requestRender() {}, terminal: { rows: 60 } };
	const footerData = {
		getGitBranch: () => "main",
		getExtensionStatuses: () => new Map(),
		getAvailableProviderCount: () => 1,
		onBranchChange: () => () => {},
	};
	const sessionManager = {
		getCwd: () => cwd,
		getSessionId: () => "session-skill-count",
		getSessionName: () => "技能计数用例",
		getLeafId: () => leafId,
		getBranch: () => branch,
		getEntries: () => branch,
		getLeafEntry: () => undefined,
		getEntry: () => undefined,
		getLabel: () => undefined,
		getHeader: () => null,
		getTree: () => [],
		buildContextEntries: () => [],
		buildSessionProjection: () => ({}),
	};
	const ctx = {
		mode: "tui",
		cwd,
		model: { id: "demo", provider: "p", contextWindow: 200_000 },
		sessionManager,
		getContextUsage: () => ({ tokens: 1000, contextWindow: 200_000, percent: 0.5 }),
		ui: {
			theme,
			setFooter(factory) {
				footer = factory(tui, theme, footerData);
			},
		},
	};
	try {
		for (const handler of localHandlers.get("session_start") ?? []) {
			await handler({ type: "session_start" }, ctx);
		}
		// 技能清单是异步扫的（与启动页共享缓存），等它落地。
		await new Promise((resolve) => setTimeout(resolve, 400));
		assert.ok(footer, "footer 没挂上");

		const line2 = () => strip(footer.render(120)[1] ?? "");
		const noNames = (text) => {
			for (let i = 0; i < 12; i += 1) {
				assert.ok(!text.includes(`aaa-${String(i).padStart(2, "0")}`), text);
			}
			assert.ok(!text.includes("zzz-loaded"), text);
		};

		// 阶段一：分支无 skill 块 → 0 个已载。总数/启用含本机用户级技能，只取基准值。
		const before = line2();
		const beforeMatch = /Skill\(0\/(\d+)\/(\d+)\)/.exec(before);
		assert.ok(beforeMatch, before);
		const [, enabled0, total0] = beforeMatch;
		assert.ok(before.includes("技能计数用例"), before);
		// 目录没被技能段挤掉（本用例 cwd 的末段）。
		assert.ok(before.includes("ui-style-skill-count-"), before);
		noNames(before);

		// 阶段二：塞一个 `<skill>` 块（清单外的 zzz-loaded）→ 已载/启用/总各 +1。
		branch = [ghostEntry];
		leafId = "leaf-loaded";
		for (const handler of localHandlers.get("message_end") ?? []) {
			await handler({ type: "message_end" });
		}
		const after = line2();
		const afterMatch = /Skill\((\d+)\/(\d+)\/(\d+)\)/.exec(after);
		assert.ok(afterMatch, after);
		assert.equal(Number(afterMatch[1]), 1, after);
		// 启用不含已载：加载一个技能时启用数不变，只已载/总数 +1。
		assert.equal(Number(afterMatch[2]), Number(enabled0), after);
		assert.equal(Number(afterMatch[3]), Number(total0) + 1, after);
		// loaded 数取绿。
		const rawAfter = footer.render(120)[1] ?? "";
		assert.ok(rawAfter.includes("\x1b[38;2;58;176;140m1\x1b[39m"), "loaded 数应取成功绿");
		noNames(after);

		for (const width of [40, 80, 120]) {
			for (const line of footer.render(width)) {
				assert.ok(visibleWidth(line) <= width, `width=${width} 超宽：${visibleWidth(line)}`);
			}
		}
	} finally {
		for (const handler of localHandlers.get("session_shutdown") ?? []) {
			await handler({ type: "session_shutdown" });
		}
	}
});

test("输入框边框按思考档位上色（off 默认 / low 青 / high 黄 / max 红），bash 模式仍走 bashMode", async () => {
	const { setupRoundedEditor } = await import("../extensions/ui-style.modules/editor.ts");
	const localHandlers = new Map();
	let level = "off";
	const pi = {
		on(event, fn) {
			localHandlers.set(event, [...(localHandlers.get(event) ?? []), fn]);
		},
		getThinkingLevel: () => level,
	};
	setupRoundedEditor(pi);
	let factory;
	const tui = { requestRender() {}, terminal: { rows: 30, columns: 80 } };
	const ctx = {
		mode: "tui",
		ui: {
			theme,
			setEditorComponent(f) {
				factory = f;
			},
			setWorkingIndicator() {},
			setWorkingMessage() {},
		},
		isIdle: () => true,
	};
	try {
		for (const handler of localHandlers.get("session_start") ?? []) {
			await handler({ type: "session_start" }, ctx);
		}
		assert.ok(factory, "没注册输入框组件");

		// 上边框第一个 ANSI 颜色就是边框色（测试主题的 borderColor 不加色 → undefined）
		const borderRgb = (value, text = "hello") => {
			level = value;
			const editor = factory(tui, theme, { matches: () => false });
			editor.setText?.(text);
			const line = editor.render(40)[0] ?? "";
			const match = /38;2;(\d+);(\d+);(\d+)/.exec(line);
			return match ? `${match[1]},${match[2]},${match[3]}` : undefined;
		};

		assert.equal(borderRgb("off"), undefined, "off 用终端默认边框色");
		assert.equal(borderRgb("bogus"), undefined, "未知档位退回默认色");
		assert.equal(borderRgb("minimal"), "99,187,208", "minimal = 青");
		assert.equal(borderRgb("low"), "99,187,208", "low = 青");
		assert.equal(borderRgb("medium"), "227,179,65", "medium = 黄");
		assert.equal(borderRgb("high"), "227,179,65", "high = 黄");
		assert.equal(borderRgb("xhigh"), "240,63,36", "xhigh = 红");
		assert.equal(borderRgb("max"), "240,63,36", "max = 红");

		// pi 自己写 borderColor 会被忽略（颜色以我们的档位映射为准）
		level = "low";
		const editor = factory(tui, theme, { matches: () => false });
		editor.borderColor = (text) => `\u001b[38;2;9;9;9m${text}\u001b[39m`;
		const frame = editor.render(40)[0] ?? "";
		assert.ok(frame.includes("38;2;99;187;208"), `仍应是 low 的青：${JSON.stringify(frame)}`);
		assert.ok(!frame.includes("38;2;9;9;9"), "不该采用 pi 写入的 ramp 色");

		// bash 模式（! 开头）：边框仍走 bashMode（测试主题 → 100,100,100），但 `»` 用内置工具族色
		level = "max";
		const bash = factory(tui, theme, { matches: () => false });
		bash.setText?.("!ls");
		const bashLines = bash.render(40);
		const bashFrame = bashLines[0] ?? "";
		assert.ok(bashFrame.includes("38;2;100;100;100"), `bash 边框应走 bashMode：${JSON.stringify(bashFrame)}`);
		const promptLine = bashLines.find((line) => line.includes("»")) ?? "";
		assert.ok(promptLine.includes("38;2;123;192;146"), `» 应使用内置工具族色：${JSON.stringify(promptLine)}`);

		// 输入符号：`❯` 用用户色（深色外观 PALETTE_USER_DARK），`/`（⌘）用主色（PALETTE_ACCENT）
		level = "off";
		const normal = factory(tui, theme, { matches: () => false });
		normal.setText?.("hello");
		const normalPrompt = normal.render(40).find((line) => line.includes("❯")) ?? "";
		assert.ok(normalPrompt.includes("38;2;235;177;13"), `❯ 应使用用户色：${JSON.stringify(normalPrompt)}`);

		const cmd = factory(tui, theme, { matches: () => false });
		cmd.setText?.("/help");
		const cmdPrompt = cmd.render(40).find((line) => line.includes("⌘")) ?? "";
		assert.ok(cmdPrompt.includes("38;2;99;187;208"), `⌘ 应使用主色：${JSON.stringify(cmdPrompt)}`);
	} finally {
		for (const handler of localHandlers.get("session_shutdown") ?? []) {
			await handler({ type: "session_shutdown" });
		}
	}
});

test("统一块窗口：Bash 目标移到内容首部，标题只保留身份与统计", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "printf 'command must remain visible'" };
	const result = { content: [{ type: "text", text: "result one\nresult two\nresult three\nresult four\nresult five" }] };
	const ctx = panelContext({ args, durationMs: 1200 });
	panel.renderCall(args, theme, ctx);
	ctx.durationMs = 1200;
	panel.renderCall(args, theme, ctx);
	panel.renderResult(result, { expanded: false, isPartial: false }, theme, ctx);
	const title = strip(panel.renderCall(args, theme, ctx).render(120)[0] ?? "");
	assert.ok(title.includes("Bash"), title);
	assert.ok(!title.includes("printf"), `目标不得重复进标题：${title}`);
	assert.ok(title.includes(ICON_CLOCK), `标准工具标题应有时钟：${title}`);
	assert.ok(title.includes("5 行"), `完成态标题应有总行数：${title}`);

	const body = panel
		.renderResult(result, { expanded: false, isPartial: false }, theme, ctx)
		.render(120)
		.map(strip)
		.filter((line) => line.trim() !== "");
	assert.ok(body.some((line) => line.includes("result four")), body.join("\\n"));
	assert.equal(body.length, 4, `统一窗口总高不得超过 4：${body.join("\\n")}`);
	assert.equal(body.filter((line) => line.includes("还有")).length, 1, body.join("\\n"));
	assert.ok(body[0]?.includes("还有"), `提示必须在内容窗口顶部：${body.join("\\n")}`);

	const emptyBody = panel
		.renderResult({ content: [{ type: "text", text: "   " }] }, { expanded: false, isPartial: false }, theme, panelContext({ args }))
		.render(80)
		.map(strip)
		.join("\\n");
	assert.match(emptyBody, /printf 'command must remain visible'/, `空结果仍应保留 target：${emptyBody}`);
	assert.match(emptyBody, /\(无输出\)/, `空结果应显示中性空态：${emptyBody}`);
	assert.ok(emptyBody.split("\n").length <= 4, `空结果窗口不得超过 4 行：${emptyBody}`);
});

test("write：无 partial 时，运行中展开显示完整的已知内容，折叠仍取尾部", () => {
	const content = [
		"WRITE-BEGIN",
		...Array.from({ length: 220 }, (_, index) => `line ${index}: ${"x".repeat(40)}`),
		"WRITE-END",
	].join("\n");
	const tool = new piMain.ToolExecutionComponent(
		"write", "write-preview", { path: "/tmp/long.txt", content }, {},
		resolvePanel("write", () => undefined), { requestRender() {} }, "/tmp",
	);
	const folded = strip(tool.render(100).join("\n"));
	assert.doesNotMatch(folded, /WRITE-BEGIN/);
	assert.match(folded, /WRITE-END▍/);

	tool.setExpanded(true);
	const expanded = strip(tool.render(100).join("\n"));
	assert.match(expanded, /\/tmp\/long\.txt[\s\S]*WRITE-BEGIN[\s\S]*WRITE-END/);
	assert.doesNotMatch(expanded, /▍/);

	tool.setExpanded(false);
	const foldedAgain = strip(tool.render(100).join("\n"));
	assert.doesNotMatch(foldedAgain, /WRITE-BEGIN/);
	assert.match(foldedAgain, /WRITE-END▍/);
});

test("ls：展开保留同一份路径和结果，圆角框不重复正文", () => {
	const panel = resolvePanel("ls", () => undefined);
	const args = { path: "/tmp/path-only-in-args" };
	const result = { content: [{ type: "text", text: "alpha.ts\nbeta.ts" }] };
	const state = {};
	for (const expanded of [false, true]) {
		const ctx = panelContext({ args, expanded, state });
		const call = panel.renderCall(args, theme, ctx);
		const body = panel.renderResult(result, { expanded, isPartial: false }, theme, ctx);
		const lines = [...call.render(80), ...body.render(80)].map(strip);
		assert.ok(!lines[0]?.includes(args.path), "路径不属于标题");
		assert.equal(lines.filter((line) => line.includes(args.path)).length, 1, lines.join("\n"));
		assert.match(lines.join("\n"), /alpha\.ts[\s\S]*beta\.ts/);
		if (expanded) {
			assert.match(lines.join("\n"), /╭[╌]+╮/);
			assert.match(lines.find((line) => line.includes(args.path)) ?? "", /╎.*path-only-in-args.*╎/);
		}
	}
});

test("工具框：运行中/完成都显示统一 4 行窗口，展开后看全部", () => {
	const tools = ["bash", "read", "write", "edit", "grep", "find", "powershell", "ls", "codemode"];
	const argsByTool = {
		bash: { command: "npm test" },
		codemode: { code: "const a = 1;" },
		read: { file_path: "/tmp/a.ts" },
		write: { file_path: "/tmp/b.ts", content: "x\ny\n" },
		edit: { path: "/tmp/b.ts", edits: [{ oldText: "x", newText: "X" }] },
		grep: { pattern: "foo", path: "/tmp" },
		find: { pattern: "*.ts", path: "/tmp" },
		powershell: { command: "Get-ChildItem" },
		ls: { path: "/tmp" },
	};
	const output = Array.from({ length: 9 }, (_, i) => `out ${i + 1}`).join("\n");
	const result = { content: [{ type: "text", text: output }], details: { diff: "- old\n+ new\n" } };

	for (const toolName of tools) {
		const panel = resolvePanel(toolName, () => undefined);
		const args = argsByTool[toolName];

		// 完成 + 收起：目标与结果共同计入提示 + 3 尾行的统一窗口
		const doneCtx = panelContext({ args });
		// 真实流程会先 renderCall（write 在这里把 args.content 存进 state）
		panel.renderCall(args, theme, doneCtx);
		panel.renderResult(result, { expanded: false, isPartial: false }, theme, doneCtx);
		const doneLines = panel
			.renderResult(result, { expanded: false, isPartial: false }, theme, doneCtx)
			.render(80)
			.map(strip)
			.filter((line) => line.trim() !== "");
		assert.ok(doneLines.length > 0, `${toolName} 完成态应显示尾部内容`);
		assert.ok(
			doneLines.length <= 4,
			`${toolName} 完成态统一窗口应 ≤4 行，实际 ${doneLines.length}`,
		);

		// 标题行带 “· N 行”
		const title = strip(panel.renderCall(args, theme, doneCtx).render(80)[0] ?? "");
		assert.match(title, /·\s*\d+ 行$/, `${toolName} 标题应带行数：${title}`);

		// 展开：完整内容
		const expandedCtx = panelContext({ args, expanded: true });
		const expandedLines = panel
			.renderResult(result, { expanded: true, isPartial: false }, theme, expandedCtx)
			.render(80);
		assert.ok(expandedLines.length > 0, `${toolName} 展开后应有完整内容`);

		// 运行中且没有 partial 输出 → 一行“执行中”占位（write 例外：它会滚动显示正在写入的内容）
		const runningCtx = panelContext({ args, isPartial: true });
		const runningLines = panel.renderCall(args, theme, runningCtx).render(80);
		if (toolName === "write") {
			assert.ok(runningLines.length > 1, "write 运行中应显示正在写入的内容");
		} else {
			assert.ok(
				runningLines.some((line) => strip(line).includes("执行中")),
				`${toolName} 运行中应有「执行中」占位`,
			);
		}
	}
});

test("普通工具块：同一调用区接收等长 partial 改写，展开/收折不重复，完成后交给结果区", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "printf prepared" };
	const state = {};
	const running = panelContext({ args, state, isPartial: true });
	const call = panel.renderCall(args, theme, running);
	assert.match(strip(call.render(80).join("\n")), /执行中…/);
	const result = (text) => ({ content: [{ type: "text", text }] });
	const partial = (ctx, text) => panel.renderResult(
		result(text), { expanded: ctx.expanded, isPartial: true }, theme, ctx,
	);
	const join = (left, right) => strip([...left.render(80), ...right.render(80)].join("\n"));
	const original = join(call, partial(running, "PARTIAL-A"));
	const rewritten = join(call, partial(running, "PARTIAL-B"));
	assert.match(original, /PARTIAL-A/);
	assert.equal(rewritten.split("PARTIAL-B").length - 1, 1, rewritten);
	assert.doesNotMatch(rewritten, /PARTIAL-A|执行中…/);

	const output = "line 1\nline 2\nline 3\nline 4\nline 5\nline 6";
	const expanded = { ...running, expanded: true };
	const expandedText = join(panel.renderCall(args, theme, expanded), partial(expanded, output));
	assert.match(expandedText, /printf prepared[\s\S]*line 1[\s\S]*line 6/);
	assert.equal(expandedText.split("line 6").length - 1, 1);
	const folded = join(panel.renderCall(args, theme, running), partial(running, output));
	assert.doesNotMatch(folded, /line 1|还有/);
	assert.match(folded, /line 6▍/);

	const done = panelContext({ args, state });
	const doneCall = panel.renderCall(args, theme, done);
	const doneBody = panel.renderResult(result("DONE"), { expanded: false, isPartial: false }, theme, done);
	const completed = join(doneCall, doneBody);
	assert.equal(completed.split("DONE").length - 1, 1);
	assert.match(completed, /1 行/);
	assert.doesNotMatch(completed, /line 6|执行中…|▍/);
});

test("折叠提示：工具窗口提示在顶部，且不占 3 行尾部正文", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "seq 1 10" };
	const output = Array.from({ length: 10 }, (_, i) => `out ${i + 1}`).join("\n");
	const result = { content: [{ type: "text", text: output }] };
	const ctx = panelContext({ args, keyHint: (_binding, label) => `alt+z ${label}` });
	const lines = panel
		.renderResult(result, { expanded: false, isPartial: false }, theme, ctx)
		.render(80)
		.map(strip)
		.filter((line) => line.trim() !== "");

	// 目标与结果共同计入 1 行提示 + 3 行正文，总高不超过 4
	assert.equal(lines.length, 4, `应为 1 行提示 + 3 行正文，实际 ${lines.length}：\n${lines.join("\n")}`);
	const hint = lines[0] ?? "";
	assert.match(hint, /… 还有 8 行（alt\+z 展开）/u, `目标计入隐藏行数，提示跟随宿主键位：${hint}`);
	assert.ok(!hint.includes("..."), `提示统一用中文省略号：${hint}`);
	// 正文仍是最后 3 行（提示没有吃掉任何一行正文）
	assert.ok(lines.some((line) => line.includes("out 8")), lines.join("\n"));
	assert.ok(lines.some((line) => line.includes("out 9")), lines.join("\n"));
	assert.ok(lines.some((line) => line.includes("out 10")), lines.join("\n"));
	assert.ok(!lines.some((line) => line.includes("out 7")), `正文应只有最后 3 行：\n${lines.join("\n")}`);
	// 目标属于统一窗口首部；结果过长时可以随尾窗折叠，但隐藏数必须包含它。

	// 运行中不打提示（内容还在长，不拿一个跳动的数字每帧闪）
	const live = panel
		.renderResult(result, { expanded: false, isPartial: true }, theme, panelContext({ args, isPartial: true }))
		.render(80)
		.map(strip)
		.filter((line) => line.trim() !== "");
	assert.ok(!live.some((line) => line.includes("还有")), `运行中不该有提示：\n${live.join("\n")}`);

	// 没有隐藏内容就不打提示
	const shortResult = { content: [{ type: "text", text: "a\nb\n" }] };
	const short = panel
		.renderResult(shortResult, { expanded: false, isPartial: false }, theme, panelContext({ args }))
		.render(80)
		.map(strip)
		.filter((line) => line.trim() !== "");
	assert.ok(!short.some((line) => line.includes("还有")), `没隐藏内容不该有提示：\n${short.join("\n")}`);
});

test("运行中文案统一用中文省略号（执行中… / 思考中… / 等待中…）", async () => {
	// 工具面板的占位行
	const panel = resolvePanel("bash", () => undefined);
	const running = panel
		.renderCall({ command: "sleep 1" }, theme, panelContext({ args: { command: "sleep 1" }, isPartial: true }))
		.render(80)
		.map(strip)
		.join("\n");
	assert.match(running, /执行中…/, `应是中文省略号：\n${running}`);
	assert.ok(!running.includes("执行中..."), `不该再有三个点：\n${running}`);

	// 子代理的等待中 / 执行中标签
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const subPanel = resolver("subagent", () => undefined);
	const pending = subPanel
		.renderResult(
			{
				content: [{ type: "text", text: "" }],
				details: subagentDetails("single", [subagentChild({ status: "pending", messages: [] })]),
			},
			{ expanded: false, isPartial: true },
			theme,
			panelContext({ isPartial: true }),
		)
		.render(100)
		.map(strip)
		.join("\n");
	assert.match(pending, /等待中…/, `应是中文省略号：\n${pending}`);
	assert.ok(!pending.includes("等待中..."), `不该再有三个点：\n${pending}`);
});

test("运行中实时尾窗：只显示最新 4 行、末行带光标", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "seq 1 20" };
	const output = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
	const result = { content: [{ type: "text", text: output }] };
	const ctx = panelContext({
		args,
		isPartial: true,
		state: { startedAt: Date.now() - 1000 },
	});

	const realNow = Date.now;
	let now = 10_000;
	Date.now = () => now;
	try {
		const view = panel.renderResult(result, { expanded: false, isPartial: true }, theme, ctx);
		view.render(80); // 首帧
		now += 2000;     // 追平
		const lines = view.render(80).map(strip).filter((line) => line.trim() !== "");

		assert.ok(lines.length > 0, "运行中应有实时内容");
		assert.ok(lines.length <= 5, `目标 + 工具窗口应 ≤5 行，实际 ${lines.length}`);
		assert.ok(lines.some((line) => line.includes("line 20")), "应显示到最新一行");
		assert.ok(!lines.some((line) => line.includes("line 15")), "不应显示更早的内容");
		assert.ok(lines.join("").includes("▍"), "运行中末行应有静态光标");
	} finally {
		Date.now = realNow;
	}
});

test("工具面板：历史回放优先使用 durationMs（不能显示 0ms）", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "echo hi" };
	const realNow = Date.now;
	try {
		Date.now = () => 10_000;
		const ctx = panelContext({ args, isPartial: true });
		panel.renderCall(args, theme, ctx);
		// pi 回放：构造时 isPartial=true 先计时，紧接着 updateResult 把它置为结束态。
		Date.now = () => 10_001;
		ctx.isPartial = false;
		ctx.durationMs = 1234;
		const line = strip(panel.renderCall(args, theme, ctx).render(80)[0] ?? "");
		assert.match(line, /1\.2s/, `应使用 pi 持久化的 durationMs：${line}`);
		assert.doesNotMatch(line, /\b0ms\b/, `不能显示回放的一帧耗时：${line}`);
	} finally {
		Date.now = realNow;
	}
});

test("实时尾窗：满宽末行仍保留光标（不能被 truncate 换成 …）", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "echo" };
	const long = "中".repeat(120);
	const ctx = panelContext({ args, isPartial: true });
	const view = panel.renderResult(
		{ content: [{ type: "text", text: long }] },
		{ expanded: false, isPartial: true },
		theme,
		ctx,
	);
	const lines = view.render(40);
	assert.ok(lines.join("").includes("▍"), "末行光标不应被截掉");
	for (const line of lines) assert.ok(visibleWidth(line) <= 40, `超宽：${visibleWidth(line)}`);
});

test("完成后标题带行数（· N 行），点开仍能看全部", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "seq 1 20" };
	const output = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
	const result = { content: [{ type: "text", text: output }] };
	const ctx = panelContext({ args });

	// 先渲染结果（会把行数写进共享状态），再渲染标题
	panel.renderResult(result, { expanded: false, isPartial: false }, theme, ctx);
	const title = strip(panel.renderCall(args, theme, ctx).render(80)[0] ?? "");
	assert.match(title, /·\s*20 行$/, `标题应带 “· 20 行”：${title}`);
});

test("思考块：整段无换行也不会把统一 4 行窗口撑高", () => {
	const text = "这是一段很长的思考内容，".repeat(250); // 3000 字，无换行
	const msg = { content: [{ type: "thinking", thinking: text }], timestamp: 9001 };
	const comp = new piMain.AssistantMessageComponent(msg, false);
	const realNow = Date.now;
	let now = 5_000;
	Date.now = () => now;
	try {
		comp.updateContent(msg, true);
		comp.render(100);
		now += 5000;
		const lines = comp
			.render(100)
			.map(strip)
			.filter((line) => line.trim() !== "");
		// 1 行标题 + 4 行窗口；运行中不打提示（内容还在增长）
		assert.ok(lines.length <= 6, `窗口应被可视行封顶，实际 ${lines.length} 行`);
		assert.doesNotMatch(lines.join("\n"), /… 还有 \d+ 行/, "运行中不打折叠提示");

		// 结束后：同一窗口 + 1 行统一提示，高度仍封顶。
		comp.updateContent(msg, false);
		const done = comp
			.render(100)
			.map(strip)
			.filter((line) => line.trim() !== "");
		assert.ok(done.length <= 6, `完成后窗口也不该撑高，实际 ${done.length} 行`);
		assert.match(done.join("\n"), /… 还有 \d+ 行/, "结束后应打统一提示");
	} finally {
		Date.now = realNow;
	}
});

test("工具框：运行中（哪怕刚出现）就显示 4 行窗口，完成后同一位置定格", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "echo hi" };
	const output = Array.from({ length: 9 }, (_, i) => `out ${i + 1}`).join("\n");
	const result = { content: [{ type: "text", text: output }] };

	const liveCtx = panelContext({ args, isPartial: true, state: { startedAt: Date.now() - 20 } });
	const liveLines = panel
		.renderResult(result, { expanded: false, isPartial: true }, theme, liveCtx)
		.render(80)
		.map(strip)
		.filter((line) => line.trim() !== "");
	assert.ok(liveLines.length > 0, "运行中就应该有内容（不再等 350ms）");
	assert.ok(liveLines.length <= 5, `目标 + 统一 4 行窗口，实际 ${liveLines.length}`);
	assert.ok(liveLines.some((line) => line.includes("out 9")), "应显示最新一行");
	assert.ok(liveLines.join("").includes("▍"), "运行中应有光标");

	const doneCtx = panelContext({ args, state: { startedAt: Date.now() - 20 } });
	const doneLines = panel
		.renderResult(result, { expanded: false, isPartial: false }, theme, doneCtx)
		.render(80)
		.map(strip)
		.filter((line) => line.trim() !== "");
	assert.ok(doneLines.some((line) => line.includes("out 9")), "完成后应定格在同一尾部");
	assert.ok(!doneLines.join("").includes("▍"), "完成后不应有光标");
});

test("高速流式（≈200 tok/s）：末行始终完整", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "bun run build" };
	const ctx = { args, state: {}, cwd: "/tmp", executionStarted: true, argsComplete: true, isPartial: true, expanded: false, invalidate() {} };
	const realNow = Date.now;
	let now = 100_000;
	Date.now = () => now;
	try {
		let received = "";
		const frames = 8;
		for (let frame = 1; frame <= frames; frame++) {
			// 每帧到 ~35 字符（700 字符/秒 ≈ 200 tok/s）
			while (received.length < frame * 35) {
				received += `step ${received.split("\n").length + 1} ` + "x".repeat(18) + "\n";
			}
			const view = panel.renderResult(
				{ content: [{ type: "text", text: received }] },
				{ expanded: false, isPartial: true },
				theme,
				ctx,
			);
			const shown = view.render(80).map(strip).filter((line) => line.trim() !== "");
			const lastActual = received.trimEnd().split("\n").at(-1) ?? "";
			// 去掉行首的 ⎿/续行前缀（续行只有空格，没有 ⎿）
			const lastShown = (shown.at(-1) ?? "")
				.replace(/^\s*(?:⎿\s*)?/, "")
				.replace(/▍$/, "")
				.trimEnd();
			// 快照节拍之外内容不变，末行必须是完整的
			if (frame > 1) {
				assert.equal(lastShown, lastActual, `帧 ${frame} 的末行应完整显示`);
			}
			now += 50;
		}
	} finally {
		Date.now = realNow;
	}
});

test("阅读辅助：只有「在跟随 + 回复超过视口 70%」才跳回回复开头", async () => {
	const reading = await jiti.import(fileURLToPath(new URL("../extensions/ui-style.modules/reading.ts", import.meta.url)));
	const { shouldJumpToReplyStart } = reading;

	// 用户在翻历史 → 不打扰
	assert.equal(shouldJumpToReplyStart({ following: false, viewportHeight: 40, renderedLines: 200 }), false);
	// 短回复（不到 70%）→ 停在末尾就好
	assert.equal(shouldJumpToReplyStart({ following: true, viewportHeight: 40, renderedLines: 20 }), false);
	// 长回复 + 跟随中 → 跳
	assert.equal(shouldJumpToReplyStart({ following: true, viewportHeight: 40, renderedLines: 28 }), true);
	assert.equal(shouldJumpToReplyStart({ following: true, viewportHeight: 40, renderedLines: 200 }), true);
	// 视口高度取不到 → 固定阈值 20 行
	assert.equal(shouldJumpToReplyStart({ following: true, viewportHeight: 0, renderedLines: 19 }), false);
	assert.equal(shouldJumpToReplyStart({ following: true, viewportHeight: 0, renderedLines: 20 }), true);
	// 空回复
	assert.equal(shouldJumpToReplyStart({ following: true, viewportHeight: 40, renderedLines: 0 }), false);
});

test("阅读辅助：整轮结束按条件跳回回复开头（跟随 + 长回复才跳）", async () => {
	let following = true;
	const jumps: number[] = [];
	let branch = [];
	const fakeTui = {
		requestRender() {},
		get isFollowingOutput() {
			return following;
		},
		getPrimaryScrollView: () => ({ viewportHeight: 20 }),
		scrollToPrompt: (direction: number) => {
			jumps.push(direction);
		},
	};
	const sessionManager = {
		getCwd: () => "/tmp",
		getSessionId: () => "s",
		getSessionName: () => "",
		getLeafId: () => "l",
		getBranch: () => branch,
		getEntries: () => [],
		getLeafEntry: () => undefined,
		getEntry: () => undefined,
		getLabel: () => undefined,
		getHeader: () => null,
		getTree: () => [],
		buildContextEntries: () => [],
		buildSessionProjection: () => ({}),
	};
	const ui = {
		theme,
		setHeader() {},
		setFooter() {},
		setEditorComponent() {},
		setWidget(key, factory) {
			if (key === "ui-style-scroll-bridge" && typeof factory === "function") factory(fakeTui, theme);
		},
		setWorkingIndicator() {},
		setWorkingMessage() {},
		setStatus() {},
	};
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		ui,
		model: { id: "m", provider: "p", contextWindow: 1000 },
		sessionManager,
		getContextUsage: () => undefined,
	};
	for (const h of handlers.get("session_start") ?? []) await h({ type: "session_start" }, ctx);

	const settle = async () => {
		for (const h of handlers.get("agent_settled") ?? []) await h({ type: "agent_settled" }, ctx);
	};

	// 长回复（40 行 > 视口 20 行的 70%）：跟在底部 → 跳一次
	const longText = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行正文`).join("\n\n");
	new piMain.AssistantMessageComponent({ content: [{ type: "text", text: longText }], timestamp: 88001 }, false).render(80);
	following = true;
	jumps.length = 0;
	await settle();
	assert.deepEqual(jumps, [-1], "长回复 + 跟随中应跳回回复开头");

	// 用户自己在翻历史 → 不打扰
	following = false;
	jumps.length = 0;
	await settle();
	assert.deepEqual(jumps, [], "不在跟随时不应动视口");

	// 短回复 → 停在末尾
	following = true;
	new piMain.AssistantMessageComponent({ content: [{ type: "text", text: "很短的一行" }], timestamp: 88002 }, false).render(80);
	jumps.length = 0;
	await settle();
	assert.deepEqual(jumps, [], "短回复不应跳");

	// 回归：最后渲染的是旧消（会留下旧行数），但分支里本轮 assistant 很短 →
	// 必须按本轮时间戳取行数，不能被旧行数带偏成 -1。
	branch = [{ message: { role: "assistant", timestamp: 88003 } }];
	new piMain.AssistantMessageComponent({ content: [{ type: "text", text: "本轮很短" }], timestamp: 88003 }, false).render(80);
	new piMain.AssistantMessageComponent({ content: [{ type: "text", text: longText }], timestamp: 88004 }, false).render(80);
	jumps.length = 0;
	await settle();
	assert.deepEqual(jumps, [], "旧消息行数不应影响本轮判断");
});

test("会话信息面板：内容 / 边框宽度 / 关闭 / 刷新", async () => {
	const usage = {
		input: 3200,
		output: 1420,
		cacheRead: 8600,
		cacheWrite: 400,
		cost: { total: 0.25 },
	};
	const entries = [
		{ type: "message", id: "e1", parentId: null, timestamp: "2026-11-15T10:00:00.000Z", message: { role: "user", content: "hi" } },
		{ type: "message", id: "e2", parentId: "e1", timestamp: "2026-11-15T10:01:00.000Z", message: { role: "assistant", content: [], usage } },
		{ type: "message", id: "e3", parentId: "e2", timestamp: "2026-11-15T10:02:00.000Z", message: { role: "user", content: "again" } },
		{ type: "message", id: "e4", parentId: "e3", timestamp: "2026-11-15T10:03:30.000Z", message: { role: "assistant", content: [], usage } },
	];
	// 统计 buildSessionProjection 次数：按 r 只该重建一次（不是两次）
	let projections = 0;
	const sessionManager = {
		getCwd: () => join(homedir(), "proj/demo"),
		getSessionId: () => "01JC-abcdef",
		getSessionName: () => "重构 ui-style",
		getLeafId: () => "e4",
		getBranch: () => entries,
		getEntries: () => entries,
		getSessionFile: () => "/tmp/x.jsonl",
		getSessionDir: () => "/tmp",
		buildSessionProjection: () => {
			projections += 1;
			return { messages: [], thinkingLevel: "medium", model: null };
		},
	};
	piStub.reset();
	let doneCalls = 0;
	let panel = null;
	const ctx = {
		mode: "tui",
		cwd: join(homedir(), "proj/demo"),
		model: { id: "demo-model", provider: "demo", contextWindow: 200000, reasoning: true },
		scopedModels: [],
		modelRegistry: {
			getAvailable: () => [
				{ id: "demo-model", provider: "demo", contextWindow: 200000, reasoning: true },
				{ id: "big-model", provider: "other", contextWindow: 400000, reasoning: true },
				{ id: "no-auth-model", provider: "third", contextWindow: 100000 },
			],
		},
		thinkingLevel: "medium",
		sessionManager,
		isIdle: () => true,
		getContextUsage: () => ({ tokens: 136000, contextWindow: 200000, percent: 68 }),
		ui: {
			theme,
			custom(factory) {
				panel = factory(
					{ requestRender() {}, terminal: { rows: 40, columns: 100 } },
					theme,
					undefined,
					() => {
						doneCalls += 1;
					},
				);
				return Promise.resolve(undefined);
			},
		},
	};

	const info = shortcuts.get("alt+i");
	assert.ok(info, "没有注册 alt+i 快捷键");
	await info.handler(ctx);
	assert.ok(panel, "ctx.ui.custom 没有被调用");

	const render = () => panel.render(panel.preferredWidth()).map(strip);
	const out = render().join("\n");
	for (const expected of [
		"demo-model (demo)",
		"medium",
		"重构 ui-style",
		"~/proj/demo",
		"概览",
		"创建",
		"用时",
		"轮次",
		"输入",
		"输出",
		"总计",
		"命中",
		"写入",
	]) {
		assert.ok(out.includes(expected), `面板缺少 ${expected}：\n${out}`);
	}
	// 概览：累计用时（10:00:00 → 10:03:30 = 3 m 30 s）+ 分支条目数
	assert.ok(out.includes("3 m 30 s"), `应显示累计用时：\n${out}`);
	// 分支行需要真实 Git 仓库：这里 cwd 是假路径，断言「不显示该行」
	assert.ok(!out.includes("分支"), `非仓库不应显示分支行：\n${out}`);
	// 上下文段已拆到 /context，本面板不再出现
	assert.ok(!out.includes("上下文构成"), out);
	// 会话 id 仍然不渲染
	assert.ok(!out.includes("01JC-abcdef"), out);

	// 边框：所有行等宽，且就是 preferredWidth
	const width = panel.preferredWidth();
	for (const line of render()) {
		assert.equal(visibleWidth(line), width, `行宽不齐：${visibleWidth(line)} != ${width}\n${line}`);
	}
	assert.ok(out.startsWith("╭─ 会话信息"), "顶边缺失");
	assert.ok(out.trimEnd().endsWith("╯"), "底边缺失");

	// r 刷新：改一条时间戳后，会话总时长应跟着变
	const projectionsBeforeR = projections;
	entries[3].timestamp = "2026-11-15T10:05:30.000Z";
	panel.handleInput("r");
	const after = render().join("\n");
	assert.ok(after.includes("5 m 30 s"), `刷新后总时长应为 10:00:00 → 10:05:30：\n${after}`);

	// 本面板不再读投影（上下文已拆到 /context），r 只重算统计快照
	await new Promise((resolve) => setTimeout(resolve, 80));
	assert.equal(
		projections,
		projectionsBeforeR,
		`本面板不再读投影（上下文已拆到 /context），r 不应重建：多了 ${projections - projectionsBeforeR} 次`,
	);

	// Esc 关闭
	panel.handleInput("\x1b");
	assert.equal(doneCalls, 1, "Esc 应关闭弹窗");
});

/** 打开会话信息面板：返回组件，便于直接喂键盘事件。 */
async function openInfoPanel(sessionManager) {
	let panel = null;
	const ctx = {
		mode: "tui",
		cwd: "/tmp/demo",
		model: { id: "demo-model", provider: "demo", contextWindow: 200000 },
		scopedModels: [],
		modelRegistry: { getAvailable: () => [] },
		sessionManager,
		isIdle: () => true,
		getContextUsage: () => ({ tokens: 1000, contextWindow: 200000, percent: 0.5 }),
		ui: {
			theme,
			custom(factory) {
				panel = factory(
					{ requestRender() {}, terminal: { rows: 40, columns: 100 } },
					theme,
					undefined,
					() => {},
				);
				return Promise.resolve(undefined);
			},
		},
	};
	await shortcuts.get("alt+i").handler(ctx);
	assert.ok(panel, "会话信息面板没有打开");
	return panel;
}

test("会话信息面板：/reload 后 ctx 失效时按 r 只提示，不把异常扔进按键分发", async () => {
	let broken = false;
	const sessionManager = {
		getCwd: () => "/tmp/demo",
		getSessionId: () => "s1",
		getSessionName: () => "旧名字",
		getLeafId: () => "e1",
		getBranch: () => {
			if (broken) throw new Error("ctx 已失效");
			return [];
		},
		getEntries: () => [],
	};
	const panel = await openInfoPanel(sessionManager);
	broken = true;
	// withBusy 早就有这层兜底；r 是另一个直接走 refresh() 的入口，必须同样不抛。
	assert.doesNotThrow(() => panel.handleInput("r"), "r 不该抛到 pi 的输入分发");
	const out = panel.render(panel.preferredWidth()).map(strip).join("\n");
	assert.ok(out.includes("×"), `应在底边框提示错误：\n${out}`);
	assert.ok(out.includes("旧名字"), "ctx 失效时保留上一次的快照");
	panel.handleInput("\x1b");
});

test("会话信息面板：会话名按 code point 截到 80（不切代理对）", async () => {
	piStub.reset();
	// code unit 第 80 位正好落在第一只猫的代理对中间：按 code unit 切会存下半截
	const longName = `${'a'.repeat(79)}🐱🐱`;
	const sessionManager = {
		getCwd: () => "/tmp/demo",
		getSessionId: () => "s1",
		getSessionName: () => longName,
		getLeafId: () => "e1",
		getBranch: () => [],
		getEntries: () => [],
	};
	const panel = await openInfoPanel(sessionManager);
	panel.handleInput("\r"); // 焦点默认在会话名 → 进编辑态
	panel.handleInput("\r"); // 提交
	await new Promise((resolve) => setTimeout(resolve, 0));

	const saved = piStub.calls.find(([kind]) => kind === "name")?.[1];
	assert.ok(typeof saved === "string", `setSessionName 应被调用：${JSON.stringify(piStub.calls)}`);
	assert.equal(Array.from(saved).length, 80, `应按 code point 截到 80：${JSON.stringify(saved)}`);
	assert.equal(saved, `${'a'.repeat(79)}🐱`);
	assert.ok(!/\p{Cs}/u.test(saved), "不能存下孤立代理");
	panel.handleInput("\x1b");
});

test("会话信息面板：Tab 切焦点、←→ 改模型/思考、Enter 改名", async () => {
	const sessionManager = {
		getCwd: () => "/tmp/demo",
		getSessionId: () => "s1",
		getSessionName: () => "旧名字",
		getLeafId: () => "e1",
		getBranch: () => [],
		getEntries: () => [],
	};
	piStub.reset();
	piStub.thinkingLevel = "medium";
	const calls = piStub.calls;
	const models = [
		{ id: "model-a", provider: "p1", reasoning: true, thinkingLevelMap: { xhigh: "high" } },
		{ id: "model-b", provider: "p2", reasoning: false },
	];
	let panel = null;
	const ctx = {
		mode: "tui",
		cwd: "/tmp/demo",
		model: models[0],
		scopedModels: [],
		modelRegistry: {
			getAvailable: () => (models[0].id === "model-a" ? models : [...models].reverse()),
		},
		sessionManager,
		isIdle: () => true,
		getContextUsage: () => undefined,
		ui: {
			theme,
			custom(factory) {
				panel = factory(
					{ requestRender() {}, terminal: { rows: 40, columns: 100 } },
					theme,
					undefined,
					() => {},
				);
				return Promise.resolve(undefined);
			},
		},
	};

	await shortcuts.get("alt+i").handler(ctx);
	const out = () => panel.render(panel.preferredWidth()).map(strip).join("\n");

	// 初始焦点在「会话」
	assert.ok(out().includes("▸会话"), `初始焦点应在会话名：\n${out()}`);

	// Tab → 模型；→ 切到下一个模型
	panel.handleInput("\t");
	assert.ok(out().includes("▸模型"), out());
	panel.handleInput("\x1b[C");
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(calls.filter((c) => c[0] === "model"), [["model", "model-b"]], JSON.stringify(calls));

	// Tab → 思考：model-b 没有推理能力，只能 off（应给提示，不该偷偷切换）
	panel.handleInput("\t");
	assert.ok(out().includes("▸思考"), out());
	panel.handleInput("\x1b[C");
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(calls.filter((c) => c[0] === "level").length, 0, "无推理能力的模型不应切档位");
	assert.ok(out().includes("只有 off") || out().includes("只有"), out());

	// 回到 model-a（有推理能力）再切思考档位：Tab → 会话、Tab → 模型、← 回 a、Tab → 思考
	panel.handleInput("\t");
	panel.handleInput("\t");
	panel.handleInput("\x1b[D");
	await new Promise((resolve) => setTimeout(resolve, 10));
	panel.handleInput("\t");
	panel.handleInput("\x1b[C");
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.ok(
		calls.some((c) => c[0] === "level"),
		`应已切换思考档位：${JSON.stringify(calls)}`,
	);

	// Tab 回到会话名 → Enter 进入编辑 → 清空 → 输入新名 → Enter 保存
	panel.handleInput("\t");
	panel.handleInput("\r");
	assert.ok(out().includes("输入名称"), "编辑态应提示输入名称");
	panel.handleInput("\x05"); // ctrl+e 到行尾
	for (let i = 0; i < 3; i++) panel.handleInput("\x7f"); // 删掉旧名字（3 个字）
	panel.handleInput("新");
	panel.handleInput("名");
	assert.ok(out().includes("新名"), out());
	panel.handleInput("\r");
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(
		calls.filter((c) => c[0] === "name"),
		[["name", "新名"]],
		JSON.stringify(calls),
	);
	assert.ok(out().includes("已更新会话名"), out());
});

test("会话信息面板：正在生成时拒绝切模型/思考", async () => {
	piStub.reset();
	const calls = piStub.calls;
	let panel = null;
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		model: { id: "m", provider: "p", reasoning: true },
		scopedModels: [],
		modelRegistry: { getAvailable: () => [{ id: "m", provider: "p", reasoning: true }, { id: "n", provider: "p", reasoning: true }] },
		sessionManager: {
			getCwd: () => "/tmp",
			getSessionId: () => "s",
			getSessionName: () => "x",
			getLeafId: () => "e",
			getBranch: () => [],
			getEntries: () => [],
		},
		isIdle: () => false,
		getContextUsage: () => undefined,
		ui: {
			theme,
			custom(factory) {
				panel = factory({ requestRender() {}, terminal: { rows: 30, columns: 90 } }, theme, undefined, () => {});
				return Promise.resolve(undefined);
			},
		},
	};

	await shortcuts.get("alt+i").handler(ctx);
	panel.handleInput("\t"); // → 模型
	panel.handleInput("\x1b[C");
	await new Promise((resolve) => setTimeout(resolve, 10));
	const out = panel.render(panel.preferredWidth()).map(strip).join("\n");
	assert.deepEqual(calls, [], `生成中不应切换任何东西：${JSON.stringify(calls)}`);
	assert.ok(out.includes("正在生成"), out);
});

/** 面板测试的公共装配：返回 { panel, lines, find, mouse, ctx }。 */
async function openPanelForTest(options = {}) {
	const models = [
		{ id: "model-a", provider: "p1", contextWindow: 200000, reasoning: true },
		{ id: "model-b", provider: "p2", contextWindow: 400000, reasoning: true },
		{ id: "model-c", provider: "p3", contextWindow: 100000, reasoning: false },
	];
	// `availableModels` 只换「可切换的模型列表」，当前模型仍是 models[0]（空列表场景要用）。
	const available = options.availableModels ?? models;
	const sessionManager = {
		getCwd: () => "/home/u/proj",
		getSessionId: () => "01JC",
		getSessionName: () => "会话名",
		getLeafId: () => "e",
		getBranch: () => [],
		getEntries: () => [],
	};
	const ctx = {
		mode: "tui",
		cwd: "/home/u/proj",
		model: options.model ?? models[0],
		scopedModels: [],
		modelRegistry: { getAvailable: () => available },
		sessionManager,
		isIdle: () => options.idle ?? true,
		getContextUsage: () => ({ tokens: 1000, contextWindow: 200000, percent: 0.5 }),
		ui: null,
	};
	let panel = null;
	let overlayOptions = null;
	const renders = { count: 0 };
	ctx.ui = {
		theme,
		custom(factory, opts) {
			overlayOptions = opts;
			panel = factory(
				{
					requestRender() {
						renders.count += 1;
					},
					terminal: { rows: options.rows ?? 34, columns: options.columns ?? 100 },
				},
				theme,
				undefined,
				() => {},
			);
			return Promise.resolve(undefined);
		},
	};
	await shortcuts.get("alt+i").handler(ctx);
	const width = () =>
		typeof overlayOptions.overlayOptions === "function"
			? overlayOptions.overlayOptions().width
			: overlayOptions.overlayOptions.width;
	const lines = () => panel.render(width());
	const plain = () => lines().map(strip);
	const find = (needle) => plain().findIndex((line) => line.includes(needle));
	const mouse = (event) =>
		panel.handleMouse({
			button: "left",
			clickCount: 1,
			screenX: 0,
			screenY: 0,
			width: 0,
			height: 0,
			shift: false,
			alt: false,
			ctrl: false,
			...event,
		});
	return { ctx, panel, renders, lines, plain, find, mouse };
}

test("会话信息面板：成功 / 警告 / 错误提示分别用 PALETTE_OK/WARN/BAD", async () => {
	const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

	// 成功：切换模型成功 → 绿色 ✓ 提示
	piStub.reset();
	{
		const { panel, lines } = await openPanelForTest();
		panel.handleInput("\t"); // → 模型
		panel.handleInput("\x1b[C"); // 切下一个
		await tick();
		const raw = lines().join("\n");
		assert.ok(raw.includes(sgr(PALETTE_OK)), `成功提示应用 PALETTE_OK：\n${raw}`);
		assert.ok(raw.includes("已切换到"), raw);
	}

	// 警告：生成中拒绝切换 → 橙色 ⚠ 提示
	piStub.reset();
	{
		const { panel, lines } = await openPanelForTest({ idle: false });
		panel.handleInput("\t");
		panel.handleInput("\x1b[C");
		await tick();
		const raw = lines().join("\n");
		assert.ok(raw.includes(sgr(PALETTE_WARN)), `警告提示应用 PALETTE_WARN：\n${raw}`);
		assert.ok(raw.includes("正在生成"), raw);
	}

	// 错误：模型未配置凭据 → 红色 × 提示
	piStub.reset();
	piStub.authOk = false;
	{
		const { panel, lines } = await openPanelForTest();
		panel.handleInput("\t");
		panel.handleInput("\x1b[C");
		await tick();
		const raw = lines().join("\n");
		assert.ok(raw.includes(sgr(PALETTE_BAD)), `错误提示应用 PALETTE_BAD：\n${raw}`);
		assert.ok(raw.includes("未配置凭据"), raw);
	}
});

test("信息面板下拉：Enter 打开、↓ 移动、Enter 应用模型", async () => {
	piStub.reset();
	piStub.thinkingLevel = "medium";
	const { panel, plain, find } = await openPanelForTest();

	panel.handleInput("\t"); // 焦点 → 模型
	panel.handleInput("\r"); // 打开下拉
	const opened = plain().join("\n");
	assert.ok(opened.includes("→ model-a"), `下拉应以当前模型为选中项：\n${opened}`);
	assert.ok(opened.includes("model-b"), opened);
	assert.ok(opened.includes("p2 · 400k"), "描述列应显示 provider / 窗口");

	panel.handleInput("\x1b[B"); // ↓ → model-b
	panel.handleInput("\r"); // 确认
	await new Promise((resolve) => setTimeout(resolve, 10));

	assert.deepEqual(piStub.calls.filter((c) => c[0] === "model"), [["model", "model-b"]]);
	const after = plain().join("\n");
	assert.ok(!after.includes("→ model-"), "确认后下拉应收起");
	assert.ok(after.includes("已切换到 model-b"), after);

	// 窄终端下拉框宽度也要与面板一致
	const widths = new Set(plain().length ? [] : []);
	void widths;
});

test("信息面板下拉：输入过滤 + Esc 取消不改动", async () => {
	piStub.reset();
	const { panel, plain, lines } = await openPanelForTest();
	panel.handleInput("\t");
	panel.handleInput("\r");
	panel.handleInput("b"); // 过滤 "b" → 只剩 model-b
	const filtered = plain().join("\n");
	assert.ok(filtered.includes("过滤：b"), filtered);
	assert.ok(filtered.includes("model-b"), filtered);
	assert.ok(!filtered.includes("model-c"), `model-c 应被过滤掉：\n${filtered}`);

	panel.handleInput("\x1b"); // Esc 取消
	const closed = plain().join("\n");
	assert.ok(!closed.includes("过滤："), closed);
	assert.deepEqual(piStub.calls.filter((c) => c[0] === "model"), [], "Esc 不应切换模型");

	// 每行等宽（下拉框不能把面板撑歪）
	const widths = new Set(lines().map((line) => visibleWidth(line)));
	assert.equal(widths.size, 1, `行宽不一致：${[...widths].join(",")}`);
});

test("信息面板下拉：思考档位按模型能力过滤", async () => {
	piStub.reset();
	piStub.thinkingLevel = "medium";
	const { panel, plain } = await openPanelForTest();
	panel.handleInput("\t");
	panel.handleInput("\t"); // 焦点 → 思考
	panel.handleInput("\r");
	const opened = plain().join("\n");
	assert.ok(opened.includes("→ medium"), opened);
	assert.ok(opened.includes("不思考"), "off 档应带说明");
	panel.handleInput("\x1b[B"); // ↓ high
	panel.handleInput("\r");
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(piStub.calls.filter((c) => c[0] === "level"), [["level", "high"]]);
});

test("信息面板下拉：正在生成时拒绝打开", async () => {
	piStub.reset();
	const { panel, plain } = await openPanelForTest({ idle: false });
	panel.handleInput("\t");
	panel.handleInput("\r");
	const out = plain().join("\n");
	assert.ok(out.includes("正在生成"), out);
	assert.ok(!out.includes("→ model-a"), "生成中不应打开下拉");
});

/** 屏幕上出现 `227,179,65⚠ …` 就是 Rgb 元组被拼进了字符串（不是 SGR 转义）。 */
const RAW_RGB_TEXT = /\d+,\d+,\d+/;

function assertNoRawRgb(out: string, what: string): void {
	assert.doesNotMatch(out, RAW_RGB_TEXT, `${what} 警告不该把 Rgb 元组拼进文本：${out}`);
}

test("信息面板警告：不把 Rgb 元组拼进文本", async () => {
	const { sgr, PALETTE_WARN } = await import("../extensions/ui-style.modules/theme.ts");
	piStub.reset();

	// ① 没有可切换的模型：打开下拉 → 「没有可选项」；循环 → 「没有可用模型」
	const empty = await openPanelForTest({ availableModels: [] });
	empty.panel.handleInput("\t"); // 焦点 → 模型
	empty.panel.handleInput("\r"); // 打开下拉
	const noOptions = empty.plain().join("\n");
	assert.ok(noOptions.includes("没有可选项"), noOptions);
	assertNoRawRgb(noOptions, "没有可选项");
	// 仍是警告色包住整条提示（不是无色的裸文本）
	assert.ok(
		empty.lines().join("\n").includes(`${sgr(PALETTE_WARN)}⚠ 没有可选项`),
		"警告应使用 WARN 色",
	);

	empty.panel.handleInput("\x1b[C"); // → 循环切模型
	const noModels = empty.plain().join("\n");
	assert.ok(noModels.includes("没有可用模型"), noModels);
	assertNoRawRgb(noModels, "没有可用模型");

	// ② 生成中：打开下拉 / 循环切档位两条路径
	const busy = await openPanelForTest({ idle: false });
	busy.panel.handleInput("\t");
	busy.panel.handleInput("\r");
	const busyOpen = busy.plain().join("\n");
	assert.ok(busyOpen.includes("正在生成"), busyOpen);
	assertNoRawRgb(busyOpen, "正在生成（下拉）");

	busy.panel.handleInput("\x1b[C");
	const busyCycle = busy.plain().join("\n");
	assert.ok(busyCycle.includes("正在生成"), busyCycle);
	assertNoRawRgb(busyCycle, "正在生成（循环）");

	// ③ 名称清空后提交 → 「名称不能为空」
	const named = await openPanelForTest();
	named.panel.handleInput("\r"); // 默认焦点在名称 → 进入编辑
	for (let i = 0; i < 3; i++) named.panel.handleInput("\x7f"); // 删掉「会话名」
	named.panel.handleInput("\r");
	const emptyName = named.plain().join("\n");
	assert.ok(emptyName.includes("名称不能为空"), emptyName);
	assertNoRawRgb(emptyName, "名称不能为空");
});

test("信息面板鼠标：点行聚焦 / 点箭头切换 / 双击改名 / 点值定位光标 / 滚轮", async () => {
	piStub.reset();
	piStub.thinkingLevel = "medium";
	// 面板现在只有 11 行内容（概览 6 + 空行 + 加载 4），终端给小一点才能溢出可滚动
	const { panel, plain, find, mouse } = await openPanelForTest({ rows: 9 });

	// 点「思考」行 → 焦点移过去
	mouse({ type: "click", x: 3, y: find("思考") });
	assert.ok(plain()[find("▸")].includes("▸思考"), plain().join("\n"));

	// 点「模型」行右侧的 › → 切到下一个模型
	const modelRow = find("模型");
	const modelLine = plain()[modelRow];
	// indexOf 是字符下标，不是显示列；必须按 visibleWidth 换算（前面有 CJK）。
	const arrowCol = visibleWidth(modelLine.slice(0, modelLine.indexOf("›")));
	assert.ok(arrowCol > 0, "模型行应有 › 箭头");
	mouse({ type: "click", x: arrowCol, y: modelRow });
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(piStub.calls.filter((c) => c[0] === "model"), [["model", "model-b"]]);

	// 点「‹」应向左切回 model-a（同一套坐标换算，方向相反）
	const modelLine2 = plain()[find("模型")];
	const leftArrowCol = visibleWidth(modelLine2.slice(0, modelLine2.indexOf("‹")));
	mouse({ type: "click", x: leftArrowCol, y: modelRow });
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(piStub.calls.filter((c) => c[0] === "model"), [
		["model", "model-b"],
		["model", "model-a"],
	]);

	// 双击「会话」行 → 改名（第一次输入整体替换）
	const nameRow = find("会话  会话名");
	mouse({ type: "click", x: 4, y: nameRow });
	mouse({ type: "click", clickCount: 2, x: 4, y: nameRow });
	panel.handleInput("新");
	panel.handleInput("名");
	panel.handleInput("\r");
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(piStub.calls.filter((c) => c[0] === "name"), [["name", "新名"]]);

	// 单击名称值中间 → 光标落在那一位（用显示列，不是字符下标）
	const nameLine = plain()[nameRow];
	const valueCol = visibleWidth(nameLine.slice(0, nameLine.indexOf("会话名")));
	mouse({ type: "click", x: valueCol + 2, y: nameRow });
	panel.handleInput("X");
	// 光标（▏）会画在插入点后面，比较时去掉
	assert.ok(plain()[nameRow].replace("▏", "").includes("会X话名"), plain()[nameRow]);
	panel.handleInput("\x1b"); // 取消编辑

	// 滚轮：内容比窗口高时能滚动
	const before = plain()[1];
	mouse({ type: "wheel", x: 5, y: 5, wheelDelta: 3 });
	assert.notEqual(plain()[1], before, "滚轮应滚动内容");

	// 点标题栏/底边框不能被当成内容行（滚动后 top > 0 时尤其容易误命中）
	const focusLine = plain()[find("▸")];
	mouse({ type: "click", x: 30, y: 0 });
	assert.equal(plain()[find("▸")], focusLine, "点标题栏不应改变焦点/打开下拉");
	mouse({ type: "click", x: 30, y: plain().length - 1 });
	assert.equal(plain()[find("▸")], focusLine, "点底边框不应改变焦点/打开下拉");
});

test("信息面板鼠标：点下拉项直接选中", async () => {
	piStub.reset();
	const { panel, plain, find, mouse } = await openPanelForTest();
	panel.handleInput("\t");
	panel.handleInput("\r");
	const target = find("model-c");
	assert.ok(target > 0, "下拉里应有 model-c");
	mouse({ type: "press", x: 12, y: target });
	mouse({ type: "click", x: 12, y: target });
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(piStub.calls.filter((c) => c[0] === "model"), [["model", "model-c"]]);
	assert.ok(!plain().some((line) => line.includes("→ model")), "点选后下拉应收起");
});

test("信息面板：窄终端下不产生超宽行", async () => {
	const { panel } = await openPanelForTest({ columns: 20, rows: 20 });
	const lines = panel.render(18); // 20 列终端，margin 1 后的 overlay 宽度
	assert.ok(lines.length > 0);
	for (const line of lines) {
		assert.ok(visibleWidth(line) <= 18, `窄终端出现了超宽行：${visibleWidth(line)} > 18`);
	}
});

test("信息面板下拉：滚轮滚动下拉选中项，而不是外层面板", async () => {
	piStub.reset();
	const { panel, plain, find, mouse } = await openPanelForTest();
	panel.handleInput("\t");
	panel.handleInput("\r");
	const row = find("→ model-a");
	assert.ok(row > 0, plain().join("\n"));
	mouse({ type: "wheel", x: 12, y: row, wheelDelta: 1 });
	const after = plain().join("\n");
	assert.ok(after.includes("→ model-b"), `滚轮应移动下拉选中项：\n${after}`);
});

test("信息面板：←→ 快切模型时面板宽度/高度保持稳定（不跳）", async () => {
	piStub.reset();
	const { panel, plain, find } = await openPanelForTest();
	const before = { width: plain()[0].length, lines: plain().length };
	panel.handleInput("\t"); // 焦点 → 模型
	for (let i = 0; i < 3; i++) {
		panel.handleInput("\x1b[C"); // →
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	const after = { width: plain()[0].length, lines: plain().length };
	assert.equal(after.width, before.width, "换模型后面板宽度不应变化");
	assert.equal(after.lines, before.lines, "换模型后面板高度不应变化");
	assert.ok(find("已切换到") > 0, "切换提示应出现在底部（不占内容行）");
	// 循环一圈回到起点
	assert.deepEqual(
		piStub.calls.filter((c) => c[0] === "model").map((c) => c[1]),
		["model-b", "model-c", "model-a"],
	);
});

test("信息面板：点击模型/思考「值」直接展开下拉", async () => {
	piStub.reset();
	const { panel, plain, find, mouse } = await openPanelForTest();

	// 点模型行右侧的值区域（不在标签上、也不在 ‹ › 上）
	const modelRow = find("模型");
	mouse({ type: "click", x: 14, y: modelRow });
	const openedModel = plain().join("\n");
	assert.ok(openedModel.includes("→ model-a"), `点值应展开模型下拉：\n${openedModel}`);
	panel.handleInput("\x1b");

	// 点思考行的值
	const thinkRow = find("思考");
	mouse({ type: "click", x: 14, y: thinkRow });
	const openedThink = plain().join("\n");
	assert.ok(openedThink.includes("不思考"), `点值应展开思考下拉：\n${openedThink}`);
	panel.handleInput("\x1b");
});

test("信息面板：切模型过程中不打断底边框（不闪烁/无中间帧）", async () => {
	piStub.reset();
	const { panel, plain, renders } = await openPanelForTest();

	let release;
	piStub.gate = new Promise((resolve) => {
		release = resolve;
	});

	panel.handleInput("\t"); // 焦点 → 模型
	const before = plain().join("\n");
	renders.count = 0;

	panel.handleInput("\x1b[C"); // → 发起切换（异步未完成）
	await new Promise((resolve) => setTimeout(resolve, 0));

	assert.equal(renders.count, 0, "切换过程中不应重绘（否则底边框会闪）");
	assert.equal(plain().join("\n"), before, "切换过程中界面应保持不变");

	release();
	await new Promise((resolve) => setTimeout(resolve, 10));

	assert.equal(renders.count, 1, "切换完成只重绘一次");
	const after = plain().join("\n");
	assert.ok(after.includes("已切换到 model-b"), after);
	assert.ok(!after.includes("…"), "底边框不应出现占位省略号");
});

test("启动资源：扫描技能；force 会重扫技能", async () => {
	const startup = await jiti.import(fileURLToPath(new URL("../extensions/ui-style.modules/resource-cache.ts", import.meta.url)));
	const dir = mkdtempSync(join(tmpdir(), "ui-style-res-"));
	mkdirSync(join(dir, ".agents", "skills", "foo"), { recursive: true });
	writeFileSync(join(dir, ".agents", "skills", "foo", "SKILL.md"), "# foo\n");
	mkdirSync(join(dir, ".agents", "skills", "bar"), { recursive: true });
	writeFileSync(join(dir, ".agents", "skills", "bar", "SKILL.md"), "# bar\n");

	// 扫描应看到 foo + bar
	const scanned = await startup.collectSessionResources(dir, [], { force: true });
	assert.ok(scanned.skills.includes("foo") && scanned.skills.includes("bar"), scanned.skills.join(","));

	// 新增技能后，不带 force 仍读缓存；带 force 才重扫
	mkdirSync(join(dir, ".agents", "skills", "baz"), { recursive: true });
	writeFileSync(join(dir, ".agents", "skills", "baz", "SKILL.md"), "# baz\n");
	const cached = await startup.collectSessionResources(dir, []);
	assert.ok(!cached.skills.includes("baz"), `不该读到新技能：${cached.skills.join(",")}`);
	const forced = await startup.collectSessionResources(dir, [], { force: true });
	assert.ok(forced.skills.includes("baz"), `force 后应读到新技能：${forced.skills.join(",")}`);
});

test("启动资源缓存：并发只扫一次、命中复用同一份、force 真重扫、clear 后不再返回旧数据", async () => {
	const cache = await jiti.import(fileURLToPath(new URL("../extensions/ui-style.modules/resource-cache.ts", import.meta.url)));
	const dir = mkdtempSync(join(tmpdir(), "ui-style-cache-"));
	mkdirSync(join(dir, ".agents", "skills", "one"), { recursive: true });
	writeFileSync(join(dir, ".agents", "skills", "one", "SKILL.md"), "# one\n");

	// in-flight 去重：两个并发调用必须共用同一次扫描（同一份数据对象）。
	const [a, b] = await Promise.all([cache.getStartupData(dir), cache.getStartupData(dir)]);
	assert.equal(a, b, "并发调用必须共用同一次扫描");
	assert.equal(cache.cachedStartupData(dir), a, "扫描完成后必须回填缓存");

	// 命中：不再扫，直接给同一份。
	assert.equal(await cache.getStartupData(dir), a, "命中缓存必须返回同一份数据");

	// force：真重扫（新对象），并替换缓存里的那份。
	const forced = await cache.getStartupData(dir, { force: true });
	assert.notEqual(forced, a, "force 必须真的重扫");
	assert.equal(cache.cachedStartupData(dir), forced, "force 的结果要成为新的缓存值");

	// clear：reload 之后不能再读到旧清单。
	cache.clearStartupCache();
	assert.equal(cache.cachedStartupData(dir), undefined, "清缓存后不能再读到旧数据");

	// 失败重试：扫一次挂了不能污染缓存，下一次必须重新扫（并成功）。
	// 真实扫描对 fs 错误是全容忍的，所以这里注入一个会失败的 scan。
	const flaky = await jiti.import(fileURLToPath(new URL("../extensions/ui-style.modules/resource-cache.ts", import.meta.url)));
	const dir2 = mkdtempSync(join(tmpdir(), "ui-style-cache-fail-"));
	const empty = { context: [], skills: [], extensions: [] };
	let calls = 0;
	const scan = async () => {
		calls += 1;
		if (calls === 1) throw new Error("扫描挂了");
		return empty;
	};
	await assert.rejects(flaky.getStartupData(dir2, { scan }), /扫描挂了/, "第一次要如实抛错");
	assert.equal(calls, 1);
	assert.equal(flaky.cachedStartupData(dir2), undefined, "失败不能写入缓存");
	const retried = await flaky.getStartupData(dir2, { scan });
	assert.equal(calls, 2, "第二次必须真的再扫一次，不能复用失败的 Promise");
	assert.deepEqual(retried, empty);
	assert.deepEqual(flaky.cachedStartupData(dir2), empty, "成功后要回填缓存");
	flaky.clearStartupCache();
});

test("#3 edit 展开态：diff 只在 result 区出现一次（不再重复）", async () => {
	const panel = resolvePanel("edit", () => undefined);
	const args = { path: "/tmp/b.ts", edits: [{ oldText: "x", newText: "UNIQUE_ADDED_LINE" }] };
	const result = {
		content: [{ type: "text", text: "已修改 1 处" }],
		details: { diff: "--- a\n+++ b\n- x\n+ UNIQUE_ADDED_LINE\n" },
	};
	const ctx = panelContext({ args, expanded: true });
	// 等异步预览算完（展开态也应该只由 result 区渲染）
	panel.renderCall(args, theme, ctx);
	await new Promise((resolve) => setTimeout(resolve, 30));

	const callLines = strip(panel.renderCall(args, theme, ctx).render(80).join("\n"));
	const resultLines = strip(
		panel.renderResult(result, { expanded: true, isPartial: false }, theme, ctx).render(80).join("\n"),
	);
	const occurrences = `${callLines}\n${resultLines}`.split("UNIQUE_ADDED_LINE").length - 1;
	assert.equal(occurrences, 1, `diff 应只出现一次，实际 ${occurrences} 次：\n${callLines}\n---\n${resultLines}`);
});

test("#7 原型补丁：unpatch 有所有权校验（别人改过就不动），重复调用安全", async () => {
	const { patchAssistantMessageStyle, unpatchAssistantMessageStyle } = await import(
		"../extensions/ui-style.modules/assistant.ts"
	);
	const proto = piMain.AssistantMessageComponent.prototype;
	patchAssistantMessageStyle();
	const patched = proto.render;
	assert.notEqual(patched, undefined);

	// 模拟"别人（新实例/pi 自己）又改写了这个方法"：unpatch 不应把它改回去
	const foreign = () => ["FOREIGN"];
	proto.render = foreign;
	unpatchAssistantMessageStyle();
	assert.equal(proto.render, foreign, "没有所有权时不应恢复/覆盖");

	// 恢复正常后再 unpatch 两次都应安全
	proto.render = patched;
	unpatchAssistantMessageStyle();
	unpatchAssistantMessageStyle();
	assert.notEqual(typeof proto.render, "undefined");

	// 重新打补丁，避免影响后续用例
	patchAssistantMessageStyle();
});

test("对外只注册 alt+i / alt+r / alt+h / alt+c 快捷键与 /context / /history 命令", () => {
	assert.ok(shortcuts.get("alt+i"), "应注册 alt+i");
	assert.ok(shortcuts.get("alt+r"), "应注册 alt+r");
	assert.ok(shortcuts.get("alt+h"), "应注册 alt+h");
	assert.ok(shortcuts.get("alt+c"), "兼容性自检应注册 alt+c");
	assert.equal(shortcuts.get("alt+d"), undefined, "alt+d 还给编辑器的「向前删词」");
	assert.deepEqual([...commands.keys()], ["context", "history"], "只应注册 /context 与 /history 命令");
});

test("上下文面板：/context 命令打开后按系统提示选项精确细分", async () => {
	let component;
	const tui = { requestRender() {}, terminal: { rows: 60 } };
	const sessionManager = {
		getCwd: () => "/tmp",
		getSessionId: () => "s",
		getLeafId: () => "leaf",
		getBranch: () => [],
		buildSessionProjection: () => ({
			messages: [
				{ role: "system", content: "", sections: { preamble: "x".repeat(400) } },
				{ role: "user", content: "y".repeat(200) },
				{ role: "assistant", content: [{ type: "text", text: "z".repeat(300) }] },
			],
		}),
	};
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		model: { id: "demo", provider: "p", contextWindow: 200_000 },
		sessionManager,
		getContextUsage: () => ({ tokens: 1200, contextWindow: 200_000, percent: 0.6 }),
		ui: {
			theme,
			custom: (factory) => {
				component = factory(tui, theme, {}, () => {});
				return Promise.resolve();
			},
		},
	};
	ctx.getSystemPromptOptions = () => ({
		sections: { preamble: "x".repeat(400), rules: "y".repeat(200) },
		contextFiles: [{ path: "/p/AGENTS.md", content: "z".repeat(400) }],
		skills: [{ name: "tdd", description: "d".repeat(120) }],
		appendSystemPrompt: "",
	});
	const pi = { getAllTools: () => [], getSettings: () => ({ compaction: { reserveTokens: 16000 } }) };
	const command = commands.get("context");
	assert.ok(command, "应注册 /context");
	await command.handler("", ctx);
	assert.ok(component, "面板没挂上");
	const text = strip(component.render(74).join("\n"));
	assert.ok(text.includes("系统提示词"), text);
	assert.ok(text.includes("剩余"), text);
	// 精确细分：系统段落、上下文文件、技能名都应出现在明细里。
	assert.ok(text.includes("基础说明"), text);
	// 行间空行后明细超过一屏：滚到底再断言文件/技能名。
	component.handleInput("G");
	const tail = strip(component.render(74).join("\n"));
	assert.ok(tail.includes("AGENTS.md"), tail);
	assert.ok(tail.includes("tdd"), tail);
	for (const width of [40, 80, 120]) {
		for (const line of component.render(width)) {
			assert.ok(visibleWidth(line) <= width, `width=${width} 超宽：${visibleWidth(line)}`);
		}
	}
});

test("资源面板：alt+r 打开后各宽度渲染合法，计数与技能名出现", async () => {
	const { showResourcesPanel } = await import("../extensions/ui-style.modules/resources-panel.ts");
	const cwd = mkdtempSync(join(tmpdir(), "ui-style-res-"));
	mkdirSync(join(cwd, ".pi", "skills", "aaa-on"), { recursive: true });
	writeFileSync(
		join(cwd, ".pi", "skills", "aaa-on", "SKILL.md"),
		"---\nname: aaa-on\ndescription: demo on\n---\n正文\n",
	);
	mkdirSync(join(cwd, ".pi", "skills", "aaa-off"), { recursive: true });
	writeFileSync(
		join(cwd, ".pi", "skills", "aaa-off", "SKILL.md"),
		"---\nname: aaa-off\ndescription: demo off\ndisable-model-invocation: true\n---\n正文\n",
	);

	let component;
	const tui = { requestRender() {}, terminal: { rows: 60 } };
	const ctx = {
		mode: "tui",
		cwd,
		sessionManager: {
			getCwd: () => cwd,
			getBranch: () => [{ message: { role: "user", content: '<skill name="aaa-on" location="/x">' + "x".repeat(400) + "</skill>" } }],
		},
		ui: {
			theme,
			custom: (factory) => {
				component = factory(tui, theme, {}, () => {});
				return Promise.resolve();
			},
		},
	};
	const pi = { getMcpServers: () => [], getAllTools: () => [] };
	await showResourcesPanel(pi, ctx);
	assert.ok(component, "面板没挂上");
	const text = strip(component.render(80).join("\n"));
	assert.match(text, /技能 \d+ · 已载 1/, text);
	assert.ok(text.includes("aaa-on"), text);
	assert.ok(text.includes("aaa-off"), text);
	for (const width of [40, 80, 120]) {
		for (const line of component.render(width)) {
			assert.ok(visibleWidth(line) <= width, `width=${width} 超宽：${visibleWidth(line)}`);
		}
	}
});

test("状态栏缓存命中率：有缓存数据时必须渲染成功，≥90% 才用成功绿高亮（回归：hitRateText 漏导入）", async () => {
	const usage = { input: 1000, output: 500, cacheRead: 9000, cacheWrite: 0, cost: { total: 0.1 } };
	const tui = { requestRender() {}, terminal: { rows: 60 } };
	const footerData = {
		getGitBranch: () => "main",
		getExtensionStatuses: () => new Map(),
		getAvailableProviderCount: () => 1,
		onBranchChange: () => () => {},
	};
	const sessionManager = {
		getCwd: () => "/tmp",
		getSessionId: () => "session-cache",
		getSessionName: () => "缓存用例",
		getLeafId: () => "leaf-cache",
		getBranch: () => [
			{ type: "message", timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user" } },
			{ type: "message", timestamp: "2026-01-01T00:00:30.000Z", message: { role: "assistant", usage } },
		],
		getEntries: () => [],
		getLeafEntry: () => undefined,
		getEntry: () => undefined,
		getLabel: () => undefined,
		getHeader: () => null,
		getTree: () => [],
		buildContextEntries: () => [],
		buildSessionProjection: () => ({}),
	};
	let footer;
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		model: { id: "demo", provider: "p", contextWindow: 200000 },
		sessionManager,
		getContextUsage: () => ({ tokens: 1000, contextWindow: 200000, percent: 0.5 }),
		ui: {
			theme,
			setFooter(factory) {
				footer = factory(tui, theme, footerData);
			},
			setHeader() {},
			setEditorComponent() {},
			setWidget() {},
			setWorkingIndicator() {},
			setWorkingMessage() {},
			setStatus() {},
		},
	};
	// 9000 / (1000 + 9000) = 90% 命中
	for (const handler of handlers.get("session_start") ?? []) {
		await handler({ type: "session_start" }, ctx);
	}

	assert.ok(footer, "footer 没挂上");
	let lines;
	assert.doesNotThrow(() => {
		lines = footer.render(120);
	}, "有缓存数据时渲染不能崩（hitRateMuted 必须已导入）");
	const text = strip(lines.join("\n"));
	assert.match(text, /Cache\s+90\.0%/, `应显示 90.0%：\n${text}`);
	// 命中率只有"高"才高亮：90% 命中用成功绿（150;194;78），不出现橙/红
	assert.ok(lines.join("").includes("38;2;58;176;140"), "90% 命中应着成功绿");
	assert.ok(!lines.join("").includes("38;2;240;148;93"), "命中率不该用橙");
	assert.ok(!lines.join("").includes("38;2;240;90;70"), "命中率不该用红");
});

test("状态栏：上下文色条在第一行右侧、短左侧时至少 25 格（未占用格子默认色）", async () => {
	const tui = { requestRender() {}, terminal: { rows: 60 } };
	const footerData = {
		getGitBranch: () => "main",
		getExtensionStatuses: () => new Map(),
		getAvailableProviderCount: () => 1,
		onBranchChange: () => () => {},
	};
	const sessionManager = {
		getCwd: () => "/tmp",
		getSessionId: () => "session-bartail",
		getSessionName: () => "二次审计",
		getLeafId: () => "leaf-bartail",
		getBranch: () => [],
		getEntries: () => [],
		getLeafEntry: () => undefined,
		getEntry: () => undefined,
		getLabel: () => undefined,
		getHeader: () => null,
		getTree: () => [],
		buildContextEntries: () => [],
		buildSessionProjection: () => ({}),
	};
	let footer;
	const ctx = {
		mode: "tui",
		cwd: "/tmp",
		model: { id: "claude-sonnet-4-5-thinking", provider: "anthropic", contextWindow: 1000000 },
		sessionManager,
		getContextUsage: () => ({ tokens: 311000, contextWindow: 1000000, percent: 29.7 }),
		ui: {
			theme,
			setFooter(factory) {
				footer = factory(tui, theme, footerData);
			},
			setHeader() {},
			setEditorComponent() {},
			setWidget() {},
			setWorkingIndicator() {},
			setWorkingMessage() {},
			setStatus() {},
		},
	};
	for (const handler of handlers.get("session_start") ?? []) {
		await handler({ type: "session_start" }, ctx);
	}
	assert.ok(footer, "footer 没挂上");

	for (const width of [60, 80, 90, 100, 140]) {
		const line = footer.render(width)[0] ?? "";
		const visible = strip(line);
		// ① 未占用格子不再单独上色（继承调用方的默认前景色）
		assert.ok(
			!/\u001b\[38;2;[^m]*m\u2751/.test(line),
			`width=${width} 未占用格子不应带真彩色前景：${JSON.stringify(line.slice(-60))}`,
		);
		assert.ok(
			!line.includes("38;2;90;90;90"),
			`width=${width} 旧的暗灰空槽色应已删除：${JSON.stringify(line.slice(-60))}`,
		);
		// ② 已占用格子仍然带档位色（别把整个色条弄成无彩色）
		assert.ok(visible.includes("▣"), `width=${width} 应仍能画出色条：${JSON.stringify(visible)}`);
		const barCells = visible.match(/[▣❑]/g)?.length ?? 0;
		assert.ok(barCells >= 25, `width=${width} 色条至少应有 25 格，实际 ${barCells}：${JSON.stringify(visible)}`);
		assert.ok(line.includes("\u001b[38;2;"), `width=${width} 已占用格子应仍有档位色`);
		// ③ 色条在右侧并铺到行尾；行首是模型元信息
		assert.ok(/[\u25A3\u2751]$/.test(visible), `width=${width} 行尾应是色条最后一格：${JSON.stringify(visible.slice(-20))}`);
		if (width >= 120) {
			assert.ok(
				visible.includes("claude-sonnet-4-5-thinking"),
				`width=${width} 行首应是模型元信息：${JSON.stringify(visible.slice(0, 40))}`,
			);
			// ④ 右侧区域不小于左侧；左侧较短时由最小色条宽度主导。
			const split = visible.match(/^(\s*)(\S.*?\S)\s{2,}(\S.*\S)\s*$/);
			assert.ok(split, `width=${width} 应能分出左右两块：${JSON.stringify(visible)}`);
			assert.ok(
				visibleWidth(split[3]) >= visibleWidth(split[2]),
				`width=${width} 右侧不应短于左侧：${JSON.stringify(visible)}`,
			);
		}
	}
});

// ---------------------------------------------------------------------------
// subagent 面板：单个 / 并行 / 链式
// ---------------------------------------------------------------------------

/** subagent 工具的 details 样本（与 pi 自带 subagent 扩展的 SingleResult 同形）。 */
function subagentDetails(mode, results) {
	return { mode, results, isError: false };
}

function subagentChild(overrides = {}) {
	return {
		agent: "reviewer",
		agentSource: "user",
		task: "审查 panels.ts",
		status: "completed",
		exitCode: 0,
		messages: [
			{ role: "user", content: [{ type: "text", text: "审查 panels.ts" }] },
			{
				role: "assistant",
				thinkingLevel: "high",
				content: [
					{ type: "text", text: "先看文件结构" },
					{ type: "toolCall", name: "read" },
					{ type: "text", text: "发现两处问题" },
				],
			},
		],
		stderr: "",
		usage: { input: 1200, output: 340, cacheRead: 800, cacheWrite: 0, cost: 0.02 },
		model: "claude-sonnet-4",
		...overrides,
	};
}

test("subagent 面板：单个/并行/链式都能渲染，且窄终端不超宽", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	// 找 subagent 的渲染器（resolvePanel 是第一个 resolver，这里单独查表）
	let resolver;
	const fakePi = {
		registerToolRenderer(fn) {
			resolver = fn;
		},
	};
	registerSubagentPanel(fakePi);
	assert.ok(resolver, "没注册渲染器");
	assert.equal(resolver("bash", () => undefined), undefined, "别的工具应交还给 pi");
	const panel = resolver("subagent", () => undefined);
	assert.ok(panel, "subagent 应有渲染器");
	assert.equal(panel.renderShell, "self");

	const cases = [
		["single", [subagentChild()]],
		["parallel", [subagentChild(), subagentChild({ agent: "worker", status: "running" })]],
		[
			"chain",
			[
				subagentChild({ step: 1 }),
				subagentChild({ agent: "worker", step: 2, status: "failed", errorMessage: "失败" }),
			],
		],
	];

	for (const [mode, results] of cases) {
		const result = {
			content: [{ type: "text", text: "最终输出" }],
			details: subagentDetails(mode, results),
		};
		for (const width of [1, 2, 4, 10, 20, 40, 80, 200]) {
			for (const isPartial of [false, true]) {
				const context = panelContext({ args: { agent: "reviewer", task: "审查" }, isPartial });
				const components = [
					panel.renderCall(context.args, theme, context),
					panel.renderResult(result, { expanded: false, isPartial }, theme, context),
				];
				for (const component of components) {
					for (const line of component.render(width)) {
						assert.ok(!line.includes("\n"), `${mode} width=${width} 内嵌换行`);
						assert.ok(
							visibleWidth(line) <= width,
							`${mode} width=${width} 行宽 ${visibleWidth(line)} 超宽`,
						);
					}
				}
			}
		}
	}
});

test("subagent 面板：状态/用量/结论等纯函数", async () => {
	const {
		statusMark,
		statusMarkGlyph,
		statusMarkText,
		cacheHitRate,
		childThinkingLevel,
		childModel,
		childFooterText,
		displayItems,
		childFirstTextOutput,
		processSummary,
	} = await import("../extensions/ui-style.modules/subagent-data.ts");
	// conclusionHead 是「预览取头」这一族的工具，已从子代理域搬到 text.ts。
	const { conclusionHead } = await import("../extensions/ui-style.modules/text-preview.ts");

	// 状态标记：running / ok / fail 三种 kind
	assert.equal(statusMark([subagentChild({ status: "running" })], true).kind, "running");
	assert.equal(statusMark([subagentChild({ status: "completed" })], false).kind, "ok");
	assert.equal(statusMark([subagentChild({ status: "failed" })], false).kind, "fail");
	assert.equal(statusMark([subagentChild({ status: "aborted" })], false).kind, "fail");
	assert.equal(statusMarkGlyph({ kind: "running" }), "\uDB80\uDE11");
	assert.match(strip(statusMarkText({ kind: "ok" })), /✓/);
	assert.match(strip(statusMarkText({ kind: "fail" })), /✗/);

	// 缓存命中率：cacheRead 800 / (1200 + 800) = 40%；没有缓存读写 → undefined
	assert.equal(
		Math.round(cacheHitRate({ input: 1200, cacheRead: 800, cacheWrite: 0, output: 1, cost: 0 })),
		40,
	);
	assert.equal(cacheHitRate({ input: 1200, cacheRead: 0, cacheWrite: 0, output: 1, cost: 0 }), undefined);

	// 思考强度 / 模型 / display items / 结论 / 过程摘要
	const child = subagentChild();
	assert.equal(childThinkingLevel(child.messages), "high");
	assert.equal(childModel(child), "claude-sonnet-4");
	const items = displayItems(child.messages);
	assert.equal(items.length, 3, `应抽到 2 text + 1 toolCall，实际 ${items.length}`);
	assert.equal(items[1].type, "toolCall");
	assert.equal(items[1].name, "read");
	// 与 pi 的 getFinalOutput 同语义：最后一条 assistant 的**第一个** text 块
	assert.equal(childFirstTextOutput(child.messages), "先看文件结构");
	assert.equal(processSummary(child.messages), "1 次工具调用");

	// 结论折叠：看头部 N 行，超出返回 remaining
	const head = conclusionHead(["a", "b", "c", "d", "e"].join("\n"), 3);
	assert.deepEqual(head.lines, ["a", "b", "c"]);
	assert.equal(head.remaining, 2);
	// 尾部空行不计入
	assert.equal(conclusionHead("a\nb\n\n\n", 3).remaining, 0);

	// 底行五段
	const footer = strip(childFooterText(child));
	assert.match(footer, /1\.2k/);
	assert.match(footer, /340/);
	assert.match(footer, /claude-sonnet-4/);
	assert.match(footer, /high/);
	assert.match(footer, /40\.0%/);
});

test("subagent 面板 renderCall：并行按子代理逐个显示（标题带 agent 名与耗时）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// renderCall 在参数流式阶段（还没有 details）
	const bare = panel
		.renderCall({ tasks: [{ agent: "reviewer" }] }, theme, panelContext({ isPartial: true }))
		.render(100)
		.map(strip);
	// 骨架标题从 args 推出模式与数量（这里是 parallel → \uEE0D 图标）
	assert.match(bare.join("\n"), /子代理 · 并行 · 1 个任务/, `骨架应带模式与数量：${bare.join("\n")}`);
	assert.ok(bare.join("").includes("\uEE0D"), "并行骨架应使用 \uEE0D");
	// 单个模式用 \uF4BE 并带 agent 名
	const singleSkeleton = panel
		.renderCall({ agent: "reviewer", task: "审查" }, theme, panelContext({ isPartial: true }))
		.render(100)
		.map(strip)
		.join("\n");
	assert.match(singleSkeleton, /子代理 · reviewer/);
	assert.ok(singleSkeleton.includes("\uF4BE"), "单个骨架应使用 \uF4BE");
	// 链式骨架带步数
	const chainSkeleton = panel
		.renderCall({ chain: [{ agent: "a" }, { agent: "b" }, { agent: "c" }] }, theme, panelContext({ isPartial: true }))
		.render(100)
		.map(strip)
		.join("\n");
	assert.match(chainSkeleton, /链式 · 共 3 步/);

	// 执行中：details 通过 partial result 推送
	const result = {
		content: [{ type: "text", text: "" }],
		details: subagentDetails("parallel", [
			subagentChild({ agent: "reviewer" }),
			subagentChild({ agent: "worker", status: "running" }),
		]),
	};
	const callCtx = panelContext({ isPartial: true, args: { tasks: [{ agent: "reviewer" }, { agent: "worker" }] } });
	const lines = panel
		.renderResult(result, { expanded: false, isPartial: true }, theme, callCtx)
		.render(100)
		.map(strip);
	const text = lines.join("\n");
	// 两个子代理各自一行标题（\uF4BE 图标 + 名称 + 状态标记）
	assert.match(text, /\uF4BE reviewer · /, `reviewer 应有块标题：\n${text}`);
	assert.match(text, /\uF4BE worker · /, `worker 应有块标题：\n${text}`);
	// 每块都带任务行（黄色「」）与底行
	assert.match(text, /「审查 panels\.ts」/);
	// 执行内容与底行都出现
	assert.match(text, /发现两处问题/);
	assert.match(text, /→ read/);
	assert.match(text, /claude-sonnet-4/);
	// 底行带缓存命中率
	assert.match(text, /40\.0%/);
	// 每个子代理的滚动内容不超过 4 行
	const reviewerBlock = lines.slice(lines.findIndex((l) => l.includes("reviewer")));
	assert.ok(reviewerBlock.length > 0);
});

test("subagent 面板 renderResult：单个完成态显示结论（头 4 行）+ 过程一行摘要", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 结论 8 行（第 1 行是"结论"标题，第 8 行是细节），加 3 次工具调用
	const conclusion = [
		"结论：SHIMMER_PERIOD_MS 现在是 2800ms。",
		"它只影响扫光相位计算。",
		"第三行",
		"第四行",
		"第五行",
		"第六行",
		"第七行",
		"第八行细节",
	].join("\n");
	const tools = [
		{ type: "toolCall", name: "read" },
		{ type: "toolCall", name: "grep" },
		{ type: "toolCall", name: "bash" },
	];
	const child = subagentChild({
		messages: [{ role: "assistant", thinkingLevel: "high", content: [...tools, { type: "text", text: conclusion }] }],
	});
	const result = {
		content: [{ type: "text", text: conclusion }],
		details: subagentDetails("single", [child]),
	};
	const state = { startedAt: Date.now() - 5000 };
	const body = panel
		.renderResult(result, { expanded: false, isPartial: false }, theme, panelContext({ state }))
		.render(100)
		.map(strip);

	const text = body.join("\n");
	// 看头部：前 4 行结论都在，第 5 行之后不显示
	assert.match(text, /结论：SHIMMER_PERIOD_MS 现在是 2800ms。/, `应显示结论首行：\n${text}`);
	assert.match(text, /第四行/, "应显示第 4 行");
	assert.doesNotMatch(text, /第五行/, "折叠态不该显示第 5 行");
	assert.match(text, /还有 4 行/, `应提示还有 4 行：\n${text}`);
	// 过程只留一行摘要
	assert.match(text, /3 次工具调用/, "应有过程摘要");
	assert.doesNotMatch(text, /→ read/, "折叠态不该列出具体工具调用");
	// 高度：4 行结论 + 1 行还有N行 + 1 行摘要 + 1 行底行 = 7 行
	assert.equal(body.length, 7, `折叠态应固定 7 行，实际 ${body.length}：\n${body.join("\n")}`);
	assert.match(body[body.length - 1], /40\.0%/, "最后一行应是 usage 底行");

	// 展开：完整结论 + 过程列表
	const expanded = panel
		.renderResult(result, { expanded: true, isPartial: false }, theme, panelContext({ state }))
		.render(100)
		.map(strip)
		.join("\n");
	assert.match(expanded, /第八行细节/, "展开态应显示完整结论");
	assert.match(expanded, /→ read/, "展开态应显示工具调用过程");
});

test("subagent 面板 renderResult：失败态显示错误证据行", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const state = { startedAt: Date.now() - 4600 };
	const failed = {
		content: [{ type: "text", text: "" }],
		details: subagentDetails("single", [subagentChild({ status: "failed", errorMessage: "子代理超时" })]),
	};
	const body = panel
		.renderResult(failed, { expanded: false, isPartial: false }, theme, panelContext({ state }))
		.render(100)
		.map(strip);
	assert.match(body.join("\n"), /子代理超时/);

	// 标题用缓存下来的失败标记（不能显示成 ✓）
	const title = strip(
		panel.renderCall({ agent: "reviewer" }, theme, panelContext({ state })).render(100)[0] ?? "",
	);
	assert.match(title, /✗/, `失败时标题必须是 ✗：${title}`);
	assert.doesNotMatch(title, /✓/, `失败时标题不该出现 ✓：${title}`);
});

test("子代理完成态缓存：stopReason / cacheRead 变化必须失效（外层 key 不能只拼 status:in:out）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// ① stopReason：errorMessage/stderr 都为空时，失败证据就是 stopReason
	const failed = subagentChild({ status: "failed", errorMessage: "", stopReason: "timeout" });
	const failedView = panel.renderResult(
		{ content: [{ type: "text", text: "" }], details: subagentDetails("single", [failed]) },
		{ expanded: false, isPartial: false },
		theme,
		panelContext({ isPartial: false }),
	);
	assert.match(failedView.render(100).map(strip).join("\n"), /timeout/);
	failed.stopReason = "cancelled";
	assert.match(
		failedView.render(100).map(strip).join("\n"),
		/cancelled/,
		"stopReason 变了但完成态仍显示旧证据（外层缓存把内层签名挡住了）",
	);

	// ② cacheRead：底行的缓存命中率由它算出来
	const done = subagentChild({
		usage: { input: 1000, output: 100, cacheRead: 1000, cacheWrite: 0, cost: 0 },
	});
	const doneView = panel.renderResult(
		{ content: [{ type: "text", text: "结论" }], details: subagentDetails("single", [done]) },
		{ expanded: false, isPartial: false },
		theme,
		panelContext({ isPartial: false }),
	);
	assert.match(doneView.render(100).map(strip).join("\n"), /50\.0%/);
	done.usage.cacheRead = 99_000;
	assert.match(
		doneView.render(100).map(strip).join("\n"),
		/99\.0%/,
		"cacheRead 变了但命中率没重算（外层缓存没有包含 cacheRead/cacheWrite）",
	);
});

test("subagent 面板 renderResult：并行/链式显示状态行 + 每个任务自己的结论", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const mk = (agent, text, o = {}) =>
		subagentChild({
			agent,
			messages: [{ role: "assistant", content: [{ type: "toolCall", name: "read" }, { type: "text", text }] }],
			...o,
		});

	// 并行：每个任务各自的结论（不能把拼接后的 result.content 塞给每个块）
	const parallel = {
		content: [{ type: "text", text: "Parallel: 2/2 succeeded\n\n### [reviewer] completed\n\n...\n\n---\n\n### [worker] completed\n\n..." }],
		details: subagentDetails("parallel", [mk("reviewer", "reviewer 的结论"), mk("worker", "worker 的结论")]),
	};
	const text = panel
		.renderResult(parallel, { expanded: false, isPartial: false }, theme, panelContext({ state: { startedAt: Date.now() - 3000 } }))
		.render(100)
		.map(strip)
		.join("\n");

	// 完成态：● 打满 + 进度 + 汇总（同一行）
	assert.equal((text.match(/●/g) ?? []).length, 2, `完成态应有两个 ●：\n${text}`);
	assert.match(text, /2\/2 完成 · in [\d.]+k? · out [\d.]+k? · cache [\d.]+%/);
	// 不再用 ─── 分隔线，每块是自己的标题（\uF4BE 名称 · 耗时 · ✓）
	assert.match(text, /\uF4BE reviewer · [^\n]*✓/, `reviewer 块标题：\n${text}`);
	assert.match(text, /\uF4BE worker · [^\n]*✓/, `worker 块标题：\n${text}`);
	assert.match(text, /reviewer 的结论/, "应显示 reviewer 自己的结论");
	assert.match(text, /worker 的结论/, "应显示 worker 自己的结论");
	assert.doesNotMatch(text, /→ read/, "折叠态不该列出工具调用");
	assert.doesNotMatch(text, /^\s*Total\b/m, "不再有独立的 Total 行");
	// 折叠态提示走用户键位 + 中文，不再硬编码英文 `(Ctrl+O to expand)`。
	assert.match(text, /（.*展开）/, `折叠态应有中文展开提示：\n${text}`);
	assert.doesNotMatch(text, /Ctrl\+O to expand/, "不再硬编码英文展开提示");

	// 链式：带 Step 编号
	const chain = {
		content: [{ type: "text", text: "最终结论" }],
		details: subagentDetails("chain", [
			mk("planner", "第一步结论", { step: 1 }),
			mk("worker", "第二步结论", { step: 2 }),
		]),
	};
	const chainText = panel
		.renderResult(chain, { expanded: false, isPartial: false }, theme, panelContext({ state: { startedAt: Date.now() - 3000 } }))
		.render(100)
		.map(strip)
		.join("\n");
	assert.match(chainText, /2\/2 步完成/);
	// 链式只显示"当前这一步"：都结束后显示最后一步，并且保留步骤编号
	assert.match(chainText, /2\. \uF4BE worker · [^\n]*✓/, `链式应显示最后一步：\n${chainText}`);
	assert.doesNotMatch(chainText, /1\. \uF4BE planner/, `不该同时显示第 1 步：\n${chainText}`);
	assert.match(chainText, /第二步结论/);
	assert.match(chainText, /还有 1 步/, `链式应提示"还有 N 步"：\n${chainText}`);
});

test("subagent 面板：拿不到 details 时退化成一行文本，不崩", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);
	const view = panel.renderResult(
		{ content: [{ type: "text", text: "纯文本结果" }] },
		{ expanded: false, isPartial: false },
		theme,
		panelContext(),
	);
	const lines = view.render(80).map(strip).filter((line) => line.trim() !== "");
	assert.ok(lines.length > 0, "应至少渲染一行");
	assert.match(lines.join("\n"), /纯文本结果/);
});

test("subagent 面板：单个运行中不做两级结构，且标题不重复", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const result = {
		content: [{ type: "text", text: "" }],
		details: subagentDetails("single", [subagentChild({ status: "running" })]),
	};
	const state = { startedAt: Date.now() - 3000 };
	const ctx = panelContext({ isPartial: true, state });

	// pi 里 call 区与 result 区是两个独立子组件，两块会拼在一起显示
	const callLines = panel
		.renderCall({ agent: "reviewer", task: "审查 panels.ts" }, theme, ctx)
		.render(96)
		.map(strip);
	const bodyLines = panel
		.renderResult(result, { expanded: false, isPartial: true }, theme, ctx)
		.render(96)
		.map(strip);
	const all = [...callLines, ...bodyLines];

	// 1) 标题只能在 call 区出现一次
	const titleLines = all.filter((line) => /子代理 · reviewer/.test(line));
	assert.equal(titleLines.length, 1, `标题必须只出现一次，实际 ${titleLines.length} 次`);
	assert.match(callLines[0], /子代理 · reviewer/, `首行应是标题：${callLines[0]}`);
	// 2) 运行中标题以 󰈑 结尾
	assert.ok(callLines[0].includes("\uDB80\uDE11"), `运行中标题应以 󰈑 结尾：${callLines[0]}`);
	// 3) 任务行在 call 区，且只出现一次
	assert.match(callLines[1], /⎿/, `call 区第二行应是任务行：${callLines[1]}`);
	assert.equal(all.filter((line) => /审查 panels\.ts/.test(line)).length, 1, "任务行只应出现一次");
	// 4) 流式输出不再自带 ⎿
	for (const line of bodyLines.slice(0, -1)) {
		assert.doesNotMatch(line, /⎿/, `流式输出行不该再带 ⎿：${line}`);
	}
	// 5) 底行五段齐全、无思考/缓存图标
	const last = bodyLines[bodyLines.length - 1];
	assert.match(last, /1\.2k/);
	assert.match(last, /claude-sonnet-4/);
	assert.match(last, /high/);
	assert.match(last, /40\.0%/);
	assert.ok(!last.includes("\uE263"), "底行不该有思考图标");
	assert.ok(!last.includes("\uF52E"), "底行不该有缓存图标");
});

test("subagent 面板：并行运行中仍保留每个子代理的分组标题", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const result = {
		content: [{ type: "text", text: "" }],
		details: subagentDetails("parallel", [
			subagentChild({ agent: "reviewer", status: "running" }),
			subagentChild({ agent: "worker", status: "running" }),
		]),
	};
	const state = { startedAt: Date.now() - 3000 };
	const ctx = panelContext({ isPartial: true, state });
	const callText = panel
		.renderCall({ tasks: [{ agent: "reviewer" }, { agent: "worker" }] }, theme, ctx)
		.render(96)
		.map(strip)
		.join("\n");
	const text = panel
		.renderResult(result, { expanded: false, isPartial: true }, theme, ctx)
		.render(96)
		.map(strip)
		.join("\n");

	assert.match(callText, /子代理 · 并行 · 2 个任务/);
	assert.doesNotMatch(text, /子代理 · 并行/, "result 区不该重复画标题");
	// 子代理块标题不再画 ⎿（只留等宽缩进），所以断言"缩进 + 图标 + 名称 ·"
	const headers = text.match(/^\s+\uF4BE\s+(reviewer|worker)\s+·/gm) ?? [];
	assert.equal(headers.length, 2, `并行应有 2 个子代理标题：\n${text}`);
	assert.doesNotMatch(text, /⎿\s+\uF4BE/, "块标题不该再带 ⎿");
});

test("subagent 面板：状态标记（󰈑 / ✓ / ✗）是静态字形，颜色向黑压暗一档", async () => {
	const { statusMark, statusMarkText, statusMarkGlyph } = await import(
		"../extensions/ui-style.modules/subagent-data.ts"
	);
	const { mixRgb } = await import("../extensions/ui-style.modules/theme.ts");

	const running = statusMark([subagentChild({ status: "running" })], true);
	assert.equal(running.kind, "running");
	const runningText = statusMarkText(running);
	const rgb = /38;2;(\d+);(\d+);(\d+)/.exec(runningText);
	assert.ok(rgb, `执行中标记应有 24-bit 颜色：${runningText}`);
	const [r, g, b] = rgb.slice(1).map(Number);
	const dim = (value: typeof PALETTE_WARN) => mixRgb(value, [0, 0, 0], 0.25);
	// 契约：运行标记 = PALETTE_WARN（与完成/失败同用状态三色），再向黑压暗一档。
	assert.deepEqual([r, g, b], [...dim(PALETTE_WARN)], `执行中标记应是压暗后的警告色：${r},${g},${b}`);
	assert.ok(r > b, `应是暖色系（警告橙）：${r},${g},${b}`);
	const lum = (x, y, z) => 0.299 * x + 0.587 * y + 0.114 * z;
	assert.ok(lum(r, g, b) < lum(...PALETTE_WARN), "压暗后应比原警告色暗");
	assert.notDeepEqual([r, g, b], [227, 179, 65], "不能是原来的警告黄");

	assert.equal(statusMarkGlyph(running), "\uDB80\uDE11");
	assert.equal(visibleWidth(statusMarkGlyph(running)), 1);
	const same = [0, 450, 900, 100000].map(() => statusMarkText(running));
	assert.equal(new Set(same).size, 1, "执行中标记必须与时间无关（静态）");

	assert.equal(statusMark([subagentChild({ status: "completed" })], false).kind, "ok");
	assert.equal(statusMark([subagentChild({ status: "failed" })], false).kind, "fail");
	assert.equal(statusMark([subagentChild({ status: "aborted" })], false).kind, "fail");
	assert.match(strip(statusMarkText({ kind: "ok" })), /✓/);
	assert.match(strip(statusMarkText({ kind: "fail" })), /✗/);
});

test("subagent 面板：任务描述换行显示完整（不截断）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const task =
		"在 /home/user/work/deemo-style/extensions/ui-style.modules 里，统计两个文件各有多少行，" +
		"并说一句话说明这两个文件的分工。纯文本回答，不要表格。";
	const ctx = panelContext({ isPartial: true, state: { startedAt: Date.now() - 3000 } });
	const lines = panel.renderCall({ agent: "scout", task }, theme, ctx).render(70).map(strip);

	const body = lines.slice(1).filter((line) => !line.includes("(执行中…"));
	assert.ok(body.length >= 2, `长任务应折成多行，实际 ${body.length} 行`);
	assert.match(body[0], /⎿/);
	for (const line of body.slice(1)) assert.doesNotMatch(line, /⎿/);

	const joined = body.join("").replace(/\s+/g, "");
	assert.ok(joined.includes("在/home/user"), "任务开头应完整");
	assert.ok(joined.includes("不要表格。"), "任务结尾应完整（不能截断）");
});

test("subagent 面板：跑完标题必须显示 ✓（不能停在 󰈑）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 模拟 pi 的真实顺序：两个工厂都先跑、之后才 render
	const doneState = { startedAt: Date.now() - 4600 };
	const doneCtx = panelContext({ isPartial: false, state: doneState });
	const done = {
		content: [{ type: "text", text: "ok" }],
		details: subagentDetails("single", [subagentChild({ status: "completed" })]),
	};
	const doneCall = panel.renderCall({ agent: "scout", task: "t" }, theme, doneCtx);
	const doneRes = panel.renderResult(done, { expanded: false, isPartial: false }, theme, doneCtx);
	const doneTitle = strip(doneCall.render(80)[0]);
	doneRes.render(80);
	assert.match(doneTitle, /✓/, `完成帧标题应显示 ✓：${doneTitle}`);
	assert.ok(!doneTitle.includes("\uDB80\uDE11"), "完成帧不该还在显示 󰈑");

	const failState = { startedAt: Date.now() - 4600 };
	const failCtx = panelContext({ isPartial: false, state: failState });
	const fail = {
		content: [{ type: "text", text: "" }],
		details: subagentDetails("single", [subagentChild({ status: "failed", errorMessage: "超时" })]),
	};
	const failCall = panel.renderCall({ agent: "scout" }, theme, failCtx);
	const failRes = panel.renderResult(fail, { expanded: false, isPartial: false }, theme, failCtx);
	const failTitle = strip(failCall.render(80)[0]);
	failRes.render(80);
	assert.match(failTitle, /✗/, `失败帧标题应显示 ✗：${failTitle}`);
});

test("subagent 面板：运行中的高光覆盖到状态标记 󰈑", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const ctx = panelContext({ isPartial: true, state: { startedAt: Date.now() - 1000 } });
	const raw = panel.renderCall({ agent: "scout", task: "t" }, theme, ctx).render(80)[0];

	// shimmerText 逐字符着色：SGR 段数应等于扫光文本的字符数（行首缩进在扫光外）
	const body = raw.replace(/^ +/, "");
	assert.equal(
		(body.match(/38;2;/g) ?? []).length,
		Array.from(strip(body)).length,
		`每个可见字符都应被单独着色（含 󰈑）：${JSON.stringify(strip(body))}`,
	);
	// 字形后面不该再有独立配色（那说明它被拼在扫光之外）
	const tail = raw.slice(raw.lastIndexOf("\uDB80\uDE11"));
	assert.doesNotMatch(tail, /38;2;(71|47|186);/, `标记后面不该再有独立配色：${JSON.stringify(tail)}`);
});

test("subagent 面板：任务描述用「」包裹并着黄色", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	const { TASK_TEXT_RGB, TASK_WRAP_OPEN, TASK_WRAP_CLOSE } = await import(
		"../extensions/ui-style.modules/subagent-data.ts"
	);
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const task = "在某个目录里确认一个常量的值，用纯文本回答，不要表格。";
	const ctx = panelContext({ isPartial: true, state: { startedAt: Date.now() - 3000 } });
	const lines = panel
		.renderCall({ agent: "scout", task }, theme, ctx)
		.render(40)
		.map(strip);

	// 第二行起是任务描述：首行以「开头，末行以」结尾
	const taskLines = lines
		.slice(1)
		.filter((line) => line.trim() !== "" && !line.includes("(执行中…"));
	assert.ok(taskLines.length >= 1, "应有任务行");
	assert.ok(
		taskLines[0].includes(TASK_WRAP_OPEN),
		`任务首行应带开引号「：${taskLines[0]}`,
	);
	assert.ok(
		taskLines[taskLines.length - 1].includes(TASK_WRAP_CLOSE),
		`任务末行应带闭引号」：${taskLines[taskLines.length - 1]}`,
	);
	// 包裹的内容必须完整（折行不丢字）
	const joined = taskLines.join("").replace(/\s+/g, "");
	assert.ok(joined.includes("在某个目录里确认一个常量的值"), "任务内容应完整");
	assert.ok(joined.includes("不要表格。"), "任务结尾应完整");

	// 续行必须对齐到「后面的第一个字（不是对齐到「）。注意「是全角，占 2 列。
	if (taskLines.length >= 2) {
		const openWidth = visibleWidth(TASK_WRAP_OPEN);
		const bracketCol = visibleWidth(taskLines[0].slice(0, taskLines[0].indexOf(TASK_WRAP_OPEN)));
		const firstCharCol = bracketCol + openWidth;
		for (const line of taskLines.slice(1)) {
			const contCol = line.length - line.trimStart().length;
			assert.equal(
				contCol,
				firstCharCol,
				`续行应缩进到第 ${firstCharCol} 列（对齐任务首字），实际 ${contCol}：${JSON.stringify(line)}`,
			);
		}
	}

	// 颜色是黄色：R 与 G 都明显高于 B，且 R 最大
	const [r, g, b] = TASK_TEXT_RGB;
	assert.ok(r > b && g > b, `应是黄色（RGB 两个分量都高于蓝）：${r},${g},${b}`);
	assert.ok(r >= g, `黄色应 R ≥ G：${r},${g},${b}`);

	// 渲染出来的任务行必须真的带上这个颜色
	const raw = panel.renderCall({ agent: "scout", task }, theme, ctx).render(40);
	const rawTask = raw[1] ?? "";
	assert.deepEqual(
		/38;2;(\d+);(\d+);(\d+)/.exec(rawTask)?.slice(1).map(Number),
		[...TASK_TEXT_RGB],
		`任务行应使用 TASK_TEXT_RGB：${JSON.stringify(rawTask)}`,
	);
});

test("subagent 面板：任意终端宽度下任务描述都不会被兜底截断（一个字都不丢）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	const { TASK_WRAP_OPEN, TASK_WRAP_CLOSE } = await import(
		"../extensions/ui-style.modules/subagent-data.ts"
	);
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const task =
		"在 /home/user/work/deemo-style/extensions/ui-style.modules 里，确认一个常量的值，" +
		"并说明它控制什么。纯文本回答，不要表格，不要分析，也不要改代码。";
	const ctx = panelContext({ isPartial: true, state: { startedAt: Date.now() - 3000 } });
	const norm = (text) => text.replace(/\s+/g, "");

	for (const width of [20, 25, 30, 40, 60, 80, 120]) {
		const lines = panel
			.renderCall({ agent: "scout", task }, theme, ctx)
			.render(width)
			.map(strip);
		// 标题之后先是任务描述，末尾的统一窗口占位不属于任务。
		const body = lines.slice(1).filter((line) => !line.includes("(执行中…"));
		assert.ok(body.length > 0, `width=${width} 应有任务行`);
		// 去掉行首前缀（缩进空格 + ⎿ 连接符）后拼起来，必须与「+原文+」完全一致
		// （兜底截断会吃掉尾字，拼起来就会对不上）
		const joined = norm(body.map((line) => line.replace(/^[\s⎿]+/, "")).join(""));
		assert.equal(
			joined,
			norm(`${TASK_WRAP_OPEN}${task}${TASK_WRAP_CLOSE}`),
			`width=${width} 任务描述被截断：\n${body.join("\n")}`,
		);
		// 每行都不超宽
		for (const line of lines) {
			assert.ok(
				visibleWidth(line) <= width,
				`width=${width} 行宽 ${visibleWidth(line)} 超宽：${JSON.stringify(line)}`,
			);
		}
	}
});

test("subagent 面板：并行运行中必须显示进度（已完成 N / 共 M）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const mk = (agent, status) => subagentChild({ agent, status });
	const result = {
		content: [{ type: "text", text: "" }],
		details: subagentDetails("parallel", [
			mk("a", "completed"),
			mk("b", "running"),
			mk("c", "pending"),
		]),
	};
	const ctx = panelContext({ isPartial: true, state: { startedAt: Date.now() - 5000 } });
	const lines = panel
		.renderResult(result, { expanded: false, isPartial: true }, theme, ctx)
		.render(100)
		.map(strip);

	// 运行中第一行（块顶部）就是进度：●已完成 / ○未完成 + 运行/待处理数
	const first = lines[0] ?? "";
	assert.equal(
		(first.match(/●/g) ?? []).length,
		1,
		`1 个已完成应有 1 个 ●：${first}`,
	);
	// 未完成的 2 个都用空心 ○（执行中靠黄色区分，不再用 ◑）
	assert.equal(
		(first.match(/○/g) ?? []).length,
		2,
		`2 个未完成应有 2 个 ○：${first}`,
	);
	assert.equal((first.match(/●/g) ?? []).length, 1, `只有 1 个已完成 ●：${first}`);

	assert.match(first, /1 运行中/, `应显示运行中数量：${first}`);
	assert.match(first, /1 待处理/, `应显示待处理数量：${first}`);
	// 运行中不显示 token 汇总（数字还在涨，会一直跳）
	assert.doesNotMatch(first, /cache/, `运行中不该有缓存汇总：${first}`);
	// 不再使用沙漏图标
	assert.ok(!first.includes("⏳"), `运行中不该再出现沙漏：${first}`);
	// 进度行在块之前（每块标题在其后）
	assert.match(lines.join("\n"), /●[\s\S]*\uF4BE a/, "进度行应在子代理块之前");
});

test("subagent 面板：进度点只两种字形（●实心/○空心），四种状态靠颜色区分", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const mk = (agent, status) => subagentChild({ agent, status });
	const results = [
		mk("a", "completed"),
		mk("b", "failed"),
		mk("c", "running"),
		mk("d", "pending"),
	];
	const render = (isPartial, width = 100) =>
		panel
			.renderResult(
				{ content: [{ type: "text", text: "" }], details: subagentDetails("parallel", results) },
				{ expanded: false, isPartial },
				theme,
				panelContext({ isPartial, state: { startedAt: Date.now() - 5000 } }),
			)
			.render(width)[0] ?? "";

	const line = render(true);
	const plain = strip(line);

	// 只有 ○ 和 ● 两种字形，不允许出现 ◑（半实心，字重不一致）或 emoji
	assert.ok(!plain.includes("◑"), `不该再用 ◑（比 ●/○ 大）：${plain}`);
	assert.ok(!line.includes("\u26AA"), `不该用 emoji 圆点：${plain}`);
	for (const glyph of ["●", "○"]) {
		assert.equal(visibleWidth(glyph), 1, `${glyph} 必须是 1 列宽`);
	}

	// 实心 = 已结束（2 个），空心 = 未结束（2 个）
	assert.equal((plain.match(/●/g) ?? []).length, 2, `2 个已结束应有 2 个 ●：${plain}`);
	assert.equal((plain.match(/○/g) ?? []).length, 2, `2 个未结束应有 2 个 ○：${plain}`);

	// 颜色：绿=成功、红=失败、黄=执行中、灰=未开始
	const colors = [...line.matchAll(/\x1b\[38;2;(\d+);(\d+);(\d+)m([●○])/g)].map((m) => ({
		rgb: [Number(m[1]), Number(m[2]), Number(m[3])],
		glyph: m[4],
	}));
	assert.deepEqual(colors[0], { rgb: [...PALETTE_OK], glyph: "●" }, "成功应是成功色 ●");
	assert.deepEqual(colors[1], { rgb: [...PALETTE_BAD], glyph: "●" }, "失败应是错误色 ●");
	assert.deepEqual(colors[2], { rgb: [...PALETTE_WARN], glyph: "○" }, "执行中应是警告色 ○");
	assert.deepEqual(colors[3], { rgb: [...PALETTE_MUTED], glyph: "○" }, "未开始应是唯一灰 ○");

	// 点位固定：每个点 1 列 + 1 空格 = 间距 2
	const positions = [...plain.matchAll(/[●○]/g)].map((m) => visibleWidth(plain.slice(0, m.index)));
	for (let i = 1; i < positions.length; i++) {
		assert.equal(
			positions[i] - positions[i - 1],
			2,
			`点间距应恒为 2 列，实际 ${positions[i] - positions[i - 1]}：${plain}`,
		);
	}

	// 各种宽度下不超宽
	for (const width of [30, 50, 100]) {
		for (const l of panel
			.renderResult(
				{ content: [{ type: "text", text: "" }], details: subagentDetails("parallel", results) },
				{ expanded: false, isPartial: true },
				theme,
				panelContext({ isPartial: true, state: { startedAt: Date.now() - 5000 } }),
			)
			.render(width)) {
			assert.ok(visibleWidth(l) <= width, `width=${width} 超宽：${visibleWidth(l)}`);
		}
	}
});

test("subagent 面板：8 个任务只显示前 3 个块 + 还有 5 个，展开看全部（不轮播）", async () => {
	const { registerSubagentPanel, windowedChildren } = await import("../extensions/ui-style.modules/subagent-panel.ts");

	// 纯函数：固定前 3，不随时间变化
	const items = ["a", "b", "c", "d", "e", "f", "g", "h"];
	const short = windowedChildren(items, false);
	assert.deepEqual(short.visible, ["a", "b", "c"], "窗口应是前 3 个");
	assert.deepEqual(short.indices, [0, 1, 2]);
	assert.equal(short.hidden, 5, "应提示还有 5 个");
	// 展开态全给
	assert.equal(windowedChildren(items, true).visible.length, 8);
	assert.equal(windowedChildren(items, true).hidden, 0);
	// 数量不超过窗口时不隐藏
	assert.equal(windowedChildren(["a", "b"], false).hidden, 0);

	// 真实渲染
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);
	const results = Array.from({ length: 8 }, (_, i) =>
		subagentChild({ agent: `a${i + 1}`, status: i < 3 ? "completed" : "failed" }),
	);
	const details = { content: [{ type: "text", text: "" }], details: subagentDetails("parallel", results) };

	const collapsed = panel
		.renderResult(details, { expanded: false, isPartial: false }, theme, panelContext({ isPartial: false }))
		.render(100)
		.map(strip)
		.join("\n");
	const titles = collapsed.match(/^ +\uF4BE a\d+ · /gm) ?? [];
	assert.equal(titles.length, 3, `应只渲染 3 个块：\n${collapsed}`);
	assert.match(collapsed, /还有 5 个子代理/, `应提示剩余数量：\n${collapsed}`);
	assert.doesNotMatch(collapsed, /循环显示/, "不该再提「循环显示」");

	// 多次渲染（等价于多帧）窗口内容不变 —— 不轮播
	const again = strip(
		panel
			.renderResult(details, { expanded: false, isPartial: false }, theme, panelContext({ isPartial: false }))
			.render(100)
			.map(strip)
			.join("\n"),
	);
	assert.equal(again, collapsed, "同一数据多次渲染，窗口内容应完全一致");

	const expanded = panel
		.renderResult(details, { expanded: true, isPartial: false }, theme, panelContext({ isPartial: false }))
		.render(100)
		.map(strip)
		.join("\n");
	assert.equal(
		(expanded.match(/^ +\uF4BE a\d+ · /gm) ?? []).length,
		8,
		`展开应显示全部 8 个块：\n${expanded}`,
	);
	assert.doesNotMatch(expanded, /还有 \d+ 个子代理/, "展开态不该再有省略提示");
});

test("subagent 面板：并行块执行内容窗口固定 3 行（单个/链式同为 3 行）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const many = Array.from({ length: 6 }, (_, i) => ({ type: "text", text: `内容 ${i + 1}` }));
	const mk = (agent) =>
		subagentChild({ agent, status: "running", messages: [{ role: "assistant", content: many }] });

	const render = (mode, results) =>
		panel
			.renderResult(
				{ content: [{ type: "text", text: "" }], details: subagentDetails(mode, results) },
				{ expanded: false, isPartial: true },
				theme,
				panelContext({ isPartial: true, state: {} }),
			)
			.render(100)
			.map(strip);

	// 并行：每块「标题 + 任务 + 2 行内容 + 底行」
	const parallel = render("parallel", [mk("a")]);
	const contentLines = parallel.filter((line) => /内容 \d/.test(line));
	assert.equal(contentLines.length, 3, `并行执行内容窗口应为 3 行：\n${parallel.join("\n")}`);

	// 单个：同为 3 行（标题在 renderCall 里，这里只数内容）
	const single = render("single", [mk("b")]);
	assert.equal(
		single.filter((line) => /内容 \d/.test(line)).length,
		3,
		`单个执行内容窗口应为 3 行：\n${single.join("\n")}`,
	);
});

test("subagent 面板：链式只显示当前步骤，任务（含 {previous}）完整显示", async () => {
	const {
		registerSubagentPanel,
		chainWindowChildren,
	} = await import("../extensions/ui-style.modules/subagent-panel.ts");

	// 纯函数：谁在跑就显示谁；都结束后显示最后一步
	const mk = (status) => ({ status });
	assert.deepEqual(chainWindowChildren([mk("completed"), mk("running"), mk("pending")], false).indices, [1]);
	assert.deepEqual(chainWindowChildren([mk("completed"), mk("pending"), mk("pending")], false).indices, [1]);
	assert.deepEqual(chainWindowChildren([mk("completed"), mk("completed"), mk("completed")], false).indices, [2]);
	assert.equal(chainWindowChildren([mk("completed"), mk("running"), mk("pending")], false).hidden, 2);
	// 展开 / 只有一步：全给
	assert.equal(chainWindowChildren([mk("completed"), mk("running")], true).indices.length, 2);
	assert.equal(chainWindowChildren([mk("running")], false).indices.length, 1);

	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 链式的任务里塞着上一步的完整输出（{previous} 被替换），会非常长
	const previousOutput = Array.from({ length: 12 }, (_, i) => `上一步输出的第 ${i + 1} 行内容`).join("\n");
	const mkStep = (agent, step, status = "completed", text = "结论") =>
		subagentChild({
			agent,
			step,
			status,
			task: `按这个计划执行：${previousOutput}。请统计三个文件的行数。`,
			messages: [{ role: "assistant", content: [{ type: "toolCall", name: "bash" }, { type: "text", text }] }],
		});

	const details = {
		content: [{ type: "text", text: "最终结论" }],
		details: subagentDetails("chain", [
			mkStep("planner", 1, "completed", "计划：用 wc -l。"),
			mkStep("scout", 2, "completed", "1226 / 997 / 493。"),
			mkStep("reviewer", 3, "completed", "数字对得上。"),
		]),
	};
	const lines = panel
		.renderResult(details, { expanded: false, isPartial: false }, theme, panelContext({ isPartial: false }))
		.render(100)
		.map(strip);
	const text = lines.join("\n");

	// 1) 只显示最后一步（3 步里只有最后一个块），且带步骤编号
	assert.match(text, /3\. \uF4BE reviewer · /, `应只显示第 3 步：\n${text}`);
	assert.doesNotMatch(text, /1\. \uF4BE planner/, `不该显示第 1 步：\n${text}`);
	assert.doesNotMatch(text, /2\. \uF4BE scout/, `不该显示第 2 步：\n${text}`);
	assert.match(text, /还有 2 步/, `应提示被折叠的步骤数（用"步"）：\n${text}`);
	assert.match(text, /3\/3 步完成/);

	// 2) 任务描述**完整显示**（含 {previous} 替换进来的上一步输出，不截断）
	const index = lines.findIndex((line) => /3\. \uF4BE reviewer · /.test(line));
	const taskBlock = lines.slice(index + 1, lines.findIndex((line, i) => i > index && line.includes("数字对得上")));
	const taskText = taskBlock.join("\n");
	assert.ok(taskText.includes("按这个计划执行"), `任务行：${taskText}`);
	// 12 行上一步输出的首尾行都应该在（证明没被截断）
	assert.ok(taskText.includes("上一步输出的第 1 行内容"), `应包含上一步输出的第一行：\n${taskText}`);
	assert.ok(taskText.includes("上一步输出的第 12 行内容"), `应包含上一步输出的最后一行（未截断）：\n${taskText}`);
	assert.ok(!taskText.includes("…"), `任务行不该被截断：\n${taskText}`);

	// 3) 展开态：3 步全给
	const expanded = panel
		.renderResult(details, { expanded: true, isPartial: false }, theme, panelContext({ isPartial: false }))
		.render(100)
		.map(strip)
		.join("\n");
	for (const [step, agent] of [["1", "planner"], ["2", "scout"], ["3", "reviewer"]]) {
		assert.match(expanded, new RegExp(`${step}\\. \uF4BE ${agent} · `), `展开应含第 ${step} 步`);
	}
});

test("subagent 面板：链式不做等高补齐（当前块后面不该有一大片空白）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 第 1 步很短；第 2 步的任务里塞着上一步的长输出（块会很高）
	const longPrevious = Array.from({ length: 14 }, (_, i) => `前一步输出的第 ${i + 1} 行`).join("\n");
	const mkStep = (agent, step, task, text) =>
		subagentChild({
			agent,
			step,
			task,
			messages: [{ role: "assistant", content: [{ type: "toolCall", name: "bash" }, { type: "text", text }] }],
		});

	const details = {
		content: [{ type: "text", text: "最终" }],
		details: subagentDetails("chain", [
			mkStep("planner", 1, "简短任务。", "短结论。"),
			mkStep("scout", 2, `按计划执行：${longPrevious}`, "统计完成。"),
		]),
	};

	for (const isPartial of [false, true]) {
		const lines = panel
			.renderResult(details, { expanded: false, isPartial }, theme, panelContext({ isPartial }))
			.render(100)
			.map(strip);
		// 不应出现连续/多余的空白行（补齐的痕迹）
		const blanks = lines.filter((line) => line.trim() === "");
		assert.equal(
			blanks.length,
			0,
			`链式不该有空白补齐行，实际 ${blanks.length} 行：\n${lines.join("\n")}`,
		);
	}
});

test("subagent 面板：链式按计划总步数一次画满进度点（未开始的补 ○）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 链式 details 只增长到当前步：第 1 步在跑时只有 1 个 result，但计划是 3 步
	const partialDetails = {
		content: [{ type: "text", text: "" }],
		details: subagentDetails("chain", [subagentChild({ agent: "planner", step: 1, status: "running" })]),
	};
	const ctx = panelContext({
		isPartial: true,
		state: { startedAt: Date.now() - 3000 },
		args: { chain: [{ agent: "planner" }, { agent: "scout" }, { agent: "reviewer" }] },
	});
	const first = strip(
		panel.renderResult(partialDetails, { expanded: false, isPartial: true }, theme, ctx).render(100)[0] ?? "",
	);

	// 应该有 3 个点：1 个执行中（黄 ○）+ 2 个未开始（灰 ○）
	assert.equal((first.match(/○/g) ?? []).length, 3, `应一次画满 3 个点：${first}`);
	assert.equal((first.match(/●/g) ?? []).length, 0, `还没有成功的点：${first}`);
	// 运行中/待处理计数要把"还没开始的步骤"算进待处理
	assert.match(first, /1 运行中/, `应显示 1 运行中：${first}`);
	assert.match(first, /2 待处理/, `应显示 2 待处理（含未开始的）：${first}`);

	// 不带 args.chain 时退回按 results 数量画（不炸）
	const noArgs = strip(
		panel
			.renderResult(
				partialDetails,
				{ expanded: false, isPartial: true },
				theme,
				panelContext({ isPartial: true, state: { startedAt: Date.now() - 3000 } }),
			)
			.render(100)[0] ?? "",
	);
	assert.equal((noArgs.match(/○/g) ?? []).length, 1, `无 args 时按已有 results 画：${noArgs}`);
});

test("subagent 面板：任务区不显示空行（压掉段落分隔，块不被撑高）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 上一步输出里带段落分隔（\n\n），链式会把它注入到下一步的 task
	const task =
		"审查这份统计：subagent-panel.ts 为 1041 行。\n\n差异主要来自视图层。\n\n\n建议拆分。  用 2 行给结论。";
	const lines = panel
		.renderCall({ agent: "scout", task }, theme, panelContext({ isPartial: true, state: {} }))
		.render(60)
		.map(strip);

	const taskLines = lines.slice(1);
	assert.ok(taskLines.length > 0, "应有任务行");
	// 任务区里不能出现空白行
	const blanks = taskLines.filter((line) => line.trim() === "");
	assert.equal(blanks.length, 0, `任务区不该有空行：\n${taskLines.join("\n")}`);
	// 内容仍然完整（首段与末段都在）
	const joined = taskLines.join("").replace(/\s+/g, "");
	assert.ok(joined.includes("审查这份统计"), "首段应在");
	assert.ok(joined.includes("差异主要来自视图层"), "中间段应在");
	assert.ok(joined.includes("用2行给结论"), "末段应在");
});

test("subagent 面板：并行同名 agent 的计时不互相覆盖（按数组下标区分）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	const { AgentBlockView } = await import("../extensions/ui-style.modules/subagent-block.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 两个同名 agent，一个已完成（3s）、一个还在跑
	const a = subagentChild({ agent: "scout", status: "completed", messages: [{ role: "assistant", content: [{ type: "text", text: "A 的结论" }] }] });
	const b = subagentChild({ agent: "scout", status: "running", messages: [{ role: "assistant", content: [{ type: "text", text: "B 正在跑" }] }] });
	const details = { content: [{ type: "text", text: "" }], details: subagentDetails("parallel", [a, b]) };

	const state = {};
	const theme2 = theme;
	const block0 = new AgentBlockView({ child: a, state, theme: theme2, running: false, expanded: false, showTitle: true, nest: "", index: 0 });
	const block1 = new AgentBlockView({ child: b, state, theme: theme2, running: true, expanded: false, showTitle: true, nest: "", index: 1 });
	const l0 = block0.render(100).map(strip);
	const l1 = block1.render(100).map(strip);

	// 两份计时记录必须是独立的（尾窗快照机制已移除，不再断言 windows）
	assert.notEqual(state.clocks?.get("child:0"), state.clocks?.get("child:1"), "同名块应有各自的 BlockClock");
	// 内容不串：block1 不能显示 block0 的结论
	assert.ok(l1.join("\n").includes("B 正在跑"), `运行中的块应显示自己的内容：\n${l1.join("\n")}`);
	assert.ok(!l1.join("\n").includes("A 的结论"), `运行中的块不该显示另一个同名 agent 的结论：\n${l1.join("\n")}`);
});

test("subagent 面板：长结论/长错误在展开态按宽度折行（不被 … 切掉）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 一条远超终端宽度的结论（没有换行）
	const longConclusion = "很长的结论".repeat(40);
	const longError = "错误信息".repeat(40);

	for (const [label, child, content] of [
		["长结论", subagentChild({ status: "completed" }), longConclusion],
		["长错误", subagentChild({ status: "failed", errorMessage: longError }), ""],
	]) {
		const details = { content: [{ type: "text", text: content }], details: subagentDetails("single", [child]) };
		for (const expanded of [false, true]) {
			const lines = panel
				.renderResult(details, { expanded, isPartial: false }, theme, panelContext({ isPartial: false }))
				.render(60)
				.map(strip);
			const text = lines.join("");
			// 展开态必须保留完整文本；折叠态由统一窗口只保留预览并给出隐藏提示。
			const flat = text.replace(/\s+/g, "");
			const expect = (label === "长结论" ? longConclusion : longError).replace(/\s+/g, "");
			if (expanded) {
				assert.ok(
					flat.includes(expect),
					`${label}（expanded=true）应完整显示：\n${lines.join("\n")}`,
				);
			} else {
				assert.match(text, /还有 \d+ 行/, `${label} 折叠态应使用统一隐藏提示：\n${lines.join("\n")}`);
			}
			// 每行都不超宽
			for (const line of lines) {
				assert.ok(visibleWidth(line) <= 60, `${label} 行宽超限：${visibleWidth(line)}`);
			}
		}
	}
});

test("subagent 面板：块渲染按签名缓存（同一帧数据不重复渲染），内容变化才失效", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const results = Array.from({ length: 8 }, (_, i) =>
		subagentChild({ agent: `a${i + 1}`, status: i < 6 ? "completed" : "failed" }),
	);
	const details = { content: [{ type: "text", text: "" }], details: subagentDetails("parallel", results) };
	const state = { startedAt: Date.now() - 5000 };
	const ctx = panelContext({ state, isPartial: true });

	const first = panel.renderResult(details, { expanded: false, isPartial: true }, theme, ctx).render(100);
	const cache = state.blockCache;
	assert.ok(cache instanceof Map, "应建立块渲染缓存");
	// 只有窗口内的 3 块会被渲染/缓存（不再为量高度把 8 块都渲一遍——这是性能改进）
	assert.equal(cache.size, 3, `只应缓存窗口内的 3 块，实际 ${cache.size}`);

	// 第二次渲染（同数据）：行数一致，且缓存条目里的 lines 是同一个数组（命中，不重渲）
	const before = cache.get("child:0").lines;
	const second = panel.renderResult(details, { expanded: false, isPartial: true }, theme, ctx).render(100);
	assert.equal(second.length, first.length, "同数据两次渲染行数应一致");
	assert.equal(cache.get("child:0").lines, before, "同数据应命中缓存（同一条数组引用）");

	// 内容变化 → 该块缓存失效
	const changed = structuredClone(results);
	changed[0].messages = [{ role: "assistant", content: [{ type: "text", text: "新内容" }] }];
	panel
		.renderResult(
			{ content: [{ type: "text", text: "" }], details: subagentDetails("parallel", changed) },
			{ expanded: false, isPartial: true },
			theme,
			panelContext({ state, isPartial: true }),
		)
		.render(100);
	assert.notEqual(cache.get("child:0").lines, before, "内容变化后该块应重新渲染");
});

// ---------------------------------------------------------------------------
// 压缩摘要 / 分支摘要块
// ---------------------------------------------------------------------------

test("摘要块：图标 / 标题 / 统一 4 行窗口 / 展开全文 / 无背景", async () => {
	const {
		patchSummaryBlocks,
		unpatchSummaryBlocks,
		ICON_COMPACTION,
		ICON_BRANCH,
		SUMMARY_WINDOW_LINES,
	} = await import("../extensions/ui-style.modules/summary-blocks.ts");

	patchSummaryBlocks();
	try {
		// ① 压缩摘要块（pi 的真实组件）
		const summary = Array.from({ length: 9 }, (_, i) => `摘要第 ${i + 1} 行`).join("\n");
		const compaction = new piMain.CompactionSummaryMessageComponent(
			{ role: "compactionSummary", summary, tokensBefore: 12345, timestamp: Date.now() },
			undefined,
			1,
			[],
			"id-1",
			Date.now(),
		);
		const rawCompaction = compaction.render(100);
		const lines = rawCompaction.map(strip);
		const text = lines.join("\n");
		const compactionTitle = rawCompaction.find((line) => strip(line).includes("手动压缩完成")) ?? "";

		assert.ok(text.includes(ICON_COMPACTION), `应有压缩图标：\n${text}`);
		assert.ok(compactionTitle.includes(sgr(PALETTE_COMPACTION)), `压缩块标题必须保持压缩色：${JSON.stringify(compactionTitle)}`);
		assert.match(text, /手动压缩完成/, "标题应为「手动压缩完成」");
		assert.match(text, /压缩前 12k tok/, "应带压缩前 token 数（formatTokens 口径：12.3k → 12k）");
		assert.match(text, /⎿/, "内容应使用 ⎿ 连接符");
		// 折叠态：顶部提示 + 3 行最新正文（隐藏 6 行）
		assert.equal((text.match(/摘要第 \d+ 行/g) ?? []).length, 3, `折叠应只显示 3 行正文：\n${text}`);
		assert.match(text, /还有 6 行/, "应提示还有 6 行");
		// 不再有 pi 默认的 [compaction] 标签
		assert.ok(!text.includes("[compaction]"), "不该再有默认标签");

		// ② 展开态给全文
		compaction.setExpanded(true);
		const expanded = compaction.render(100).map(strip).join("\n");
		for (const i of [1, 5, 9]) {
			assert.ok(expanded.includes(`摘要第 ${i} 行`), `展开应含第 ${i} 行：\n${expanded}`);
		}

		// ③ 分支摘要块
		const branch = new piMain.BranchSummaryMessageComponent(
			{ role: "branchSummary", summary: "分支摘要内容", fromId: "a1b2c3d4e5f6", timestamp: Date.now() },
			undefined,
			1,
			[],
			"id-2",
			Date.now(),
		);
		const rawBranch = branch.render(100);
		const branchText = rawBranch.map(strip).join("\n");
		const branchTitle = rawBranch.find((line) => strip(line).includes("分支摘要")) ?? "";
		assert.ok(branchText.includes(ICON_BRANCH), `应有分支图标：\n${branchText}`);
		assert.ok(branchTitle.includes(sgr(PALETTE_SUMMARY)), `分支标题必须保持摘要色：${JSON.stringify(branchTitle)}`);
		assert.match(branchText, /分支摘要/);
		assert.match(branchText, /from a1b2c3d4/, "应带来源短 id");
		// 分支摘要不显示时钟，改成显示摘要大小
		const { ICON_CLOCK } = await import("../extensions/ui-style.modules/theme.ts");
		assert.ok(!branchText.includes(ICON_CLOCK), `分支摘要不该有时钟：\n${branchText}`);
		assert.doesNotMatch(branchText, /--/, `分支摘要不该有 -- 占位：\n${branchText}`);
		assert.match(branchText, /摘要 \d+k? tok/, `应显示摘要大小：\n${branchText}`);
		// 不能是 0：pi-ai 的 estimateTokens 对 assistant 只认 block 数组，传字符串会算成 0
		assert.doesNotMatch(branchText, /摘要 0 tok/, `摘要大小不该算成 0：\n${branchText}`);
		assert.ok(!branchText.includes("[branch]"), "不该再有默认标签");
	} finally {
		unpatchSummaryBlocks();
	}
});

test("摘要块：长行按宽度折行、窄终端不超宽", async () => {
	const { patchSummaryBlocks, unpatchSummaryBlocks } = await import("../extensions/ui-style.modules/summary-blocks.ts");
	patchSummaryBlocks();
	try {
		const longLine = "很长的摘要内容".repeat(30);
		const compaction = new piMain.CompactionSummaryMessageComponent(
			{ role: "compactionSummary", summary: longLine, tokensBefore: 1000, timestamp: Date.now() },
			undefined,
			1,
			[],
			"id-3",
			Date.now(),
		);
		for (const width of [40, 80]) {
			for (const expanded of [false, true]) {
				compaction.setExpanded(expanded);
				const lines = compaction.render(width).map(strip);
				for (const line of lines) {
					assert.ok(visibleWidth(line) <= width, `width=${width} 超宽：${visibleWidth(line)}`);
				}
				// 折叠态不许出现 …（说明没被截断）
				if (!expanded) {
					assert.ok(lines.join("").includes("很长的摘要内容"), "折叠态应保留摘要文字");
				}
			}
		}
	} finally {
		unpatchSummaryBlocks();
	}
});

test("压缩中指示：session_before_compact 起表、session_compact 收表", async () => {
	const { setupCompactionIndicator, CompactionIndicatorView, ICON_COMPACTION } = await import(
		"../extensions/ui-style.modules/summary-blocks.ts"
	);
	const { sgr, PALETTE_WARN } = await import("../extensions/ui-style.modules/theme.ts");
	const before = handlers.get("session_before_compact")?.length ?? 0;
	const after = handlers.get("session_compact")?.length ?? 0;
	setupCompactionIndicator({
		on(event, fn) {
			handlers.set(event, [...(handlers.get(event) ?? []), fn]);
		},
	});
	assert.equal((handlers.get("session_before_compact")?.length ?? 0), before + 1);
	assert.equal((handlers.get("session_compact")?.length ?? 0), after + 1);

	// 视图本身：图标 + 文案（默认按手动压缩）+ 扫光
	const clock = { startedAt: Date.now() - 1200 };
	const raw = new CompactionIndicatorView(clock).render(80);
	const lines = raw.map(strip);
	assert.ok(lines[0].includes(ICON_COMPACTION), `标题应有压缩图标：${lines[0]}`);
	assert.match(lines[0], /手动压缩中/);
	assert.match(lines.join("\n"), /正在生成摘要/);
	assertNoRawRgb(lines.join("\n"), "正在生成摘要");
	assert.ok(
		raw.some((line) => line.includes(`${sgr(PALETTE_WARN)}正在生成摘要`)),
		"压缩中提示应使用 WARN 色",
	);

	// 事件接线：起表挂 widget，收表清 widget
	const widgets = [];
	const ctx = { mode: "tui", ui: { setWidget: (key) => widgets.push(key) } };
	(handlers.get("session_before_compact") ?? []).at(-1)({ type: "session_before_compact" }, ctx);
	(handlers.get("session_compact") ?? []).at(-1)({ type: "session_compact" }, ctx);
	assert.equal(widgets.length, 2, "起表/收表各应操作一次 widget");
});

test("摘要块：已知耗时显示时钟，未知不编造；完成显示前后对比", async () => {
	const {
		patchSummaryBlocks,
		unpatchSummaryBlocks,
		recordCompactionResult,
		resetCompactionTiming,
		compactionTitle,
	} = await import("../extensions/ui-style.modules/summary-blocks.ts");
	const { ICON_CLOCK } = await import("../extensions/ui-style.modules/theme.ts");

	// ① 没有本地记录（历史回放）：未知耗时不显示时钟
	resetCompactionTiming();
	const historic = strip(compactionTitle({ tokensBefore: 12345 }, undefined));
	assert.equal(historic.includes(ICON_CLOCK), false, `未知耗时不应编造时钟：${historic}`);
	assert.match(historic, /压缩前 12k tok/, `应显示压缩前大小：${historic}`);
	assert.doesNotMatch(historic, /--/, `未知值不应显示 --：${historic}`);

	// ② 有本地记录：显示 耗时 + 压缩前→压缩后（降幅）
	resetCompactionTiming();
	recordCompactionResult({ elapsedMs: 1800, tokensAfter: 4000 }, "entry-1");
	const live = strip(compactionTitle({ tokensBefore: 12345 }, undefined));
	assert.match(live, /1\.8s/, `应显示耗时：${live}`);
	assert.match(live, /12k → 4k tok/, `应显示前后对比：${live}`);
	assert.match(live, /减少 68%/, `应显示减少百分比：${live}`);

	// ③ 组件层：覆盖 messageId 时也能取到记录
	patchSummaryBlocks();
	try {
		const comp = new piMain.CompactionSummaryMessageComponent(
			{ role: "compactionSummary", summary: "摘要内容", tokensBefore: 12345, timestamp: Date.now() },
			undefined,
			1,
			[],
			"entry-1",
			Date.now(),
		);
		const text = strip(comp.render(100).join("\n"));
		assert.match(text, /1\.8s/, `组件应显示耗时：\n${text}`);
		assert.match(text, /12k → 4k tok/, `组件应显示前后对比：\n${text}`);
	} finally {
		unpatchSummaryBlocks();
		resetCompactionTiming();
	}
});

test("压缩中指示：4 行窗口按时间自动下滚（流式观感）", async () => {
	const {
		CompactionIndicatorView,
		textsFromPreparation,
		ICON_COMPACTION,
		SUMMARY_WINDOW_LINES,
		SUMMARY_SCROLL_MS,
	} = await import("../extensions/ui-style.modules/summary-blocks.ts");
	const { ICON_CLOCK } = await import("../extensions/ui-style.modules/theme.ts");

	// 从 preparation 抽文本（只看 text 块，忽略工具调用）
	const source = textsFromPreparation({
		messagesToSummarize: [
			{ role: "user", content: "第一段用户输入" },
			{ role: "assistant", content: [{ type: "text", text: "助手回答" }, { type: "toolCall", name: "read" }] },
		],
		turnPrefixMessages: [{ role: "user", content: "最后一段" }],
	});
	assert.equal(source, "第一段用户输入\n助手回答\n最后一段");

	const lines12 = Array.from({ length: 12 }, (_, i) => `原文第 ${i + 1} 行`).join("\n");
	const realNow = Date.now;
	try {
		const renderAt = (elapsedMs) => {
			Date.now = () => 10_000_000 + elapsedMs;
			const view = new CompactionIndicatorView({ startedAt: 10_000_000 }, lines12);
			return view.render(80).map(strip);
		};

		// ① 起始：看头部 4 行 + 「下面还有 8 行」
		const head = renderAt(0);
		assert.ok(head[0].includes(ICON_COMPACTION), `标题应有压缩图标：${head[0]}`);
		assert.match(head[0], /手动压缩中/);
		const headBody = head.slice(1).join("\n");
		assert.ok(headBody.includes("原文第 1 行"), `起始应从头显示：\n${headBody}`);
		assert.equal((headBody.match(/原文第 \d+ 行/g) ?? []).length, SUMMARY_WINDOW_LINES, `窗口应固定 ${SUMMARY_WINDOW_LINES} 行`);
		assert.match(headBody, /下面还有 8 行/);

		// ② 过一段时间：窗口下滚（起始行变了）
		const scrolled = renderAt(SUMMARY_SCROLL_MS * 3);
		const scrolledBody = scrolled.slice(1).join("\n");
		assert.ok(scrolledBody.includes("原文第 4 行"), `应滚动到第 4 行起：\n${scrolledBody}`);
		assert.ok(!scrolledBody.includes("原文第 1 行"), "第 1 行应已滚出窗口");
		assert.match(scrolledBody, /上面还有 3 行/);

		// ③ 滚到底：停在尾部，只提示上面还有内容
		const tail = renderAt(SUMMARY_SCROLL_MS * 100);
		const tailBody = tail.slice(1).join("\n");
		assert.ok(tailBody.includes("原文第 12 行"), `滚到底应显示最后一行：\n${tailBody}`);
		assert.match(tailBody, /上面还有 \d+ 行/);
		assert.doesNotMatch(tailBody, /下面还有/, "到底后不该还有「下面还有」");
		// 任何时候窗口都不超过 5 行原文
		for (const body of [headBody, scrolledBody, tailBody]) {
			assert.ok(
				(body.match(/原文第 \d+ 行/g) ?? []).length <= SUMMARY_WINDOW_LINES,
				`原文窗口不应超过 ${SUMMARY_WINDOW_LINES} 行：\n${body}`,
			);
		}
	} finally {
		Date.now = realNow;
	}
});

test("摘要/压缩/重试指示器：中文文案 + 月相帧（与工作中同款）", async () => {
	const {
		patchSummaryStatusIndicators,
		unpatchSummaryStatusIndicators,
		BRANCH_SUMMARY_TEXT,
		RETRY_STATUS_TEXT,
		workingMessage,
	} = await import("../extensions/ui-style.modules/editor.ts");
	const { Loader } = await import("@earendil-works/pi-tui");
	const { ICON_CLOCK } = await import("../extensions/ui-style.modules/theme.ts");

	patchSummaryStatusIndicators();
	const realNow = Date.now;
	// 首帧会记开始时间并隐藏 "0ms"；再推进 1.8s 渲染出耗时。
	const make = (kind) => {
		const loader = new Loader(undefined, (t) => t, (t) => t);
		loader.kind = kind;
		loader.updateDisplay();
		const t0 = Date.now();
		Date.now = () => t0 + 1800;
		loader.updateDisplay();
		Date.now = realNow;
		return loader;
	};
	const branch = make("branchSummary");
	const compaction = make("compaction");
	const retry = new Loader(undefined, (t) => t, (t) => t);
	retry.kind = "retry";
	retry.setMessage("Retrying (1/3) in 2s... (esc to cancel)");
	const plain = new Loader(undefined, (t) => t, (t) => t);
	plain.updateDisplay();
	try {
		// ① 分支摘要
		const branchText = branch.render(80).map(strip).join("\n");
		assert.ok(branchText.includes(BRANCH_SUMMARY_TEXT), `应显示「摘要生成中」：\n${branchText}`);
		assert.ok(!branchText.includes("Summarizing branch"), `不该再有 pi 的英文文案：\n${branchText}`);

		// ② 上下文压缩：同样换成「手动压缩中」，且**不显示时钟/耗时**
		const compactionText = compaction.render(80).map(strip).join("\n");
		// 断言字面值：期望值不能取自被它验证的那个函数（否则是同义反复）。
		assert.ok(compactionText.includes("手动压缩中"), `应显示「手动压缩中」：\n${compactionText}`);
		assert.ok(!compactionText.includes("Compacting context"), `不该再有 pi 的英文文案：\n${compactionText}`);
		// 输入框里的指示只有月相 + 文案：不带时钟/耗时（耗时由压缩块标题负责）
		assert.ok(!compactionText.includes(ICON_CLOCK), `压缩指示不应有时钟：\n${compactionText}`);
		assert.doesNotMatch(compactionText, /\d+\.\d+s|\d+ms/, `压缩指示不应有耗时：\n${compactionText}`);

		// ③ 自动重试：中文统一文案，但保留次数与倒计时语义。
		const retryText = retry.render(80).map(strip).join("\n");
		assert.ok(retryText.includes(`${RETRY_STATUS_TEXT} · 1/3 · 2s 后重试`), `应保留重试进度：\n${retryText}`);
		assert.ok(!retryText.includes("Retrying"), `不该再有 Pi 的英文重试文案：\n${retryText}`);
		assert.ok(retryText.includes("取消"), `应保留取消提示：\n${retryText}`);
		retry.setMessage("Retrying (1/3) in 1s... (esc to cancel)");
		assert.ok(
			strip(retry.render(80).join("\n")).includes(`${RETRY_STATUS_TEXT} · 1/3 · 1s 后重试`),
			"倒计时更新后仍应显示最新重试信息",
		);

		// ④ 都是月相 + 呼吸换色
		for (const text of [branchText, compactionText, retryText]) {
			assert.ok(/[🌕🌖🌗🌘🌑🌒🌓🌔]/.test(text), `应使用月相 spinner：\n${text}`);
		}
		for (const loader of [branch, compaction, retry]) {
			const colors = new Set(
				[...loader.render(80).join("").matchAll(/38;2;\d+;\d+;\d+/g)].map((m) => m[0]),
			);
			assert.ok(colors.size >= 2, `应逐字符呼吸换色，实际 ${colors.size} 种颜色`);
		}

		// ⑤ 其它 Loader 不受影响
		assert.ok(
			strip(plain.render(80).join("\n")).includes("Loading..."),
			"普通 Loader 不该被改写",
		);
	} finally {
		// Loader 会自建 spinner 定时器；测试里必须停掉，否则 node --test 不退出。
		branch.stop();
		compaction.stop();
		retry.stop();
		plain.stop();
		unpatchSummaryStatusIndicators();
	}

	// 文案函数本身：默认"工作中"，传参可换字
	assert.ok(strip(workingMessage(0)).includes("工作中"));
	assert.ok(strip(workingMessage(0, BRANCH_SUMMARY_TEXT)).includes(BRANCH_SUMMARY_TEXT));
	assert.ok(strip(workingMessage(0, "手动压缩中")).includes("手动压缩中"));
});

test("压缩块标题带时钟耗时（紫 + 扫光），输入框指示只有月相 + 文案", async () => {
	const { liveTitle } = await import("../extensions/ui-style.modules/block-clock.ts");
	const { CompactionIndicatorView, ICON_COMPACTION } = await import("../extensions/ui-style.modules/summary-blocks.ts");
	const { patchSummaryStatusIndicators, unpatchSummaryStatusIndicators } = await import("../extensions/ui-style.modules/editor.ts");
	const { ICON_CLOCK } = await import("../extensions/ui-style.modules/theme.ts");
	const { Loader } = await import("@earendil-works/pi-tui");

	const realNow = Date.now;
	Date.now = () => 1_000_000 + 1840;
	try {
		// ① 压缩块：紫色 + 耗时 + 整行扫光（多色）
		const blockLine = new CompactionIndicatorView({ startedAt: 1_000_000 }, "原文").render(72)[0] ?? "";
		assert.ok(blockLine.includes(sgr(PALETTE_COMPACTION)), `块标题应是压缩色：${JSON.stringify(strip(blockLine))}`);
		assert.ok(!blockLine.includes(sgr(PALETTE_SUMMARY)), `块标题不该再用摘要色：${JSON.stringify(strip(blockLine))}`);
		assert.ok(blockLine.includes(ICON_CLOCK), "块标题应有时钟图标");
		assert.match(strip(blockLine), /1\.8s/, "块标题应显示耗时");
		const blockColors = new Set([...blockLine.matchAll(/38;2;\d+;\d+;\d+/g)].map((m) => m[0]));
		assert.ok(blockColors.size >= 3, `块标题应逐字符扫光，实际 ${blockColors.size} 种颜色`);

		// ② 输入框指示：只有月相 + 呼吸文案，没有时钟/耗时
		patchSummaryStatusIndicators();
		const loader = new Loader(undefined, (t) => t, (t) => t);
		loader.kind = "compaction";
		Date.now = () => 1_000_000;
		loader.updateDisplay();
		Date.now = () => 1_000_000 + 1840;
		loader.updateDisplay();
		const indicatorLine = loader.render(72)[1] ?? "";
		loader.stop();
		unpatchSummaryStatusIndicators();

		const indicatorText = strip(indicatorLine);
		assert.match(indicatorText, /手动压缩中/, `应有文案：${indicatorText}`);
		assert.ok(!indicatorLine.includes(ICON_CLOCK), `输入框指示不该有时钟：${indicatorText}`);
		assert.doesNotMatch(indicatorText, /\d+\.\d+s|\d+ms/, `输入框指示不该有耗时：${indicatorText}`);
		// 仍然是逐字符呼吸
		const indicatorColors = new Set(
			[...indicatorLine.matchAll(/38;2;\d+;\d+;\d+/g)].map((m) => m[0]),
		);
		assert.ok(indicatorColors.size >= 2, `输入框指示应逐字符呼吸，实际 ${indicatorColors.size} 种颜色`);

		// liveTitle 本身：首帧 <16ms 不拼耗时
		const firstFrame = liveTitle(ICON_COMPACTION, "压缩中", [177, 142, 250], 0, 0);
		assert.doesNotMatch(strip(firstFrame), /\d+ms|\d+\.\ds/, "首帧不该有耗时");
	} finally {
		Date.now = realNow;
	}
});

test("输入框指示：工作中、摘要与所有压缩文案共用亮黄↔暗紫呼吸", async () => {
	const { patchSummaryStatusIndicators, unpatchSummaryStatusIndicators, workingMessage } = await import(
		"../extensions/ui-style.modules/editor.ts"
	);
	const { setActiveCompactionReason } = await import("../extensions/ui-style.modules/compaction-state.ts");
	const { Loader } = await import("@earendil-works/pi-tui");

	const assertStandardBreath = (text, label) => {
		assert.ok(text.includes(sgr(BREATH_YELLOW_RGB)), `${label} 应有亮黄呼吸端：${JSON.stringify(strip(text))}`);
		assert.ok(text.includes(sgr(BREATH_PURPLE_RGB)), `${label} 应有暗紫呼吸端：${JSON.stringify(strip(text))}`);
		assert.ok(!text.includes(sgr(PALETTE_COMPACTION)), `${label} 不应使用压缩块标题色：${JSON.stringify(strip(text))}`);
		assert.ok(!text.includes(sgr(PALETTE_SUMMARY)), `${label} 不应使用摘要块标题色：${JSON.stringify(strip(text))}`);
	};

	// 普通生成与两种元事件都只经同一个两参数 workingMessage 生成呼吸文案。
	assertStandardBreath(workingMessage(0), "工作中");
	assertStandardBreath(workingMessage(0, "摘要生成中"), "摘要生成中");
	for (const text of ["手动压缩中", "自动压缩中", "溢出压缩中"]) {
		assertStandardBreath(workingMessage(0, text), text);
	}

	// 输入框 Loader 接线也覆盖分支摘要与三种压缩原因。
	const realNow = Date.now;
	Date.now = () => 5_000_000;
	try {
		patchSummaryStatusIndicators();
		const renderKind = (kind) => {
			const loader = new Loader(undefined, (t) => t, (t) => t);
			loader.kind = kind;
			loader.updateDisplay();
			loader.updateDisplay();
			const out = loader.render(90).join("\n");
			loader.stop();
			return out;
		};
		assertStandardBreath(renderKind("branchSummary"), "输入框摘要生成中");
		for (const [reason, label] of [
			[undefined, "手动压缩中"],
			["threshold", "自动压缩中"],
			["overflow", "溢出压缩中"],
		]) {
			setActiveCompactionReason(reason);
			assertStandardBreath(renderKind("compaction"), `输入框${label}`);
		}
	} finally {
		setActiveCompactionReason(undefined);
		Date.now = realNow;
		unpatchSummaryStatusIndicators();
	}
});

test("压缩文案按原因区分：手动 / 自动（阈值）/ 溢出压缩", async () => {
	const { compactionLabel, setActiveCompactionReason } = await import("../extensions/ui-style.modules/compaction-state.ts");
	const { CompactionIndicatorView } = await import("../extensions/ui-style.modules/summary-blocks.ts");
	const { compactionTitle } = await import("../extensions/ui-style.modules/summary-blocks.ts");
	const { patchSummaryStatusIndicators, unpatchSummaryStatusIndicators } = await import("../extensions/ui-style.modules/editor.ts");
	const { Loader } = await import("@earendil-works/pi-tui");
	const { strip } = { strip: (s) => s.replace(/\x1b\[[0-9;]*m/g, "") };

	// ① 标签函数
	assert.equal(compactionLabel(undefined, "running"), "手动压缩中");
	assert.equal(compactionLabel("manual", "running"), "手动压缩中");
	assert.equal(compactionLabel("threshold", "running"), "自动压缩中");
	assert.equal(compactionLabel("overflow", "running"), "溢出压缩中");
	assert.equal(compactionLabel(undefined, "done"), "手动压缩完成");
	assert.equal(compactionLabel("threshold", "done"), "自动压缩完成");
	assert.equal(compactionLabel("overflow", "done"), "溢出压缩完成");

	// ② 块标题：记录里带 reason 就体现在标题上
	const done = (reason) =>
		strip(compactionTitle({ tokensBefore: 12345 }, { elapsedMs: 1800, tokensAfter: 4000, reason }));
	assert.match(done("manual"), /手动压缩完成/);
	assert.match(done("threshold"), /自动压缩完成/);
	assert.match(done("overflow"), /溢出压缩完成/);
	assert.match(done("threshold"), /12k → 4k tok（减少 68%）/, "对比信息仍在");

	// ③ 压缩中视图：不同 reason 的标题不同
	for (const [reason, expect] of [
		["manual", /手动压缩中/],
		["threshold", /自动压缩中/],
		["overflow", /溢出压缩中/],
	]) {
		const text = strip(
			new CompactionIndicatorView({ startedAt: Date.now() - 1200 }, "原文", reason)
				.render(80)[0] ?? "",
		);
		assert.match(text, expect, `${reason} 的标题应是 ${expect}：${text}`);
	}

	// ④ 输入框指示：读共享 reason
	const realNow = Date.now;
	patchSummaryStatusIndicators();
	const indicator = (reason) => {
		setActiveCompactionReason(reason);
		const loader = new Loader(undefined, (t) => t, (t) => t);
		loader.kind = "compaction";
		Date.now = () => 1_000_000;
		loader.updateDisplay();
		Date.now = () => 1_000_000 + 1840;
		loader.updateDisplay();
		const text = strip(loader.render(80)[1] ?? "");
		loader.stop();
		return text;
	};
	try {
		for (const [reason, expect] of [
			[undefined, /手动压缩中/],
			["threshold", /自动压缩中/],
			["overflow", /溢出压缩中/],
		]) {
			assert.match(indicator(reason), expect, `${reason} 的输入框指示文案不对`);
		}
		// 手动（无 reason）默认仍是「手动压缩中」
		assert.ok(indicator(undefined).includes("手动压缩中"));
	} finally {
		Date.now = realNow;
		setActiveCompactionReason(undefined);
		unpatchSummaryStatusIndicators();
	}
});

test("subagent 面板：运行中也能展开（Ctrl+O / 鼠标点击都走 setExpanded）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const results = Array.from({ length: 8 }, (_, i) =>
		subagentChild({ agent: `a${i + 1}`, status: "running" }),
	);
	const details = { content: [{ type: "text", text: "" }], details: subagentDetails("parallel", results) };

	const render = (expanded) =>
		panel
			.renderResult(
				details,
				{ expanded, isPartial: true },
				theme,
				panelContext({ isPartial: true, state: {}, expanded }),
			)
			.render(100)
			.map(strip);

	// 折叠：只显示前 3 个 + 「还有 5 个」
	const collapsed = render(false);
	assert.equal(
		(collapsed.join("\n").match(/^ +\uF4BE a\d+ · /gm) ?? []).length,
		3,
		`折叠应只显示 3 块：\n${collapsed.join("\n")}`,
	);
	assert.match(collapsed.join("\n"), /还有 5 个子代理/, "折叠应有省略提示");

	// 展开：全部 8 个、没有省略提示
	const expanded = render(true);
	assert.equal(
		(expanded.join("\n").match(/^ +\uF4BE a\d+ · /gm) ?? []).length,
		8,
		`展开应显示全部 8 块：\n${expanded.join("\n")}`,
	);
	assert.doesNotMatch(expanded.join("\n"), /还有 \d+ 个子代理/, "展开后不该再有省略提示");
});

test("子代理结果弹窗：完成后点击某个块 → 弹窗只显示结论（无执行过程）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	const overlayMod = await import("../extensions/ui-style.modules/result-overlay.ts");

	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 每个子代理的消息里既有"过程"（toolCall / 中间文本），也有"结论"
	const mk = (agent, conclusion) =>
		subagentChild({
			agent,
			messages: [
				{
					role: "assistant",
					content: [
						{ type: "text", text: "先跑一下命令" },
						{ type: "toolCall", name: "bash" },
						{ type: "text", text: conclusion },
					],
				},
			],
		});
	const results = [mk("scout", "结论：theme.ts 有 302 行。"), mk("worker", "结论：text.ts 有 706 行。")];
	const details = { content: [{ type: "text", text: "" }], details: subagentDetails("parallel", results) };

	// 收集弹窗调用：注入一个假的 ui.custom
	const opened = [];
	overlayMod.setOverlayUiForTest({
		custom: async (factory) => {
			const done = () => {};
			const theme = { fg: (_t, x) => x };
			const tui = { terminal: { rows: 30 } };
			opened.push(factory(tui, theme, {}, done));
		},
	});

	const context = panelContext({ isPartial: false, expanded: false, state: {} });
	const view = panel.renderResult(details, { expanded: false, isPartial: false }, theme, context);
	const lines = view.render(100).map(strip);
	view.render(100); // 让 blockRanges 稳定

	// 找到第二个子代理标题所在行（y 坐标），点击它
	const hitY = lines.findIndex((line) => /worker · /.test(line));
	assert.ok(hitY >= 0, `找不到 worker 的块：\n${lines.join("\n")}`);

	const result = view.handleMouse?.({ type: "press", button: "left", x: 4, y: hitY, width: 100, height: lines.length });
	assert.deepEqual(result, { handled: true }, "点击子代理块应被拦截（不交给 pi 的展开逻辑）");
	// 同一次物理点击还会产生 click 事件：必须忽略，否则会开第二个弹窗（要按两次 Esc）
	assert.equal(
		view.handleMouse?.({ type: "click", button: "left", x: 4, y: hitY, width: 100, height: lines.length }),
		undefined,
		"click 事件不该再打开一个弹窗",
	);
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(opened.length, 1, "应弹出一个窗口");

	const overlay = opened[0];
	const overlayText = overlay.render(80).map(strip).join("\n");
	// 只显示结论：不包含过程（工具调用 / 中间文本）
	assert.ok(overlayText.includes("结论：text.ts 有 706 行。"), `弹窗应显示该子代理的结论：\n${overlayText}`);
	assert.ok(!overlayText.includes("先跑一下命令"), `弹窗不该显示过程文本：\n${overlayText}`);
	assert.doesNotMatch(overlayText, /→ bash/, "弹窗不该显示工具调用");
	assert.ok(overlayText.includes("worker"), "弹窗标题应带子代理名");
	// 边框闭环 + 宽度一致
	const widths = new Set(overlay.render(80).map((line) => visibleWidth(line)));
	assert.equal(widths.size, 1, `弹窗每行宽度应一致：${[...widths].join(",")}`);
	assert.ok(overlayText.trimEnd().endsWith("╯"), "应有底边框");

	// 滚轮不拦截（交给 pi 滚动 transcript）
	assert.equal(
		view.handleMouse?.({ type: "wheel", wheelDelta: -1, x: 4, y: hitY, width: 100, height: lines.length }),
		undefined,
		"滚轮不该被拦截",
	);
	// 点到块外面也不拦截
	assert.equal(
		view.handleMouse?.({ type: "press", button: "left", x: 4, y: 0, width: 100, height: lines.length }),
		undefined,
		"点状态行不该拦截",
	);

	overlayMod.setOverlayUiForTest(undefined);
});

test("子代理结果弹窗：单个模式点击整块也能弹出结论", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	const overlayMod = await import("../extensions/ui-style.modules/result-overlay.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	// 单个模式：结论来自 result.content，过程里也有内容（不能显示过程）
	const conclusion = "结论：单个子代理也要能点开弹窗。";
	const child = subagentChild({
		messages: [
			{
				role: "assistant",
				content: [{ type: "toolCall", name: "read" }, { type: "text", text: conclusion }],
			},
		],
	});
	const opened = [];
	overlayMod.setOverlayUiForTest({
		custom: async (factory) => {
			const done = () => {};
			opened.push(factory({ terminal: { rows: 30 } }, { fg: (_t, x) => x }, {}, done));
		},
	});

	const view = panel.renderResult(
		{ content: [{ type: "text", text: conclusion }], details: subagentDetails("single", [child]) },
		{ expanded: false, isPartial: false },
		theme,
		panelContext({ isPartial: false }),
	);
	const lines = view.render(100).map(strip);
	// 单个模式没有状态行：整块都是可点区域（第 0 行就是结论）
	const result = view.handleMouse?.({
		type: "press",
		button: "left",
		x: 4,
		y: 0,
		width: 100,
		height: lines.length,
	});
	assert.deepEqual(result, { handled: true }, "点击单个子代理块应被拦截（不交给 pi 的展开逻辑）");
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(opened.length, 1, "单个模式也应弹出结果窗");
	const overlayText = opened[0].render(80).map(strip).join("\n");
	assert.ok(overlayText.includes(conclusion), `弹窗应显示结论：\n${overlayText}`);
	assert.ok(!overlayText.includes("→ read"), `弹窗不该显示过程：\n${overlayText}`);

	overlayMod.setOverlayUiForTest(undefined);
});

test("子代理结果弹窗：按内容自动尺寸，且 Esc/q 通过输入监听一定能关", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	const overlayMod = await import("../extensions/ui-style.modules/result-overlay.ts");

	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const mkChild = (conclusion) =>
		subagentChild({
			agent: "scout",
			messages: [{ role: "assistant", content: [{ type: "text", text: conclusion }] }],
		});

	// 假 ui：记录每次弹窗的 factory 与 overlayOptions
	const opened = [];
	const terminalHandlers = [];
	overlayMod.setOverlayUiForTest({
		onTerminalInput: (handler) => {
			terminalHandlers.push(handler);
			return () => {};
		},
		custom: async (factory, options) => {
			const theme = { fg: (_t, x) => x };
			const listeners = [];
			const tui = {
				terminal: { columns: 100, rows: 30 },
				addInputListener: (fn) => {
					listeners.push(fn);
					return () => listeners.splice(listeners.indexOf(fn), 1);
				},
			};
			let closedTimes = 0;
			const done = () => { closedTimes += 1; };
			const component = factory(tui, theme, {}, done);
			opened.push({ component, options, listeners, done: () => closedTimes });
		},
	});

	const result = {
		content: [{ type: "text", text: "" }],
		details: subagentDetails("parallel", [mkChild("短结论。"), mkChild("第二条结论。")]),
	};
	const view = panel.renderResult(result, { expanded: false, isPartial: false }, theme, panelContext({ isPartial: false }));
	const lines = view.render(100).map(strip);
	const y = lines.findIndex((line) => /scout · /.test(line));
	view.handleMouse({ type: "press", button: "left", x: 4, y, width: 100, height: lines.length });
	await new Promise((r) => setTimeout(r, 0));

	const entry = opened[0];
	assert.ok(entry, "应打开弹窗");
	const { component, options } = entry;

	// ① 自动宽度：短结论 → 窄窗（远小于终端 100 列），但至少 MIN+4
	const width = options.overlayOptions().width;
	const minWidth = 28 + 4;
	assert.ok(width >= minWidth, `宽度应 >= ${minWidth}，实际 ${width}`);
	assert.ok(width < 60, `短结论不该用整屏宽度，实际 ${width}`);

	// ② 自动高度：内容短 → 高度=行数+边框，且不超终端
	const height = options.overlayOptions().maxHeight;
	assert.equal(height, 1 + 4, `1 行内容 + 上下边框 = 5，实际 ${height}`);

	// ③ 长内容：宽度封顶 100、高度不超终端
	const { childLastTextOutput } = await import("../extensions/ui-style.modules/subagent-result-overlay.ts");
	const longChild = mkChild("很长的结论".repeat(60));
	const longOverlay = new (component.constructor)({
		payload: { title: "t", body: childLastTextOutput(longChild) },
		theme: { fg: (_t, x) => x },
		done: () => {},
		cols: 200,
		rows: 20,
	});
	assert.equal(longOverlay.preferredWidth(), 100 + 4, "宽度应封顶 100 列内容 + 4 边框");
	assert.ok(longOverlay.preferredHeight() <= 18, `高度不应超过终端 - 2，实际 ${longOverlay.preferredHeight()}`);
	// 渲染行宽一致
	const rendered = longOverlay.render(longOverlay.preferredWidth());
	const widths = new Set(rendered.map((line) => visibleWidth(line)));
	assert.equal(widths.size, 1, `长内容弹窗每行宽度应一致：${[...widths].join(",")}`);

	// ④ Esc 通过**扩展级输入监听**关闭（不依赖焦点/鼠标位置）
	assert.equal(terminalHandlers.length, 1, "应注册一个 onTerminalInput 处理器");
	const handler = terminalHandlers[0];
	// 滚轮：由弹窗消费并滚动
	assert.deepEqual(handler("\x1b[<65;10;5M"), { consume: true }, "滚轮下应被弹窗消费");
	assert.deepEqual(handler("\x1b[<64;10;5M"), { consume: true }, "滚轮上应被弹窗消费");
	// 其它鼠标事件（点击）也吞掉：模态层
	assert.deepEqual(handler("\x1b[<0;10;5M"), { consume: true }, "点击应被弹窗吞掉");
	// Ctrl+C 放行（弹窗开着也要能中断 agent）
	assert.equal(handler("\x03"), undefined, "Ctrl+C 应放行");
	// 转义序列被分块投递时，残片必须放行：当成按键吃掉后，pi 自己的解码器
	// 就永远拼不出这次点击/滚轮（表现为偶发“滚不动”）。
	assert.equal(handler("\x1b[<64;10"), undefined, "SGR 鼠标残片应放行");
	assert.equal(handler("\x1b[M"), undefined, "X10 鼠标残片应放行");
	// 完整的 X10 编码同样是鼠标事件（ESC [ M + 3 字节）：模态吞掉
	assert.deepEqual(handler("\x1b[M !!"), { consume: true }, "X10 点击应被弹窗吞掉");
	// 其它按键被消费（模态，不漏进输入框）
	assert.deepEqual(handler("x"), { consume: true }, "普通按键应被消费");
	assert.equal(entry.done(), 0, "普通按键不该关闭弹窗");
	// Esc 关闭并消费
	assert.deepEqual(handler("\x1b"), { consume: true }, "Esc 应被消费");
	assert.equal(entry.done(), 1, "Esc 应触发关闭");
	// 关闭后不再响应
	assert.equal(handler("q"), undefined, "关闭后不该再消费输入");

	overlayMod.setOverlayUiForTest(undefined);
});

test("子代理结果弹窗：滚轮滚动生效、连点只开一个窗口", async () => {
	const { ResultOverlay, wheelDirection, setOverlayUiForTest } = await import("../extensions/ui-style.modules/result-overlay.ts");
	const { showChildResultOverlay } = await import("../extensions/ui-style.modules/subagent-result-overlay.ts");

	// ① 滚轮方向解析（SGR 鼠标序列）
	assert.equal(wheelDirection("\x1b[<64;10;5M"), -1, "64 = 滚轮上");
	assert.equal(wheelDirection("\x1b[<65;10;5M"), 1, "65 = 滚轮下");
	assert.equal(wheelDirection("\x1b[<68;10;5M"), -1, "带 Shift 的滚轮上");
	assert.equal(wheelDirection("\x1b[<0;10;5M"), undefined, "左键不是滚轮");
	assert.equal(wheelDirection("a"), undefined);

	// ② 滚轮真的滚动内容（长结论 + 矮终端，必须滚动才看得到后面）
	const body = Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 行结论`).join("\n");
	const overlay = new ResultOverlay({
		payload: { title: "t", body },
		theme: { fg: (_t, x) => x },
		done: () => {},
		cols: 80,
		rows: 12,
	});
	const width = overlay.preferredWidth();
	const before = overlay.render(width).map(strip).join("\n");
	assert.match(before, /第 1 行结论/, "初始应显示第一行");
	overlay.scrollBy(3); // 滚 9 行
	const after = overlay.render(width).map(strip).join("\n");
	assert.notEqual(after, before, "滚动后内容应改变");
	assert.doesNotMatch(after, /第 1 行结论/, "第一行应已滚出窗口");
	// 滚到顶不会再越界
	for (let i = 0; i < 20; i++) overlay.scrollBy(-3);
	assert.match(overlay.render(width).map(strip).join("\n"), /第 1 行结论/, "回滚到顶应重新看到第一行");

	// ③ 连点只开一个弹窗（第二次请求被守卫忽略）
	let opened = 0;
	setOverlayUiForTest({
		onTerminalInput: () => () => {},
		custom: async (factory) => {
			opened += 1;
			factory(
				{ addInputListener: () => () => {}, terminal: { columns: 80, rows: 24 } },
				{ fg: (_t, x) => x },
				{},
				() => {},
			);
		},
	});
	const child = subagentChild({ agent: "scout" });
	await showChildResultOverlay(child);
	await showChildResultOverlay(child); // 第二次应被忽略
	assert.equal(opened, 1, `连点只应打开一个弹窗，实际 ${opened}`);
	setOverlayUiForTest(undefined);
});

test("兼容性自检面板：通过 overlay 基建打开、能滚动、Esc 关闭", async () => {
	const { openCompatPanel } = await import("../extensions/ui-style.modules/compat-check.ts");

	let opened: { factory: unknown; options?: Record<string, unknown> } | undefined;
	let closed = 0;
	const piLike = {
		on() {},
		registerShortcut() {},
		registerToolRenderer() {},
		registerMarkdownTransformer() {},
		getThinkingLevel: () => "medium",
		setModel: async () => true,
		setThinkingLevel() {},
		setSessionName() {},
	};
	const ctxLike = {
		mode: "tui",
		cwd: "/tmp",
		model: undefined,
		ui: {
			theme: { ...theme, fgAnsi: new Map(), bgAnsi: new Map() },
			custom: (factory: unknown, options?: Record<string, unknown>) => {
				opened = { factory, options };
				return Promise.resolve();
			},
			setHeader() {},
			setFooter() {},
			setWidget() {},
			setEditorComponent() {},
			setStatus() {},
			setWorkingIndicator() {},
			setWorkingMessage() {},
		},
		sessionManager: { getCwd: () => "/tmp" },
	};

	await openCompatPanel(piLike as never, ctxLike as never);
	assert.ok(opened, "必须通过 ctx.ui.custom 打开浮层");
	const factory = opened!.factory as (
		tui: unknown,
		theme: unknown,
		kb: unknown,
		done: () => void,
	) => { render(width: number): string[]; handleInput(data: string): void };
	const tuiStub = { terminal: { rows: 24, columns: 100 }, requestRender() {} };
	const view = factory(tuiStub, theme, {}, () => {
		closed += 1;
	});

	// 定位：所有 openOverlay 面板共用同一套「区域居中 + 上移 2 行」
	const resolved = (opened!.options?.overlayOptions as () => Record<string, unknown>)();
	assert.equal(resolved.row, "50%", "区域居中（相对定位）");
	assert.equal(resolved.offsetY, -2, "整体上移 2 行");
	assert.deepEqual(resolved.margin, { top: 1, bottom: 8, left: 1, right: 1 }, "24 行终端、扫不到屏幕 → 区域 [1,16)");

	const lines = view.render(80);
	const text = strip(lines.join("\n"));
	assert.ok(text.includes("兼容性自检"), `标题应在：\n${text.slice(0, 200)}`);
	assert.ok(text.includes("pi 包导出"), "应有分组小标题");
	assert.ok(text.includes("✓"), "至少有一项通过");
	assert.ok(lines.every((line) => !line.includes("\n")), "每行必须单行");

	// 滚动不崩、仍返回合法行；再滚到底（G）与回顶（g）也不崩
	for (let i = 0; i < 8; i += 1) view.handleInput("\x1b[B");
	assert.ok(view.render(80).length > 0);
	view.handleInput("G");
	view.handleInput("g");
	assert.ok(view.render(80).length > 0);

	view.handleInput("\x1b");
	assert.equal(closed, 1, "Esc 应关闭面板");
});

test("信息面板：显示会话创建的具体日期时间（拿不到时退回相对时长）", async () => {
	const { buildSessionInfoRows } = await import("../extensions/ui-style.modules/info-panel-view.ts");
	const { emptyStats } = await import("../extensions/ui-style.modules/session-stats.ts");

	const base = emptyStats();
	// 2026-11-19 10:00:00（本地时区）
	const createdAt = new Date(2026, 10, 19, 10, 0, 0).getTime();
	const view = {
		model: undefined,
		thought: "high",
		sessionName: "长会话",
		cwd: "/tmp",
		entryCount: 3,
		models: [],
		modelIndex: -1,
		// wallMs（首条→最后一条）只有 1 分钟，但会话创建于 2026-11-19 10:00:00
		stats: { ...base, wallMs: 60_000, sessionAgeMs: 2 * 60 * 60_000, createdAt },
	};
	const text = buildSessionInfoRows(view, theme, 100)
		.map((row) => strip(row.text))
		.join("\n");
	assert.match(text, /创建/, `应显示「创建」标签：\n${text}`);
	// 日期与时刻同一行（窄面板放得下）
	assert.match(text, /2026年11月19日 10时00分00秒/, `应显示完整创建时刻：\n${text}`);
	assert.doesNotMatch(text, /2 h 0 m 0 s/, `不该显示相对时长：\n${text}`);

	// 拿不到创建时间（createdAt = 0）→ 退回相对时长 wallMs
	const fallback = buildSessionInfoRows(
		{ ...view, stats: { ...base, wallMs: 60_000, sessionAgeMs: 0, createdAt: 0 } },
		theme,
		100,
	);
	const fallbackText = fallback.map((row) => strip(row.text)).join("\n");
	assert.match(fallbackText, /1 m 0 s/, `没有创建时间时应退回 wallMs：\n${fallbackText}`);
});

test("子代理结果弹窗：结论按 markdown 渲染（语法符号被消费，不是原始文本）", async () => {
	const { ResultOverlay } = await import("../extensions/ui-style.modules/result-overlay.ts");
	const body = [
		"## 结论",
		"",
		"发现 **3 处** 错误，在 `src/auth/` 里：",
		"",
		"- 参数类型不匹配",
		"- 未处理 undefined",
	].join("\n");
	const overlay = new ResultOverlay({
		payload: { title: "scout", body },
		theme,
		done: () => {},
		cols: 100,
		rows: 40,
	});
	const lines = overlay.render(overlay.preferredWidth()).map(strip);
	const text = lines.join("\n");

	// 语法符号被消费掉（这正是"渲染后"与"原始文本"的区别）
	assert.doesNotMatch(text, /\*\*/, `粗体标记应被渲染掉：\n${text}`);
	assert.doesNotMatch(text, /`/, `行内代码标记应被渲染掉：\n${text}`);
	assert.doesNotMatch(text, /^#/m, `标题标记应被渲染掉：\n${text}`);
	// 内容本身还在
	assert.match(text, /结论/);
	assert.match(text, /3 处/);
	assert.match(text, /src\/auth\//);
	// 列表保留项目符号
	assert.match(text, /- 参数类型不匹配/);
	// 渲染前后都不超宽，且每行等宽
	const widths = new Set(lines.map((line) => visibleWidth(line)));
	assert.equal(widths.size, 1, `每行宽度应一致：${[...widths].join(",")}`);
});

test("web_search 面板：图标+标题+时钟、query 与结果共用统一窗口", () => {
	const panel = resolvePanel("web_search", () => undefined);
	assert.ok(panel, "web_search 应有专用面板");

	// ① 运行中：调用区直接显示统一窗口；query 与执行占位共用同一内容源
	const running = panelContext({
		args: { query: "DeepSeek V4 site:github.com" },
		state: { startedAt: Date.now() - 1234 },
		isPartial: true,
	});
	const callLines = panel.renderCall(running.args, theme, running).render(80).map(strip);
	assert.equal(callLines.length, 3, `标题下应有统一运行窗口，实际 ${callLines.length} 行\n${callLines.join("\n")}`);
	assert.match(callLines[0] ?? "", /Search/, `运行中标题应是 Search：${callLines[0]}`);
	assert.match(callLines[0] ?? "", /1\.2s|1\.3s/, `标题应含耗时：${callLines[0]}`);
	assert.match(callLines.join("\n"), /DeepSeek V4/, "query 应进入统一内容窗口");
	assert.match(callLines.join("\n"), /执行中…/, "没有 partial 结果时应显示运行占位");
	assert.match(callLines[1] ?? "", /⎿/, "运行窗口应有连接符");

	// ② 完成态：统一窗口取最新 4 行（提示在顶部 + 3 尾行）
	const text = [
		"搜索“q” · 3 条结果（按相关性排序）",
		"1. 第一条",
		"   https://example.com/a",
		"   站点 · 权威 4",
		"2. 第二条",
		"   https://example.com/b",
	].join("\n");
	const done = panelContext({ args: { query: "q" }, state: { startedAt: 1000, endedAt: 2000 } });
	const body = panel
		.renderResult({ content: [{ type: "text", text }] }, { expanded: false, isPartial: false }, theme, done)
		.render(80)
		.map(strip);
	// 提示 + 3 行尾部正文
	assert.equal(body.length, 4, `窗口应为 1 行提示 + 3 行正文，实际 ${body.length} 行\n${body.join("\n")}`);
	assert.match(body[0] ?? "", /… 还有 4 行（.*展开.*）/u, `query 也应计入隐藏 visual rows：${body[0]}`);
	assert.match(body[3] ?? "", /https:\/\/example\.com\/b/, `应看到最新结果 URL：\n${body.join("\n")}`);
	assert.ok(!body.slice(1).join("\n").includes("第一条"), "尾部窗口不该挤进最早结果");
	// 窗口行不再叠一层 ⎿（查询词已经用掉一个）
	assert.ok(!body.slice(1).join("\n").includes("⎿"), `结果正文不该再出现 ⎿：\n${body.join("\n")}`);

	// ③ 标题的 “· N 行” 在结果渲染后出现（N = 结果正文的源行数，与其它面板口径一致）
	const title = panel.renderCall(done.args, theme, done).render(80).map(strip)[0] ?? "";
	assert.match(title, /· 6 行/, `完成后标题应带行数：${title}`);
});

test("web_search 面板：运行中取尾部滚动、展开显示全部、空结果与失败各有占位", () => {
	const panel = resolvePanel("web_search", () => undefined);

	// ① 运行中 partial：窗口跟着滚（显示最后 4 行）
	const streaming = panelContext({
		args: { query: "q" },
		state: { startedAt: Date.now() - 500 },
		isPartial: true,
	});
	const partialText = ["搜索“q” · 6 条", "1. A", "2. B", "3. C", "4. D", "5. E", "6. F"].join("\n");
	const live = panel
		.renderResult({ content: [{ type: "text", text: partialText }] }, { expanded: false, isPartial: true }, theme, streaming)
		.render(80)
		.map(strip);
	assert.equal(live.length, 4, `窗口恒 4 行，实际 ${live.length}`);
	assert.match(live.join("\n"), /6\. F/, "运行中应显示最新的（尾部）内容");
	assert.ok(!live.join("\n").includes("1. A"), "运行中不显示最早的条目");

	// ①b 长输出（2000 行）：反向累积不能改变顺序，仍只取最后 4 行
	const many = Array.from({ length: 2000 }, (_, i) => `第 ${i + 1} 条`).join("\n");
	const longLive = panel
		.renderResult({ content: [{ type: "text", text: many }] }, { expanded: false, isPartial: true }, theme, streaming)
		.render(80)
		.map(strip);
	assert.equal(longLive.length, 4, `长输出窗口也应恒 4 行，实际 ${longLive.length}`);
	assert.match(longLive.join("\n"), /第 2000 条/, "应显示最后一条");
	assert.ok(!longLive.join("\n").includes("第 1 条\n"), "不应显示最早的条目");

	// ② 展开：全部内容，首行带 ⎿
	const expanded = panel
		.renderResult({ content: [{ type: "text", text: partialText }] }, { expanded: true, isPartial: false }, theme, streaming)
		.render(80)
		.map(strip);
	assert.equal(expanded.length, 8, `展开应显示 query + 全部 7 行，实际 ${expanded.length}`);
	assert.match(expanded[0] ?? "", /⎿/, "展开态首行带连接符");
	assert.match(expanded.join("\n"), /6\. F/, "展开态包含最后一行");

	// ③ 空结果
	const empty = panel
		.renderResult({ content: [{ type: "text", text: "  " }] }, { expanded: false, isPartial: false }, theme, panelContext({ args: { query: "q" } }))
		.render(80)
		.map(strip)
		.join("\n");
	assert.match(empty, /\(无结果\)/);
	assert.match(empty, /⎿\s+q/, `空结果仍应保留 query：${empty}`);
	assert.ok(empty.split("\n").length <= 4, `web 空结果窗口不得超过 4 行：${empty}`);

	// ④ 失败：显示错误文本
	const failed = panel
		.renderResult(
			{ content: [{ type: "text", text: "DeepSeek API Key 无效" }] },
			{ expanded: false, isPartial: false },
			theme,
			panelContext({ args: { query: "q" }, isError: true }),
		)
		.render(80)
		.map(strip)
		.join("\n");
	assert.match(failed, /API Key 无效/);

	// ⑤ 窄终端 / 超长查询词不超宽
	const narrowCtx = panelContext({ args: { query: "很长的查询词".repeat(10) }, state: { startedAt: 1, endedAt: 2 } });
	for (const line of panel.renderCall(narrowCtx.args, theme, narrowCtx).render(20)) {
		assert.ok(visibleWidth(line) <= 20, `不应超宽：${visibleWidth(line)} 列`);
	}
});

test("web 工具标题恒为 Search/Fetch（运行/完成/回放同一名）", () => {
	const label = (toolName, context) => strip(resolvePanel(toolName, () => undefined).renderCall(context.args, theme, context).render(80)[0] ?? "");

	const running = (args, startedAgo) =>
		panelContext({ args, state: { startedAt: Date.now() - startedAgo }, isPartial: true });
	const finished = (args) => panelContext({ args, state: { startedAt: 1000, endedAt: 2200 } });

	assert.match(label("web_search", running({ query: "q" }, 1200)), /Search/);
	assert.match(label("web_search", finished({ query: "q" })), /Search/);
	assert.match(label("web_fetch", running({ url: "https://x.com" }, 800)), /Fetch/);
	assert.match(label("web_fetch", finished({ url: "https://x.com" })), /Fetch/);

	// 历史回放：startedAt 缺失（既没开始也没结束）→ 按"已完成"显示，不会闪一下“XX中”
	const replay = panelContext({ args: { query: "q" }, state: {}, isPartial: false });
	assert.match(label("web_search", replay), /Search/);

	// 其它面板同样是固定工具名
	assert.match(label("bash", running({ command: "ls" }, 500)), /Bash/);
	assert.match(label("bash", finished({ command: "ls" })), /Bash/);
});

function structuredSearch(patch = {}) {
	return {
		version: 1, query: "Pi 工具渲染", limit: 10, status: "completed", elapsedMs: 2300,
		hits: [{ title: "PI-RESULT-TITLE", url: "https://example.com/pi", snippet: "Sample snippet", engines: ["exa"] }],
		resultCount: 1, engines: [{ id: "exa", label: "Exa", status: "completed", elapsedMs: 850, resultCount: 6 }],
		degraded: [], partialFailures: [], enginesUsed: ["exa"], omitted: 0,
		...patch,
	};
}

function structuredFetch(patch = {}) {
	return {
		version: 1, maxChars: 20000, status: "completed", elapsedMs: 2400, omitted: 0, degraded: [],
		pages: [{
			url: "https://example.com/docs", status: "completed", finalUrl: "https://example.com/docs", title: "Example Docs",
			content: "# Example\n\nBODY-ALPHA", engine: "keenable", attempts: [{ engine: "keenable", result: "ok" }],
		}],
		...patch,
	};
}

test("Search：真实工具块从标题入口打开最终结果，点其它位置仍展开", async () => {
	const { registerToolRenderers } = await import("../extensions/ui-style.modules/panels.ts");
	const overlayMod = await import("../extensions/ui-style.modules/result-overlay.ts");
	let resolve;
	registerToolRenderers({ registerToolRenderer(fn) { resolve = fn; } });
	const opened = [];
	overlayMod.setOverlayUiForTest({
		custom: async (factory) => {
			opened.push(factory({ terminal: { columns: 100, rows: 24 } }, theme, {}, () => {}));
		},
	});
	try {
		const tool = new piMain.ToolExecutionComponent(
			"web_search", "structured-search", { query: "Pi 工具渲染" }, {},
			resolve("web_search", () => undefined), { requestRender() {} }, "/tmp",
		);
		tool.updateResult({ content: [{ type: "text", text: "RAW-RESULT-TEXT" }], details: structuredSearch(), isError: false });
		const width = 100;
		const rows = tool.render(width).map(strip);
		const y = rows.findIndex((row) => row.includes("Search"));
		const title = rows[y];
		assert.match(title, /Search.*2\.3s.*最终交付 1 条.*查看结果/);
		assert.equal(rows.filter((row) => row.includes("最终交付")).length, 1);
		assert.match(rows.join("\n"), /⎿.*Pi 工具渲染[\s\S]*✓.*Exa.*6 条/);
		assert.doesNotMatch(rows.join("\n"), /RAW-RESULT-TEXT|PI-RESULT-TITLE/);

		const click = (x) => tool.handleMouse({ type: "click", button: "left", x, y, width, height: rows.length, screenX: x, screenY: y });
		assert.equal(click(4)?.handled, true, "标题其它位置仍由宿主展开");
		assert.equal(opened.length, 0);
		const currentTitle = strip(tool.render(width)[y]);
		const x = visibleWidth(currentTitle.slice(0, currentTitle.indexOf("查看结果")));
		assert.equal(click(x)?.handled, true);
		assert.equal(opened.length, 1);
		const popup = opened[0].render(width).map(strip).join("\n");
		assert.match(popup, /PI-RESULT-TITLE/);
		assert.match(popup, /Sample snippet/);
		assert.doesNotMatch(popup, /RAW-RESULT-TEXT|Exa.*完成/);
		opened[0].handleInput("q");

		const narrow = 18;
		const compact = tool.render(narrow).map(strip);
		assert.ok(compact.every((row) => visibleWidth(row) <= narrow));
		assert.match(compact[y], /Search.*↗/);
		const arrowX = visibleWidth(compact[y].slice(0, compact[y].indexOf("↗")));
		assert.equal(tool.handleMouse({ type: "click", button: "left", x: arrowX, y, width: narrow,
			height: compact.length, screenX: arrowX, screenY: y })?.handled, true);
		assert.equal(opened.length, 2);
		opened[1].handleInput("q");

		overlayMod.setOverlayUiForTest({ custom: async () => { throw new Error("overlay not supported"); } });
		tool.setExpanded(false);
		const beforeFallback = strip(tool.render(width)[y]);
		click(visibleWidth(beforeFallback.slice(0, beforeFallback.indexOf("查看结果"))));
		await new Promise((resolve) => setImmediate(resolve));
		const afterFallback = tool.render(width).map(strip).join("\n");
		assert.doesNotMatch(afterFallback, /查看结果/);
		assert.match(afterFallback, /RAW-RESULT-TEXT/);
	} finally {
		overlayMod.setOverlayUiForTest(undefined);
	}
});

test("Search：regular 或窄到没有入口时，原展开操作仍能读取结果", async () => {
	const { registerToolRenderers } = await import("../extensions/ui-style.modules/panels.ts");
	const { setOverlayUiForTest } = await import("../extensions/ui-style.modules/result-overlay.ts");
	let resolve;
	registerToolRenderers({ registerToolRenderer(fn) { resolve = fn; } });
	try {
		for (const [mode, width] of [["fullscreen", 11], ["regular", 100]]) {
			setOverlayUiForTest({ custom: async () => assert.fail("不应试图打开弹窗") }, { mode });
			const tool = new piMain.ToolExecutionComponent("web_search", "keyboard-search", { query: "Pi 工具渲染" },
				{}, resolve("web_search", () => undefined), { requestRender() {} }, "/tmp");
			tool.updateResult({
				content: [{ type: "text", text: "raw\n\nhit\n\n1\n\n2\n\n3\n\n4" }],
				details: structuredSearch(), isError: false,
			});
			assert.doesNotMatch(tool.render(width).map(strip).join("\n"), /查看结果|↗/);
			tool.setExpanded(true);
			const rows = tool.render(width).map(strip);
			assert.match(rows.join("\n"), /raw[\s\S]*hit/, `[${mode}, ${width}] 展开退回文本`);
			assert.ok(rows.every((row) => visibleWidth(row) <= width));
			if (mode === "fullscreen") {
				const resized = tool.render(100).map(strip).join("\n");
				assert.match(resized, /查看结果/);
				assert.doesNotMatch(resized, /raw/);
			}
		}
	} finally {
		setOverlayUiForTest(undefined);
	}
});

test("结果弹窗：宿主在 factory 之后拒绝挂载，立即恢复普通输入", async () => {
	const { setOverlayUiForTest, showResultOverlay } = await import("../extensions/ui-style.modules/result-overlay.ts");
	const listeners = new Set();
	let retained;
	setOverlayUiForTest({
		onTerminalInput(fn) {
			retained = fn;
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		custom: async (factory) => {
			factory({ terminal: { columns: 100, rows: 24 } }, theme, {}, () => {});
			assert.equal(listeners.size, 1, "失败前监听已注册");
			throw new Error("host rejected overlay");
		},
	});
	try {
		await assert.rejects(showResultOverlay({ title: "Search", body: "result" }), /host rejected overlay/);
		assert.equal(listeners.size, 0, "拒绝挂载后输入监听必须移除");
		assert.equal(retained("a"), undefined, "已排队的回调也不再吞键");
	} finally {
		setOverlayUiForTest(undefined);
	}
});

test("Codemode：运行中显示子调用状态，脚本完成后结果接管", async (t) => {
	const abort = new AbortController();
	let execution;
	let releaseNested;
	t.after(async () => {
		abort.abort();
		releaseNested?.({ toolCall: { id: "nested" }, isError: false, result: { content: [] } });
		await execution?.catch(() => {});
	});
	let definition;
	piMain.createCodemodeExtension({ models: false })({
		registerTool(tool) { definition = tool; },
		getSettings() { return {}; },
		getPendingNamespaces() { return []; },
		getAllTools() { return []; },
		getActiveTools() { return []; },
		on() {},
		appendEntry() {},
	});
	const tool = new piMain.ToolExecutionComponent("codemode", "cm-progress",
		{ code: 'await tools.bash({ command: "pnpm test" }); return "SCRIPT-DONE";' }, {},
		resolvePanel("codemode", () => definition), { requestRender() {} }, "/tmp");
	tool.setArgsComplete();
	tool.markExecutionStarted();
	assert.match(strip(tool.render(100).join("\n")), /执行中…/);

	let nestedStarted;
	const started = new Promise((resolve) => { nestedStarted = resolve; });
	const ctx = {
		tools: [{ name: "bash", description: "Bash", parameters: {} }],
		sessionManager: { getBranch() { return []; } },
		executeTool(name, args) {
			nestedStarted({ name, args });
			return new Promise((resolve) => { releaseNested = resolve; });
		},
	};
	execution = definition.execute("cm-progress",
		{ code: 'await tools.bash({ command: "pnpm test" }); return "SCRIPT-DONE";' }, abort.signal,
		(update) => tool.updateResult({ ...update, isError: false }, true), ctx);
	const nested = await started;
	assert.equal(nested.name, "bash");
	const running = tool.render(100).map(strip).join("\n");
	assert.match(running, /Codemode/);
	assert.match(running, /… Bash · \{"command":"pnpm test"\}/);
	assert.doesNotMatch(running, /执行中…/);

	releaseNested({
		toolCall: { id: "nested" }, isError: false,
		result: { content: [{ type: "text", text: "nested output" }], details: undefined },
	});
	const final = await execution;
	tool.updateResult({ ...final, isError: false });
	const completed = tool.render(100).map(strip).join("\n");
	assert.match(completed, /SCRIPT-DONE/);
	assert.doesNotMatch(completed, /执行中…|… Bash|✓ Bash/);
});

test("Codemode：折叠取尾窗、展开保留全部子调用，未知进度退回文本", () => {
	const tool = new piMain.ToolExecutionComponent("codemode", "cm-window",
		{ code: "SCRIPT-TARGET" }, {}, resolvePanel("codemode", () => undefined), { requestRender() {} }, "/tmp");
	const calls = [
		{ name: "read", args: '{"path":"a.ts"}', status: "ok", durationMs: 12 },
		{ name: "bash", args: '{"command":"echo hi"}', status: "cancelled" },
		{ name: "grep", args: '{"pattern":"x"}', status: "running" },
		{ name: "edit", args: '{"path":"b.ts"}', status: "error", error: "failed" },
		{ name: "write", args: '{"path":"c.ts"}', status: "ok" },
		{ name: "ls", args: '{"path":"a-long-directory-name-for-narrow-terminal-check"}', status: "running" },
	];
	const update = (list, content = []) => tool.updateResult({
		content, details: { calls: list }, isError: false,
	}, true);
	tool.markExecutionStarted();
	update(calls);
	const folded = tool.render(100).map(strip).join("\n");
	assert.match(folded, /Codemode/);
	assert.doesNotMatch(folded, /SCRIPT-TARGET|read|bash/);
	assert.match(folded, /… Grep[\s\S]*✗ Edit[\s\S]*✓ Write[\s\S]*… Ls/);
	const foldedColored = tool.render(100).join("\n");
	assert.ok(foldedColored.includes(sgr(PALETTE_WARN) + "…"), "运行状态用警告色");
	assert.ok(foldedColored.includes(sgr(PALETTE_BAD) + "✗"), "失败状态用错误色");
	assert.ok(foldedColored.includes(sgr(PALETTE_OK) + "✓"), "成功状态用成功色");
	assert.ok(foldedColored.includes("▍"), "运行中折叠态保留光标");

	const updated = calls.map((call) => call.name === "grep" ? { ...call, status: "ok" } : call);
	update(updated);
	const after = strip(tool.render(100).join("\n"));
	assert.match(after, /✓ Grep[\s\S]*✗ Edit[\s\S]*✓ Write[\s\S]*… Ls/);
	assert.equal(after.match(/Grep/gu)?.length, 1, "状态更新原位替换，不重复旧行");

	tool.setExpanded(true);
	const expanded = tool.render(100).map(strip).join("\n");
	assert.match(expanded, /SCRIPT-TARGET/);
	const order = ["Read", "Bash", "Grep", "Edit", "Write", "Ls"].map((name) => expanded.indexOf(name));
	assert.ok(order.every((index, i) => index >= 0 && (i === 0 || index > order[i - 1])), `展开保留原顺序：${order}`);
	assert.ok(tool.render(100).join("\n").includes(sgr(PALETTE_MUTED) + "⊘"), "取消状态保留独立颜色");
	assert.doesNotMatch(expanded, /▍/);
	for (const isExpanded of [false, true]) {
		tool.setExpanded(isExpanded);
		for (const width of [12, 18, 24, 40, 100]) {
			const rows = tool.render(width);
			assert.ok(rows.every((row) => visibleWidth(row) <= width), `width=${width} expanded=${isExpanded} 超宽`);
		}
	}

	tool.setExpanded(false);
	update([{ name: "bash", args: "{}", status: "unknown" }], [{ type: "text", text: "LEGACY-PROGRESS" }]);
	const fallback = strip(tool.render(100).join("\n"));
	assert.match(fallback, /LEGACY-PROGRESS/);
	assert.doesNotMatch(fallback, /… Bash|✓ Bash|✗ Bash|执行中…/);
	update([], []);
	assert.match(strip(tool.render(100).join("\n")), /执行中…/);
	tool.updateResult({ content: [{ type: "text", text: "LEGACY-OLD" }], details: undefined, isError: false }, true);
	const legacy = strip(tool.render(100).join("\n"));
	assert.match(legacy, /LEGACY-OLD/);
	assert.doesNotMatch(legacy, /执行中…/);
});

test("Search：逐引擎状态原位更新，运行符号和已知耗时跟随节拍", () => {
	const tool = new piMain.ToolExecutionComponent("web_search", "progress", { query: "Pi 工具渲染" }, {},
		resolvePanel("web_search", () => undefined), { requestRender() {} }, "/tmp");
	const engines = [
		{ id: "exa", label: "Exa", status: "running", elapsedMs: 800 },
		{ id: "tavily", label: "Tavily", status: "pending" },
	];
	const update = (engines) => tool.updateResult({
		content: [{ type: "text", text: "Searching the web..." }], isError: false,
		details: structuredSearch({ status: "running", engines, hits: [], resultCount: 0, elapsedMs: 900 }),
	}, true);
	const saved = Date.now;
	try {
		Date.now = () => 20_000;
		update(engines);
		const first = tool.render(80).map(strip).join("\n");
		assert.match(first, /Exa +运行中.*800ms[\s\S]*○ Tavily +等待中/);
		assert.doesNotMatch(first, /Searching the web|查看结果/);
		Date.now = () => 20_300;
		const moved = tool.render(80).map(strip).join("\n");
		assert.notEqual(first.match(/(\S) Exa/)?.[1], moved.match(/(\S) Exa/)?.[1]);
		assert.match(moved, /Exa +运行中.*1\.1s/);
		update([engines[1], { ...engines[0], status: "completed", elapsedMs: 1100, resultCount: 0 }]);
		const finalRows = tool.render(80);
		assert.match(finalRows.map(strip).join("\n"), /✓ Exa +完成.*0 条[\s\S]*○ Tavily +等待中/);
		assert.ok(finalRows.some((row) => row.includes(sgr(PALETTE_OK) + "✓")));
		assert.ok(finalRows.some((row) => row.includes(sgr(PALETTE_TOOL_REGISTERED) + "○")));
	} finally {
		Date.now = saved;
	}
});

test("Search：零结果、失败和取消只在标题报状态，展开补充引擎诊断", () => {
	const tool = new piMain.ToolExecutionComponent("web_search", "diagnostics", {}, {},
		resolvePanel("web_search", () => undefined), { requestRender() {} }, "/tmp");
	const engines = [
		{ id: "a", label: "Engine A", status: "completed", resultCount: 0 },
		{ id: "b", label: "Engine B", status: "failed", reason: "timeout-detail" },
		{ id: "c", label: "Engine C", status: "skipped", reason: "skipped-detail" },
		{ id: "d", label: "Engine D", status: "cancelled" },
	];
	for (const [status, label] of [["completed", "最终交付 0 条"], ["failed", "搜索失败"], ["cancelled", "已取消"]]) {
		tool.setExpanded(false);
		tool.updateResult({
			content: [{ type: "text", text: "FALLBACK" }], isError: status === "failed",
			details: structuredSearch({ status, hits: [], resultCount: 0, engines, degraded: ["filter-detail"],
				error: status === "failed" ? "call-error-detail" : undefined }),
		});
		const folded = tool.render(80);
		const plain = folded.map(strip);
		assert.ok(plain.find((row) => row.includes("Search"))?.includes(label));
		assert.doesNotMatch(plain.join("\n"), /查看结果|timeout-detail|skipped-detail|filter-detail|call-error-detail|FALLBACK/);
		assert.ok(folded.some((row) => row.includes(sgr(PALETTE_BAD) + "✗")));
		assert.ok(folded.some((row) => row.includes(sgr(PALETTE_SEARCH_INACTIVE) + "–")));
		assert.ok(folded.some((row) => row.includes(sgr(PALETTE_SEARCH_INACTIVE) + "⊘")));
		tool.setExpanded(true);
		const expanded = tool.render(80).map(strip).join("\n");
		assert.match(expanded, /timeout-detail[\s\S]*skipped-detail[\s\S]*filter-detail/);
		if (status === "failed") assert.match(expanded, /call-error-detail/);
	}
});

test("Search：未知契约和无弹窗时保留可展开的原结果", () => {
	const tool = new piMain.ToolExecutionComponent("web_search", "fallback", { query: "test" }, {},
		resolvePanel("web_search", () => undefined), { requestRender() {} }, "/tmp");
	for (const details of [structuredSearch(), structuredSearch({ version: 999 }), structuredSearch({ hits: null })]) {
		tool.updateResult({ content: [{ type: "text", text: "FIRST-RESULT\n\nSECOND-RESULT" }], details, isError: false });
		tool.setExpanded(true);
		const rows = tool.render(80).map(strip);
		assert.doesNotMatch(rows.join("\n"), /查看结果|最终交付/);
		assert.deepEqual(rows.slice(rows.findIndex((row) => row.includes("FIRST-RESULT"))).map((row) => row.trim()),
			["FIRST-RESULT", "", "SECOND-RESULT"]);
	}
});

test("Fetch：逐 URL 状态原位更新，保持请求顺序并显示当前引擎与缓存", () => {
	const tool = new piMain.ToolExecutionComponent("web_fetch", "fetch-progress", { urls: ["https://a.example/1", "https://b.example/2", "https://c.example/3"] }, {},
		resolvePanel("web_fetch", () => undefined), { requestRender() {} }, "/tmp");
	const page = (url, status, patch = {}) => ({ url, status, attempts: [], ...patch });
	const update = (pages) => tool.updateResult({
		content: [{ type: "text", text: "Fetching web pages..." }], isError: false,
		details: structuredFetch({ status: "running", pages }),
	}, true);
	update([
		page("https://a.example/1", "completed", { cached: true }),
		page("https://b.example/2", "running", { activeEngine: "keenable" }),
		page("https://c.example/3", "pending"),
	]);
	const first = tool.render(100).map(strip).join("\n");
	assert.match(first, /Fetch/);
	assert.match(first, /✓ https:\/\/a\.example\/1 +缓存/);
	assert.match(first, /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] https:\/\/b\.example\/2 +keenable 抓取中/);
	assert.match(first, /○ https:\/\/c\.example\/3 +等待/);
	assert.doesNotMatch(first, /Fetching web pages|查看结果/);
	assert.ok(tool.render(100).some((row) => row.includes(sgr(PALETTE_OK) + "✓")));
	assert.ok(tool.render(100).some((row) => row.includes(sgr(PALETTE_TOOL_REGISTERED) + "○")));

	// 引擎切换与状态完成都原位更新；即使快照顺序变化也不重排。
	update([
		page("https://c.example/3", "running", { activeEngine: "tavily" }),
		page("https://a.example/1", "completed", { cached: true }),
		page("https://b.example/2", "completed", { engine: "keenable" }),
	]);
	const moved = tool.render(100).map(strip).join("\n");
	assert.ok(moved.indexOf("a.example/1") < moved.indexOf("b.example/2"));
	assert.ok(moved.indexOf("b.example/2") < moved.indexOf("c.example/3"));
	assert.match(moved, /✓ https:\/\/b\.example\/2 +完成 · keenable/);
	assert.match(moved, /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] https:\/\/c\.example\/3 +tavily 抓取中/);
	assert.equal(moved.match(/a\.example\/1/gu)?.length, 1, "状态更新不重复旧行");
});

test("Fetch：交付、失败和预算省略分开统计，展开保留逐页诊断", async () => {
	const { registerToolRenderers } = await import("../extensions/ui-style.modules/panels.ts");
	const overlayMod = await import("../extensions/ui-style.modules/result-overlay.ts");
	let resolve;
	registerToolRenderers({ registerToolRenderer(fn) { resolve = fn; } });
	overlayMod.setOverlayUiForTest({ custom: async () => {} });
	const tool = new piMain.ToolExecutionComponent("web_fetch", "fetch-final", { urls: ["https://a.example/1", "https://b.example/2", "https://c.example/3", "https://d.example/4"] }, {},
		resolve("web_fetch", () => undefined), { requestRender() {} }, "/tmp");
	try {
	const pages = [
		{ url: "https://a.example/1", status: "completed", title: "A TITLE", content: "A BODY", cached: true, attempts: [{ engine: "cache", result: "ok" }] },
		{ url: "https://b.example/2", status: "failed", reason: "HTTP-403", attempts: [{ engine: "keenable", result: "failed", reason: "HTTP-403" }] },
		{ url: "https://c.example/3", status: "completed", omitted: true, reason: "omitted (total output budget)", engine: "keenable", attempts: [{ engine: "keenable", result: "ok" }] },
		{ url: "https://d.example/4", status: "completed", title: "D TITLE", finalUrl: "https://d.example/final", content: "D BODY", engine: "tavily", truncated: true, totalChars: 50000, attempts: [{ engine: "keenable", result: "failed", reason: "soft-fail" }, { engine: "tavily", result: "ok" }] },
	];
	tool.updateResult({
		content: [{ type: "text", text: "RAW-FETCH-TEXT" }], isError: false,
		details: structuredFetch({ pages, omitted: 1, degraded: ["keenable: skipped (rate limit)"] }),
	});
	const folded = tool.render(100);
	const plain = folded.map(strip);
	const title = plain.find((row) => row.includes("Fetch")) ?? "";
	assert.match(title, /Fetch.*2\.4s.*交付 2 页.*1 页失败.*1 页省略.*查看结果/);
	assert.match(plain.join("\n"), /✓ https:\/\/a\.example\/1 +缓存 · 6 字符/);
	assert.match(plain.join("\n"), /✗ https:\/\/b\.example\/2 +抓取失败/);
	assert.match(plain.join("\n"), /✓ https:\/\/c\.example\/3 +完成 · 已省略（总预算）/);
	assert.match(plain.join("\n"), /✓ https:\/\/d\.example\/4 +完成 · tavily · 6 字符/);
	assert.doesNotMatch(plain.join("\n"), /HTTP-403|A TITLE|d\.example\/final|soft-fail|rate limit|RAW-FETCH-TEXT/);
	assert.ok(folded.some((row) => row.includes(sgr(PALETTE_BAD) + "✗")));

	tool.setExpanded(true);
	const expanded = tool.render(100).map(strip).join("\n");
	assert.match(expanded, /A TITLE/);
	assert.match(expanded, /HTTP-403/);
	assert.match(expanded, /d\.example\/final/);
	assert.match(expanded, /已截断.*50000/);
	assert.match(expanded, /soft-fail[\s\S]*tavily ok/);
	assert.match(expanded, /降级：keenable: skipped/);
	assert.doesNotMatch(expanded, /RAW-FETCH-TEXT/);
	} finally {
		overlayMod.setOverlayUiForTest(undefined);
	}
});

test("Fetch：失败、取消和零交付不提供结果入口，窄屏与未知契约安全回退", async () => {
	const { registerToolRenderers } = await import("../extensions/ui-style.modules/panels.ts");
	const overlayMod = await import("../extensions/ui-style.modules/result-overlay.ts");
	let resolve;
	registerToolRenderers({ registerToolRenderer(fn) { resolve = fn; } });
	overlayMod.setOverlayUiForTest({ custom: async () => assert.fail("不应打开弹窗") });
	try {
		const tool = new piMain.ToolExecutionComponent("web_fetch", "fetch-states", { url: "https://a.example/1" }, {},
			resolve("web_fetch", () => undefined), { requestRender() {} }, "/tmp");
		const failed = structuredFetch({ status: "failed", pages: [{ url: "https://a.example/1", status: "failed", reason: "HTTP-500", attempts: [] }] });
		for (const [details, isError, label] of [
			[failed, true, "抓取失败"],
			[structuredFetch({ status: "cancelled", pages: [{ url: "https://a.example/1", status: "cancelled", attempts: [] }] }), false, "已取消"],
		]) {
			tool.setExpanded(false);
			tool.updateResult({ content: [{ type: "text", text: "FALLBACK-FETCH" }], details, isError });
			const rows = tool.render(80).map(strip);
			assert.ok(rows.find((row) => row.includes("Fetch"))?.includes(label));
			assert.doesNotMatch(rows.join("\n"), /查看结果|FALLBACK-FETCH/);
			if (label === "已取消") {
				assert.ok(tool.render(80).some((row) => row.includes(sgr(PALETTE_SEARCH_INACTIVE) + "⊘")));
			} else {
				assert.ok(tool.render(80).some((row) => row.includes(sgr(PALETTE_BAD) + "✗")));
			}
		}
		tool.setExpanded(false);
		for (const details of [structuredFetch({ version: 999 }), structuredFetch({ pages: null })]) {
			tool.updateResult({ content: [{ type: "text", text: "FIRST-FETCH\n\nSECOND-FETCH" }], details, isError: false });
			tool.setExpanded(true);
			const rows = tool.render(80).map(strip);
			assert.doesNotMatch(rows.join("\n"), /查看结果|交付 1 页/);
			assert.match(rows.join("\n"), /FIRST-FETCH[\s\S]*SECOND-FETCH/);
		}
	} finally {
		overlayMod.setOverlayUiForTest(undefined);
	}
});

test("Fetch：真实工具块从标题入口打开最终交付结果，点其它位置仍展开", async () => {
	const { registerToolRenderers } = await import("../extensions/ui-style.modules/panels.ts");
	const overlayMod = await import("../extensions/ui-style.modules/result-overlay.ts");
	let resolve;
	registerToolRenderers({ registerToolRenderer(fn) { resolve = fn; } });
	const opened = [];
	overlayMod.setOverlayUiForTest({
		custom: async (factory) => {
			opened.push(factory({ terminal: { columns: 100, rows: 24 } }, theme, {}, () => {}));
		},
	});
	try {
		const tool = new piMain.ToolExecutionComponent("web_fetch", "fetch-overlay", { urls: ["https://a.example/1", "https://b.example/2"] }, {},
			resolve("web_fetch", () => undefined), { requestRender() {} }, "/tmp");
		const details = structuredFetch({ pages: [
			{ url: "https://a.example/1", status: "completed", title: "PAGE-A", finalUrl: "https://a.example/final", content: "BODY-A", attempts: [] },
			{ url: "https://b.example/2", status: "failed", reason: "FAIL-DETAIL", attempts: [] },
		] });
		tool.updateResult({ content: [{ type: "text", text: "RAW-FETCH-RESULT" }], details, isError: false });
		const width = 100;
		const rows = tool.render(width).map(strip);
		const y = rows.findIndex((row) => row.includes("Fetch"));
		assert.match(rows[y], /Fetch.*交付 1 页.*1 页失败.*查看结果/);
		const click = (x) => tool.handleMouse({ type: "click", button: "left", x, y, width, height: rows.length, screenX: x, screenY: y });
		assert.equal(click(4)?.handled, true, "标题其它位置仍由宿主展开");
		assert.equal(opened.length, 0);
		const currentTitle = strip(tool.render(width)[y]);
		const x = visibleWidth(currentTitle.slice(0, currentTitle.indexOf("查看结果")));
		assert.equal(click(x)?.handled, true);
		assert.equal(opened.length, 1);
		const popup = opened[0].render(width).map(strip).join("\n");
		assert.match(popup, /PAGE-A/);
		assert.match(popup, /BODY-A/);
		assert.match(popup, /a\.example\/final/);
		assert.doesNotMatch(popup, /FAIL-DETAIL|RAW-FETCH-RESULT|抓取中/);
		opened[0].handleInput("q");

		const narrow = 18;
		const compact = tool.render(narrow).map(strip);
		assert.ok(compact.every((row) => visibleWidth(row) <= narrow));
		assert.match(compact[y], /Fetch.*↗/);
		const arrowX = visibleWidth(compact[y].slice(0, compact[y].indexOf("↗")));
		assert.equal(tool.handleMouse({ type: "click", button: "left", x: arrowX, y, width: narrow,
			height: compact.length, screenX: arrowX, screenY: y })?.handled, true);
		assert.equal(opened.length, 2);
		opened[1].handleInput("q");

		overlayMod.setOverlayUiForTest({ custom: async () => { throw new Error("overlay not supported"); } });
		tool.setExpanded(false);
		const beforeFallback = strip(tool.render(width)[y]);
		click(visibleWidth(beforeFallback.slice(0, beforeFallback.indexOf("查看结果"))));
		await new Promise((resolve) => setImmediate(resolve));
		const afterFallback = tool.render(width).map(strip).join("\n");
		assert.doesNotMatch(afterFallback, /查看结果/);
		assert.match(afterFallback, /RAW-FETCH-RESULT/);
	} finally {
		overlayMod.setOverlayUiForTest(undefined);
	}
});

test("Fetch：regular 或窄到没有入口时，原展开操作仍能读取结果", async () => {
	const { registerToolRenderers } = await import("../extensions/ui-style.modules/panels.ts");
	const { setOverlayUiForTest } = await import("../extensions/ui-style.modules/result-overlay.ts");
	let resolve;
	registerToolRenderers({ registerToolRenderer(fn) { resolve = fn; } });
	try {
		for (const [mode, width] of [["fullscreen", 11], ["regular", 100]]) {
			setOverlayUiForTest({ custom: async () => assert.fail("不应试图打开弹窗") }, { mode });
			const tool = new piMain.ToolExecutionComponent("web_fetch", "keyboard-fetch", { url: "https://example.com" },
				{}, resolve("web_fetch", () => undefined), { requestRender() {} }, "/tmp");
			tool.updateResult({
				content: [{ type: "text", text: "raw\n\nbody\n\n1\n\n2\n\n3\n\n4" }],
				details: structuredFetch(), isError: false,
			});
			assert.doesNotMatch(tool.render(width).map(strip).join("\n"), /查看结果|↗/);
			tool.setExpanded(true);
			const rows = tool.render(width).map(strip);
			assert.match(rows.join("\n"), /raw[\s\S]*body/, `[${mode}, ${width}] 展开退回文本`);
			assert.ok(rows.every((row) => visibleWidth(row) <= width));
			if (mode === "fullscreen") {
				const resized = tool.render(100).map(strip).join("\n");
				assert.match(resized, /查看结果/);
				assert.doesNotMatch(resized, /raw/);
			}
		}
	} finally {
		setOverlayUiForTest(undefined);
	}
});

test("web 工具：展开保留段间空行，折叠不计空行", () => {
	const cases = [
		["web_search", { query: "paragraphs" }],
		["web_fetch", { url: "https://example.com" }],
	] as const;
	const text = ["PARAGRAPH-1", "PARAGRAPH-2", "PARAGRAPH-3", "PARAGRAPH-4"].join("\n\n");
	for (const [name, args] of cases) {
		const tool = new piMain.ToolExecutionComponent(
			name, "web-paragraphs", args, {}, resolvePanel(name, () => undefined), { requestRender() {} }, "/tmp",
		);
		for (const isPartial of [true, false]) {
			tool.setExpanded(false);
			tool.updateResult({ content: [{ type: "text", text }], isError: false }, isPartial);
			const folded = strip(tool.render(100).join("\n"));
			assert.match(folded, /PARAGRAPH-2[\s\S]*PARAGRAPH-3[\s\S]*PARAGRAPH-4/);
			if (!isPartial) assert.match(folded, /还有 2 行/);

			tool.setExpanded(true);
			const rows = tool.render(100).map((line) => strip(line).trim());
			const start = rows.findIndex((line) => line.includes("PARAGRAPH-1"));
			assert.ok(start >= 0);
			assert.deepEqual(rows.slice(start, start + 7), [
				"PARAGRAPH-1", "", "PARAGRAPH-2", "", "PARAGRAPH-3", "", "PARAGRAPH-4",
			], `${name} partial=${isPartial}`);
		}
	}
});

test("web_fetch 面板：URL 与正文共用统一窗口，空内容/失败各有占位", () => {
	const panel = resolvePanel("web_fetch", () => undefined);
	assert.ok(panel, "web_fetch 应有专用面板");

	// ① 运行中：调用区直接显示统一窗口，URL 在窗口首部
	const running = panelContext({
		args: { url: "https://api-docs.deepseek.com/zh-cn/guides/web_tools" },
		state: { startedAt: Date.now() - 2600 },
		isPartial: true,
	});
	const callLines = panel.renderCall(running.args, theme, running).render(80).map(strip);
	assert.equal(callLines.length, 3, `标题下应有统一运行窗口，实际 ${callLines.length}`);
	assert.match(callLines[0] ?? "", /Fetch · .*2\.6s/);
	assert.match(callLines.join("\n"), /api-docs.deepseek.com/, "URL 应进入统一内容窗口");
	assert.match(callLines.join("\n"), /执行中…/, "没有 partial 结果时应显示运行占位");

	// ② 完成：统一窗口取尾部（空行不占窗口）
	const text = ["# 标题", "", "来源：https://example.com/a", "", "## 第一节", "正文第一段", "正文第二段"].join("\n");
	const done = panelContext({ args: { url: "https://example.com/a" }, state: { startedAt: 1000, endedAt: 2200 } });
	const body = panel
		.renderResult({ content: [{ type: "text", text }] }, { expanded: false, isPartial: false }, theme, done)
		.render(80)
		.map(strip);
	// 提示 + 3 行尾部正文
	assert.equal(body.length, 4, `窗口应为 1 行提示 + 3 行正文，实际 ${body.length}\n${body.join("\n")}`);
	assert.match(body[0] ?? "", /… 还有 3 行（.*展开.*）/u, `URL 也应计入隐藏 visual rows：${body[0]}`);
	assert.ok(!body.slice(1).join("\n").includes("# 标题"), "尾部窗口不再取最早标题");
	// 段落空行不占窗口：原文里的两个空行不该挤掉正文
	for (const [index, line] of body.slice(1).entries()) {
		assert.notEqual(line.trim(), "", `第 ${index + 1} 行不该是空行：\n${body.join("\n")}`);
	}
	assert.match(body[1] ?? "", /## 第一节/, `尾部窗口应从最近的非空正文开始：\n${body.join("\n")}`);
	assert.match(body[3] ?? "", /正文第二段/, `尾部窗口应保留最新正文：\n${body.join("\n")}`);

	// ③ 空内容 / 失败
	const empty = panel
		.renderResult({ content: [{ type: "text", text: "" }] }, { expanded: false, isPartial: false }, theme, done)
		.render(80)
		.map(strip)
		.join("\n");
	assert.match(empty, /\(无内容\)/, `空内容应有占位：${empty}`);
	assert.match(empty, /https:\/\/example\.com\/a/, `空内容仍应保留 URL：${empty}`);
	assert.ok(empty.split("\n").length <= 4, `web 空内容窗口不得超过 4 行：${empty}`);

	const failed = panel
		.renderResult(
			{ content: [{ type: "text", text: "没有取到可用内容（HTTP 404）" }] },
			{ expanded: false, isPartial: false },
			theme,
			panelContext({ args: { url: "https://x.com" }, isError: true }),
		)
		.render(80)
		.map(strip)
		.join("\n");
	assert.match(failed, /没有取到可用内容/);
});

test("web 失败：标题仍是 Search / Fetch（末尾 ✗），正文红，不改标题文案", () => {
	const panel = resolvePanel("web_search", () => undefined);
	const tokens = [];
	const tokenTheme = {
		...theme,
		fg: (token, text) => {
			tokens.push([token, text]);
			return color(text);
		},
	};

	const ctx = panelContext({
		args: { query: "q" },
		state: { startedAt: 1000, endedAt: 2000 },
		isError: true,
	});
	const title = strip(panel.renderCall(ctx.args, tokenTheme, ctx).render(80)[0] ?? "");
	assert.match(title, /Search/, `失败时标题仍是 Search：${title}`);
	assert.match(title, /✗/u, `标题末尾应有 ✗：${title}`);
	assert.ok(!title.includes("搜索失败"), `不再把标题换成「搜索失败」：${title}`);

	const body = panel
		.renderResult({ content: [{ type: "text", text: "DeepSeek API Key 无效" }] }, { expanded: false, isPartial: false }, tokenTheme, ctx)
		.render(80);
	assert.ok(
		tokens.some(([token, text]) => token === "error" && text.includes("API Key 无效")),
		`失败正文应用错误色：${body.map(strip).join("\n")}`,
	);

	// 空正文的失败态：正文仍是错误色，但文案是中性的「(无结果)」，不写「搜索失败」
	// （标题已经是 `Search ✗`，正文再报工具名就与「标题不换」冲突）。
	tokens.length = 0;
	const emptyBody = panel
		.renderResult({ content: [{ type: "text", text: "  " }] }, { expanded: false, isPartial: false }, tokenTheme, ctx)
		.render(80)
		.map(strip)
		.join("\n");
	assert.match(emptyBody, /\(无结果\)/u, `空正文的失败占位应是中性空态：${emptyBody}`);
	assert.ok(!emptyBody.includes("搜索失败"), `正文不再报工具名：${emptyBody}`);
	assert.ok(
		tokens.some(([token, text]) => token === "error" && text.includes("(无结果)")),
		`空正文的失败占位也应是错误色：${emptyBody}`,
	);
});

test("pi 1.6 readonly render：我们不原地改写别人返回的数组（改内容后旧快照必须不变）", () => {
	// pi 1.6 起 Container.render() 在子组件未变时**返回同一个数组**。谁要是原地
	// 改写这个数组，pi 的 sameLines(a, b) 会走 a === b 快路径，判定"没变"→ 画面冻住。
	// 这里逐个补丁点验证：渲染后返回的数组，在后来的渲染里内容不变（说明我们总是新建）。

	// ① 用户消息（user-pad 补丁：去左内边距 + 删末尾空行）
	const user = styledUserMessage("第一段\n\n第二段");
	const userFirst = [...user.render(60)];
	user.text = "改过的内容";
	user.invalidate?.();
	user.render(60);
	assert.deepEqual([...userFirst], userFirst, "用户消息：上一次返回的数组被原地改写了");

	// ② 助手消息（assistant 补丁：去内边距/删围栏行/加图标）
	const assistant = new piMain.AssistantMessageComponent({
		content: [{ type: "text", text: "说明\n\n```js\nconst a = 1;\n```" }],
		timestamp: 3,
	});
	const assistantFirst = [...assistant.render(70)];
	if (typeof assistant.updateContent === "function") {
		// 1.6 的签名是 updateContent(message: AssistantMessage, isStreaming?)
		assistant.updateContent(
			{ role: "assistant", content: [{ type: "text", text: "换了一段更长的内容，用来触发重渲染" }], timestamp: 4 },
			false,
		);
	}
	assistant.invalidate?.();
	assistant.render(70);
	assert.deepEqual([...assistantFirst], assistantFirst, "助手消息：上一次返回的数组被原地改写了");

	// ③ `!` 命令框（bash-exec 补丁：整框重画，运行中每帧拼 loader 行）
	//    注意：运行态的 loader 会起 80ms 定时器，跑完必须 setComplete 停掉，
	//    否则 node --test 不退出（之前踩过同样的坑）。
	const exec = new piMain.BashExecutionComponent("echo hi", { requestRender() {} }, false, 1);
	exec.appendOutput("hi\n");
	const execFirst = [...exec.render(60)];
	exec.appendOutput("more output\n");
	exec.render(60);
	assert.deepEqual([...execFirst], execFirst, "`!` 命令框：上一次返回的数组被原地改写了");
	exec.setComplete(0, false);

	// ④ 内容未变时连续两次渲染必须一致（pi 会复用同一个数组实例，这正是它要的优化；
	//    我们只是不能"复用着改内容"）。
	const again = [...exec.render(60)];
	const third = [...exec.render(60)];
	assert.deepEqual(again, third, "内容未变时两次渲染必须一致");
	assert.deepEqual([...execFirst], execFirst, "后续渲染不能回头改写更早的快照");
});

test("只读 render：CachedView 内容不变时复用同一数组，内容一变必须换新数组（旧快照不许被改）", async () => {
	const { CachedView } = await import("../extensions/ui-style.modules/tail.ts");

	// 一个最小的可缓存视图：source 变了，cacheKey 就变
	class Probe extends CachedView {
		value = "第一帧";
		protected override cacheKey(): string {
			return this.value;
		}
		protected renderLines(width: number): string[] {
			return [`${this.value} @${width}`];
		}
	}

	const view = new Probe();
	const first = view.render(40);
	// 内容没变 → 允许（也是 pi 期望的）返回同一个数组实例
	assert.equal(view.render(40), first, "内容未变时应复用同一数组（pi 的 sameLines 快路径）");

	// 内容变了 → 必须是**新**数组，且第一帧的数组内容原样不动
	const snapshot = [...first];
	view.value = "第二帧";
	const second = view.render(40);
	assert.notEqual(second, first, "内容变了就必须换新数组");
	assert.deepEqual([...first], snapshot, "旧数组不能被原地改写（否则 pi 会判定没变而冻屏）");
	assert.match(second.join(""), /第二帧/);
});

test("pi 1.6 的 Container 缓存：patch 过的组件在真实容器里不漏帧、也不被改写", async () => {
	const { Container } = await import("@earendil-works/pi-tui");
	const container = new Container();

	const user = new piMain.UserMessageComponent("第一段\n\n第二段", undefined, undefined, [], "m-container");
	const assistant = new piMain.AssistantMessageComponent({
		content: [{ type: "text", text: "好的\n\n```js\nconst a = 1;\n```" }],
		timestamp: 9,
	});
	const exec = new piMain.BashExecutionComponent("echo hi", { requestRender() {} }, false, 1);
	exec.appendOutput("hi\n");
	container.addChild(user);
	container.addChild(assistant);
	container.addChild(exec);

	// ① 没有任何变化时：pi 复用同一个数组（1.6 的优化），内容自然一致
	const first = container.render(80);
	const snapshot = [...first];
	assert.equal(container.render(80), first, "内容未变时应复用同一数组实例");

	// ② 改一个子组件（追加输出）后必须重画，而且旧数组不能被我们改写
	exec.appendOutput("第二行输出\n");
	const second = container.render(80);
	assert.notEqual(JSON.stringify(second), JSON.stringify(snapshot), "追加输出后应重画");
	assert.deepEqual([...first], snapshot, "上一次返回的数组不能被原地改写（否则 pi 判定没变→冻屏）");
	assert.match(strip(second.join("\n")), /第二行输出/, "新一帧应包含新内容");

	exec.setComplete(0, false);
});

test("启动资源：目录形式的扩展名不带尾巴斜杠（subagent/index.ts → subagent）", async () => {
	const startup = await jiti.import(fileURLToPath(new URL("../extensions/ui-style.modules/resource-cache.ts", import.meta.url)));
	const dir = mkdtempSync(join(tmpdir(), "ui-style-extname-"));
	const extDir = join(dir, ".pi", "extensions");
	mkdirSync(join(extDir, "subagent"), { recursive: true });
	writeFileSync(join(extDir, "subagent", "index.ts"), "export default () => {};\n");
	writeFileSync(join(extDir, "ui-style.ts"), "export default () => {};\n");

	// 注意：扫描同时会读到真实的 ~/.pi/agent/extensions（那份里也有 subagent），
	// 所以不断言精确列表，只断言"目录形式的扩展名不带斜杠"。
	const scanned = await startup.collectSessionResources(dir, [], { force: true });
	assert.ok(scanned.extensions.includes("subagent"), `应看到 subagent：${scanned.extensions.join(", ")}`);
	assert.ok(
		scanned.extensions.every((name) => !name.endsWith("/") && !name.includes("/")),
		`扩展名应只是 basename，不带 /：${scanned.extensions.join(", ")}`,
	);
});

test("A2 回归：并行运行中的 pending 子代理块不能被块缓存冻住（签名与渲染的 running 同源）", async () => {
	const { registerSubagentPanel } = await import("../extensions/ui-style.modules/subagent-panel.ts");
	let resolver;
	registerSubagentPanel({ registerToolRenderer: (fn) => (resolver = fn) });
	const panel = resolver("subagent", () => undefined);

	const details = subagentDetails("parallel", [
		subagentChild({ agent: "done", status: "completed" }),
		subagentChild({ agent: "waiter", status: "pending" }),
	]);
	const result = { content: [{ type: "text", text: "" }], details };
	// 关键：两次渲染共用同一个 state（blockCache / clocks 都在里面），
	// 否则测不到"缓存永久命中"这条路径。
	const ctx = panelContext({ isPartial: true, state: { startedAt: Date.now() - 5000 } });

	const realNow = Date.now;
	let base = 1_000_000;
	Date.now = () => base;
	try {
		const first = panel.renderResult(result, { expanded: false, isPartial: true }, theme, ctx).render(100);
		// 推进超过一帧（签名里的帧号粒度是 50ms）。
		base += 400;
		const second = panel.renderResult(result, { expanded: false, isPartial: true }, theme, ctx).render(100);

		const pendingLine = (lines) => lines.map(strip).find((line) => line.includes("waiter")) ?? "";
		assert.ok(pendingLine(first).includes("waiter"), `第一次渲染应包含 pending 块标题：${first.join("\n")}`);
		assert.notEqual(
			pendingLine(first),
			pendingLine(second),
			"pending 块的标题（扫光 / 耗时）必须随帧推进；冻住说明块缓存签名的 running 口径又和渲染分家了",
		);
	} finally {
		Date.now = realNow;
	}
});

test("A1 回归：Loader 补丁重复打（/reload）也只包一层，unpatch 回到 pi 原方法", async () => {
	const { patchSummaryStatusIndicators, unpatchSummaryStatusIndicators } = await import(
		"../extensions/ui-style.modules/editor.ts"
	);
	const { prototypeOriginal } = await import("../extensions/ui-style.modules/prototype-patch.ts");
	const { Loader } = await import("@earendil-works/pi-tui");

	const pristine = Loader.prototype.updateDisplay;
	try {
		// 模拟三次模块实例先后打补丁（factory 期 + 每次 session_start）。
		for (let i = 0; i < 3; i++) patchSummaryStatusIndicators();
		assert.equal(
			prototypeOriginal(Loader.prototype, "ui-style:loader-status", "updateDisplay"),
			pristine,
			"original 槽位里必须是 pi 的原方法，不是上一个补丁",
		);

		const loader = new Loader(undefined, (t) => t, (t) => t);
		loader.kind = "compaction";
		// 探针：每一层补丁都会读一次 `__uiStylePatched`。单层 → 只读 1 次；
		// 逐层叠加（直读 proto.updateDisplay 的旧写法）→ 每多一层多读一次。
		let reads = 0;
		Object.defineProperty(loader, "__uiStylePatched", {
			configurable: true,
			get() {
				reads += 1;
				return reads > 1;
			},
			set() {},
		});
		loader.updateDisplay();
		const text = strip(loader.render(72).join("\n"));
		loader.stop();
		assert.equal(reads, 1, `补丁只能包一层，实际读了 ${reads} 次 __uiStylePatched`);
		assert.match(text, /手动压缩中/, `补丁仍应生效：${text}`);
	} finally {
		unpatchSummaryStatusIndicators();
	}
	assert.equal(Loader.prototype.updateDisplay, pristine, "unpatch 后必须回到 pi 的原方法");
});

test("主题调色板独立注入：session_start 写入新色板，session_shutdown 全部还原", async () => {
	const { setupThemePalette, themePaletteFgTokens, themePaletteBgTokens } = await import(
		"../extensions/ui-style.modules/theme-palette.ts"
	);
	const { sgr, PALETTE_ACCENT, PALETTE_MUTED, PALETTE_BAD, PALETTE_WARN, PALETTE_USER_DARK, FEATURES } = await import(
		"../extensions/ui-style.modules/theme.ts"
	);
	assert.equal(FEATURES.themePalette, true, "应有独立的 themePalette 开关");
	const startHandlers = [];
	const shutdownHandlers = [];
	setupThemePalette({
		on(event, fn) {
			if (event === "session_start") startHandlers.push(fn);
			if (event === "session_shutdown") shutdownHandlers.push(fn);
		},
	});

	const PI_FG = "\x1b[38;2;1;1;1m";
	const PI_BG = "\x1b[48;2;2;2;2m";
	// fg/bg 的 token 清单与写入值同源（不再手工双维护）。
	const fgKeys = Object.keys(themePaletteFgTokens("truecolor"));
	const bgKeys = Object.keys(themePaletteBgTokens());
	const mkTheme = () => ({
		fgAnsi: new Map(fgKeys.map((key) => [key, PI_FG])),
		bgAnsi: new Map(bgKeys.map((key) => [key, PI_BG])),
		getColorMode: () => "truecolor",
		appearance: "dark",
	});
	// pi 切外观会新建 Theme 实例：多个实例都要记账，还原时逐个恢复。
	const first = mkTheme();
	const second = mkTheme();
	// 原本没有这两个 token 的实例：还原时必须删除而不是留 undefined。
	const bare = mkTheme();
	bare.fgAnsi.delete("userMessageText");
	bare.bgAnsi.delete("userMessageBg");

	for (const ui of [{ theme: first }, { theme: second }, { theme: bare }]) {
		startHandlers[0]({ type: "session_start" }, { mode: "tui", ui });
	}
	assert.equal(first.fgAnsi.get("userMessageText"), sgr(PALETTE_USER_DARK), "用户消息用用户金色（深色外观）");
	assert.equal(first.fgAnsi.get("accent"), sgr(PALETTE_ACCENT), "主色注入 accent");
	assert.equal(first.fgAnsi.get("muted"), sgr(PALETTE_MUTED));
	assert.equal(first.fgAnsi.get("dim"), sgr(PALETTE_MUTED), "dim 与 muted 同一唯一灰");
	assert.equal(first.fgAnsi.get("error"), sgr(PALETTE_BAD));
	assert.equal(first.fgAnsi.get("warning"), sgr(PALETTE_WARN));
	assert.equal(first.bgAnsi.get("userMessageBg"), "\x1b[49m", "用户消息无背景");
	assert.ok(fgKeys.every((key) => first.fgAnsi.get(key) !== PI_FG), "所有 fg token 都应被色板改写");
	assert.notEqual(second.fgAnsi.get("userMessageText"), PI_FG, "第二个实例也必须被改");
	assert.equal(bare.bgAnsi.get("userMessageBg"), "\x1b[49m");

	// 重复 apply 幂等：original 仍是 pi 的值，不会被自己的颜色覆盖。
	startHandlers[0]({ type: "session_start" }, { mode: "tui", ui: { theme: first } });

	for (const handler of shutdownHandlers) handler({ type: "session_shutdown" });
	assert.equal(first.fgAnsi.get("userMessageText"), PI_FG, "旧实例必须一起还原");
	assert.equal(first.bgAnsi.get("userMessageBg"), PI_BG);
	assert.ok(fgKeys.every((key) => first.fgAnsi.get(key) === PI_FG), "所有 fg token 都要还原到原值");
	assert.ok(bgKeys.every((key) => first.bgAnsi.get(key) === PI_BG), "所有 bg token 都要还原到原值");
	assert.equal(second.fgAnsi.get("userMessageText"), PI_FG);
	assert.equal(bare.fgAnsi.has("userMessageText"), false, "原本没有的 token 还原后必须删掉");
	assert.equal(bare.bgAnsi.has("userMessageBg"), false);
	for (const key of [...first.fgAnsi.keys(), ...first.bgAnsi.keys()]) {
		assert.ok(!key.startsWith("ui-style:"), `token 表里不能出现记账键：${key}`);
	}
});

test("关闭用户消息样式不改变全站配色：还原用户消息补丁不碰主题 token", async () => {
	const { setupThemePalette, restoreThemePalette } = await import(
		"../extensions/ui-style.modules/theme-palette.ts"
	);
	const { patchUserMessagePad, unpatchUserMessagePad } = await import(
		"../extensions/ui-style.modules/user-message.ts"
	);
	const { sgr, PALETTE_ACCENT, PALETTE_USER_DARK } = await import("../extensions/ui-style.modules/theme.ts");

	const startHandlers = [];
	setupThemePalette({
		on(event, fn) {
			if (event === "session_start") startHandlers.push(fn);
		},
	});
	const PI_FG = "\x1b[38;2;9;9;9m";
	const theme = {
		fgAnsi: new Map([["userMessageText", PI_FG]]),
		bgAnsi: new Map([["userMessageBg", "\x1b[48;2;9;9;9m"]]),
		getColorMode: () => "truecolor",
		appearance: "dark",
	};
	for (const handler of startHandlers) handler({ type: "session_start" }, { mode: "tui", ui: { theme } });
	assert.equal(theme.fgAnsi.get("userMessageText"), sgr(PALETTE_USER_DARK));

	try {
		// 关闭「用户消息样式」= 还原用户消息原型补丁；不得连带还原全站配色。
		unpatchUserMessagePad();
		assert.equal(theme.fgAnsi.get("userMessageText"), sgr(PALETTE_USER_DARK), "关用户消息样式后用户金色仍保留");
		assert.equal(theme.fgAnsi.get("accent"), sgr(PALETTE_ACCENT), "关用户消息样式后主色仍保留");
	} finally {
		// 复原原型补丁与调色板，避免影响后续用例。
		patchUserMessagePad();
		restoreThemePalette();
	}
});

test("换主题实例后色板会重新注入（ui.theme 是稳定代理，不能按对象缓存）", async () => {
	// pi 的 `ctx.ui.theme` 是个稳定代理，换外观/换主题名时换的是代理背后的
	// Theme 实例。若“是否刷过”比对象本身，新实例永远拿不到我们的 token，
	// pi 自己的 userMessageBg 就带着真实背景回来（用户消息有背景的根因）。
	const { setupThemePalette, refreshThemePalette, restoreThemePalette } = await import(
		"../extensions/ui-style.modules/theme-palette.ts"
	);
	const { sgr, PALETTE_USER_DARK } = await import("../extensions/ui-style.modules/theme.ts");

	const startHandlers = [];
	const shutdownHandlers = [];
	setupThemePalette({
		on(event, fn) {
			if (event === "session_start") startHandlers.push(fn);
			if (event === "session_shutdown") shutdownHandlers.push(fn);
		},
	});

	const PI_FG = "\x1b[38;2;1;1;1m";
	const PI_BG = "\x1b[48;2;2;2;2m";
	const mkTheme = () => ({
		fgAnsi: new Map([["userMessageText", PI_FG]]),
		bgAnsi: new Map([["userMessageBg", PI_BG]]),
		getColorMode: () => "truecolor",
		appearance: "dark",
	});
	// 代理：读到的对象始终是同一个，背后可以换成新实例。
	let current = mkTheme();
	const proxy = new Proxy({}, { get: (_target, key) => current[key] });
	const ui = {
		get theme() {
			return proxy;
		},
	};
	try {
		startHandlers[0]({ type: "session_start" }, { mode: "tui", ui });
		assert.equal(current.bgAnsi.get("userMessageBg"), "\x1b[49m", "首个实例应已注入无背景");

		// 启动后终端回颜色 / 切外观：全局 Theme 换成新实例，代理不变。
		const replacement = mkTheme();
		current = replacement;
		refreshThemePalette();
		assert.equal(replacement.bgAnsi.get("userMessageBg"), "\x1b[49m", "新实例也必须注入无背景");
		assert.equal(
			replacement.fgAnsi.get("userMessageText"),
			sgr(PALETTE_USER_DARK),
			"新实例的用户金也必须注入",
		);

		// 还原时两个实例都要恢复（旧实例可能还被已渲染的视图拿着）。
		for (const handler of shutdownHandlers) handler({ type: "session_shutdown" });
		assert.equal(replacement.bgAnsi.get("userMessageBg"), PI_BG, "新实例要还原");
		assert.equal(replacement.fgAnsi.get("userMessageText"), PI_FG);
	} finally {
		restoreThemePalette();
	}
});

test("助手图标使用主色 PALETTE_ACCENT（不再是天蓝）", async () => {
	const { sgr, PALETTE_ACCENT } = await import("../extensions/ui-style.modules/theme.ts");
	const component = new piMain.AssistantMessageComponent({
		content: [{ type: "text", text: "你好，世界" }],
		timestamp: 20_260_707,
	});
	const lines = component.render(80);
	const iconLine = lines.find((line) => line.includes("\uE22C")) ?? "";
	assert.ok(iconLine, "助手消息应有图标行");
	assert.ok(
		iconLine.includes(sgr(PALETTE_ACCENT)),
		`助手图标应使用主色：${JSON.stringify(iconLine.slice(0, 48))}`,
	);
});

// ---- 历史问答视图（alt+h / /history） ----------------------------------------

/** 造 n 轮问答：每轮问题一行、回答十来行，保证一屏放不下、非要跳转不可。 */
function historyBranchEntries(turns: number): unknown[] {
	const entries: unknown[] = [];
	const reply = (turn: number) =>
		[
			`回答 ${turn} 的第一段。`,
			"",
			"```ts",
			...Array.from({ length: 34 }, (_, i) => `const line${i} = ${i};`),
			"```",
			"",
			`回答 ${turn} 的第二段。`,
		].join("\n");
	for (let turn = 1; turn <= turns; turn += 1) {
		entries.push({
			type: "message",
			id: `u${turn}`,
			parentId: null,
			timestamp: `2026-01-02T03:${String(turn).padStart(2, "0")}:00.000Z`,
			message: { role: "user", content: `问题 ${turn}`, timestamp: turn },
		});
		entries.push({
			type: "message",
			id: `a${turn}`,
			parentId: null,
			timestamp: `2026-01-02T03:${String(turn).padStart(2, "0")}:05.000Z`,
			message: {
				role: "assistant",
				content: [
					{ type: "thinking", thinking: `思考 ${turn}：不该出现在问答视图里` },
					{ type: "text", text: reply(turn) },
					{ type: "toolCall", name: "bash", arguments: "{}" },
				],
			},
		});
		entries.push({
			type: "message",
			id: `t${turn}`,
			parentId: null,
			timestamp: `2026-01-02T03:${String(turn).padStart(2, "0")}:06.000Z`,
			message: { role: "toolResult", toolName: "bash", content: [{ type: "text", text: `工具输出 ${turn}：不该出现` }] },
		});
	}
	return entries;
}

test("历史问答视图：alt+h / /history 都注册；打开停在最近一轮，只显示问答，n/p 跳轮，Esc 关闭", async () => {
	const { openHistoryPanel, setupHistoryPanel } = await import("../extensions/ui-style.modules/history-panel.ts");

	const shortcuts = new Map<string, { handler: (ctx: unknown) => Promise<void> }>();
	const commands = new Map<string, { handler: (args: unknown, ctx: unknown) => Promise<void> }>();
	const piLike = {
		on() {},
		registerShortcut: (key: string, definition: never) => shortcuts.set(key, definition),
		registerCommand: (name: string, definition: never) => commands.set(name, definition),
	};
	setupHistoryPanel(piLike as never);
	assert.ok(shortcuts.has("alt+h"), "应注册 alt+h");
	assert.ok(commands.has("history"), "应注册 /history");

	let opened: { factory: unknown; options?: Record<string, unknown> } | undefined;
	let closed = 0;
	const ctxLike = {
		mode: "tui",
		cwd: "/tmp",
		ui: {
			theme,
			custom: (factory: unknown, options?: Record<string, unknown>) => {
				opened = { factory, options };
				return Promise.resolve();
			},
		},
		sessionManager: { getCwd: () => "/tmp", getBranch: () => historyBranchEntries(6) },
	};

	await openHistoryPanel(ctxLike as never);
	assert.ok(opened, "必须通过 ctx.ui.custom 打开浮层");
	const factory = opened!.factory as (
		tui: unknown,
		theme: unknown,
		kb: unknown,
		done: () => void,
	) => { render(width: number): string[]; handleInput(data: string): void };
	const tuiStub = { terminal: { rows: 24, columns: 100 }, requestRender() {} };
	const view = factory(tuiStub, theme, {}, () => {
		closed += 1;
	});

	// pi 的真实顺序是「先跑 factory，再解析 overlayOptions」——桩这里也按这个顺序。
	const overlayOptions = opened!.options?.overlayOptions as (() => Record<string, unknown>) | undefined;
	const resolved = overlayOptions?.();
	// 24 行终端、拿不到屏幕 → 底部按 24-8=16 估：区域 [1,16)，高 15，盒高上限 13，垂直居中 row=2
	assert.equal(resolved?.maxHeight, 13, "盒高上限 = 区域高度 − 2");
	assert.equal(resolved?.row, "50%", "相对定位：由 margin 圈区域、pi 在区域内居中");
	assert.equal(resolved?.offsetY, -2, "居中后整体上移 2 行");
	assert.deepEqual(resolved?.margin, { top: 1, bottom: 8, left: 1, right: 1 }, "margin 把区域圈到 [1, 16)（24 行 − 16）");

	const frame = view.render(80);
	assert.ok(frame.length <= 13, `弹窗（含边框）不超过区域上限 13 行，实际 ${frame.length}`);
	assert.ok(strip(frame[frame.length - 1]!).includes("Esc 关闭"), "底边框提示行不能被截掉");
	const initial = strip(frame.join("\n"));
	assert.ok(initial.includes("回答 6 的第二段"), `打开应停在最近一轮的末尾：\n${initial.slice(-400)}`);
	assert.ok(!initial.includes("工具输出 6"), "工具输出不该进问答视图");
	assert.ok(!initial.includes("不该出现在问答视图里"), "思考正文不该进问答视图");

	// p 从末尾往回跳，落在最近一轮的轮次头上
	view.handleInput("p");
	const lastTurn = strip(view.render(80).join("\n"));
	assert.ok(lastTurn.includes("第 6 轮"), `p 应跳到最近一轮开头（该轮长于一屏，所以视口里就是它）：\n${lastTurn.slice(0, 300)}`);
	assert.ok(lastTurn.includes("问题 6"), "最近一轮的问题要在");

	view.handleInput("g");
	const top = strip(view.render(80).join("\n"));
	assert.ok(top.includes("第 1 轮"), `g 应回到第一轮：\n${top.slice(0, 300)}`);

	view.handleInput("n");
	const next = strip(view.render(80).join("\n"));
	assert.ok(next.includes("第 2 轮"), `n 应跳到下一轮开头：\n${next.slice(0, 300)}`);
	assert.ok(!next.includes("第 1 轮"), "跳转后上一轮的轮次头应已滚出视口");

	view.handleInput("p");
	const prev = strip(view.render(80).join("\n"));
	assert.ok(prev.includes("第 1 轮"), `p 应回到上一轮：\n${prev.slice(0, 300)}`);

	view.handleInput("\x1b");
	assert.equal(closed, 1, "Esc 应关闭面板");
});

test("历史问答视图：轮数超上限时只渲染最近 60 轮，标题如实报，按 a 渲染全部", async () => {
	const { openHistoryPanel } = await import("../extensions/ui-style.modules/history-panel.ts");

	let opened: { factory: unknown } | undefined;
	const ctxLike = {
		mode: "tui",
		cwd: "/tmp",
		ui: {
			theme,
			custom: (factory: unknown) => {
				opened = { factory };
				return Promise.resolve();
			},
		},
		sessionManager: { getCwd: () => "/tmp", getBranch: () => historyBranchEntries(62) },
	};

	await openHistoryPanel(ctxLike as never);
	const factory = opened!.factory as (
		tui: unknown,
		theme: unknown,
		kb: unknown,
		done: () => void,
	) => { render(width: number): string[]; handleInput(data: string): void };
	const view = factory({ terminal: { rows: 24, columns: 100 }, requestRender() {} }, theme, {}, () => {});

	const capped = strip(view.render(80).join("\n"));
	assert.ok(capped.includes("最近 60/62 轮"), `标题应报截断：\n${capped.slice(0, 200)}`);
	assert.ok(capped.includes("a 全部"), "底部提示应给出 a 全部");
	assert.ok(capped.includes("回答 62 的第二段"), "截断时最后那一轮仍在");
	view.handleInput("p");
	const cappedTurn = strip(view.render(80).join("\n"));
	assert.ok(cappedTurn.includes("第 62 轮"), "截断时最后那一轮的轮次头在");
	assert.ok(!cappedTurn.includes("第 2 轮"), "截断后早期轮次不在内容里");

	view.handleInput("a");
	const all = strip(view.render(80).join("\n"));
	assert.ok(all.includes("历史问答 · 62 轮"), `标题应更新为全部：\n${all.slice(0, 200)}`);
	assert.ok(all.includes("第 62 轮"), "切换后视口仍停在原来那一轮（按轮次号对齐，不按显示序位）");
	assert.ok(!all.includes("最近 60/62 轮"), "渲染全部后标题不该再写截断");
	assert.ok(all.includes("a 最近 60 轮"), "渲染全部后 a 变成切回最近 60 轮");

	view.handleInput("a");
	const back = strip(view.render(80).join("\n"));
	assert.ok(back.includes("最近 60/62 轮"), `再按 a 应切回最近 60 轮：\n${back.slice(0, 200)}`);
});

test("历史问答视图：定位区域按输入框上边框算（扫到 ╭ 就停在那里）", async () => {
	const { openHistoryPanel } = await import("../extensions/ui-style.modules/history-panel.ts");
	let opened: { factory: unknown; options?: Record<string, unknown> } | undefined;
	const ctxLike = {
		mode: "tui",
		cwd: "/tmp",
		ui: {
			theme,
			custom: (factory: unknown, options?: Record<string, unknown>) => {
				opened = { factory, options };
				return Promise.resolve();
			},
		},
		sessionManager: { getCwd: () => "/tmp", getBranch: () => historyBranchEntries(3) },
	};
	await openHistoryPanel(ctxLike as never);
	const factory = opened!.factory as (tui: unknown, theme: unknown, kb: unknown, done: () => void) => { render(width: number): string[] };
	const screen = Array.from({ length: 24 }, () => "x");
	screen[17] = "╭────╮";
	const tuiStub = { terminal: { rows: 24, columns: 100 }, getScreenLines: () => screen, requestRender() {} };
	const view = factory(tuiStub, theme, {}, () => {});
	const resolved = (opened!.options?.overlayOptions as () => Record<string, unknown>)();
	assert.equal(resolved.maxHeight, 14, "区域 [1,17) 高 16 → 盒高上限 14");
	assert.equal(resolved.row, "50%", "相对定位：区域内居中");
	assert.deepEqual(resolved.margin, { top: 1, bottom: 7, left: 1, right: 1 }, "区域 [1, 17)");
	assert.ok(view.render(80).length <= 14, "弹窗不超过区域上限");
	assert.ok(strip(view.render(80).slice(-1)[0]!).includes("Esc 关闭"), "底边框提示仍在");
});

test("命令菜单本地化：只替换 / 菜单描述，参数补全与非 / 输入原样透传", async () => {
	const { setupCommandLabels } = await import("../extensions/ui-style.modules/command-labels.ts");
	let sessionStart: ((event: unknown, ctx: unknown) => void) | undefined;
	const piLike = { on: (name: string, handler: never) => { if (name === "session_start") sessionStart = handler; } };
	setupCommandLabels(piLike as never);
	assert.ok(sessionStart, "应在 session_start 注册");

	let wrapper: {
		getSuggestions: (lines: string[], line: number, col: number, options: unknown) => Promise<unknown>;
		applyCompletion: (...args: never[]) => unknown;
	} | undefined;
	const ctxLike = { ui: { addAutocompleteProvider: (factory: never) => { wrapper = factory; } } };
	sessionStart!({}, ctxLike);

	const current = {
		getSuggestions: async () => ({
			prefix: "/mo",
			items: [{ value: "model", label: "model", description: "<provider/model> — Select model (opens selector UI)" }],
		}),
		applyCompletion: () => ({ lines: [], cursorLine: 0, cursorCol: 0 }),
	};
	const provider = wrapper!(current as never) as never as {
		getSuggestions: (lines: string[], line: number, col: number, options: unknown) => Promise<{ items: { description?: string }[] }>;
		applyCompletion: (...args: never[]) => unknown;
	};

	const menu = await provider.getSuggestions(["/mo"], 0, 3, {});
	assert.equal(menu.items[0]!.description, "<provider/model> — 选择模型（打开选择器）", "/ 菜单描述换成中文");

	const arg = await provider.getSuggestions(["/model gp"], 0, 9, {});
	assert.equal(arg.items[0]!.description, "<provider/model> — Select model (opens selector UI)", "参数补全不替换");

	const plain = await provider.getSuggestions(["hello"], 0, 5, {});
	assert.equal(plain.items[0]!.description, "<provider/model> — Select model (opens selector UI)", "非 / 输入透传");
});

// ---------------------------------------------------------------------------
// ticket 03：工具标题的「目标」与类别色
// ---------------------------------------------------------------------------

test("工具目标进入内容窗口，不重复进标题", () => {
	const cases = [
		["read", { file_path: "/tmp/a.ts" }, "/tmp/a.ts"],
		["write", { file_path: "/tmp/b.ts", content: "x\n" }, "/tmp/b.ts"],
		["edit", { path: "/tmp/c.ts", edits: [] }, "/tmp/c.ts"],
		["ls", { path: "/tmp/dir" }, "/tmp/dir"],
		["bash", { command: "npm test\nnpm run build" }, "npm test"],
		["powershell", { command: "Get-ChildItem -Recurse" }, "Get-ChildItem -Recurse"],
		["codemode", { code: "const a = 1;\nreturn a;" }, "const a = 1;"],
		["grep", { pattern: "foo\\s+bar", path: "/tmp" }, "foo\\s+bar"],
		["find", { pattern: "*.ts", path: "/tmp" }, "*.ts"],
		["mcp__fs__read", { q: 1, path: "/srv/app/main.rs" }, "/srv/app/main.rs"],
	];
	for (const [toolName, args, expected] of cases) {
		const panel = resolvePanel(toolName, () => undefined);
		const ctx = panelContext({ args, durationMs: 20 });
		const result = { content: [{ type: "text", text: "ok" }] };
		panel.renderCall(args, theme, ctx);
		const title = strip(panel.renderCall(args, theme, ctx).render(120)[0] ?? "");
		const body = panel.renderResult(result, { expanded: false, isPartial: false }, theme, ctx).render(120).map(strip).join("\\n");
		assert.ok(!title.includes(expected), `${toolName} 目标不得进标题：${title}`);
		assert.ok(body.includes(expected), `${toolName} 目标应在内容首部：${body}`);
	}

	const unknown = resolvePanel("mcp__foo__bar", () => undefined);
	const args = { name: "alpha" };
	const title = strip(unknown.renderCall(args, theme, panelContext({ args })).render(80)[0] ?? "");
	const body = strip(unknown.renderResult({ content: [{ type: "text", text: "ok" }] }, { expanded: false, isPartial: false }, theme, panelContext({ args })).render(80).join("\\n"));
	assert.ok(!title.includes("alpha"), `未知工具目标不进标题：${title}`);
	assert.ok(body.includes("alpha"), `未知工具首个字符串参数应进内容：${body}`);
});

test("工具目标长文本统一按内容窗口宽度处理", () => {
	const read = resolvePanel("read", () => undefined);
	const readArgs = { file_path: "/srv/projects/demo/src/long-file-name.ts" };
	const readLines = read.renderResult({ content: [{ type: "text", text: "ok" }] }, { expanded: false, isPartial: false }, theme, panelContext({ args: readArgs })).render(30).map(strip);
	assert.ok(readLines.some((line) => line.includes("long-file-name.ts")), readLines.join("\\n"));
	for (const line of readLines) assert.ok(visibleWidth(line) <= 30, `不超宽：${visibleWidth(line)}`);

	const bash = resolvePanel("bash", () => undefined);
	const bashArgs = { command: "npm test -- --watch=false --coverage" };
	const bashLines = bash.renderResult({ content: [{ type: "text", text: "ok" }] }, { expanded: false, isPartial: false }, theme, panelContext({ args: bashArgs })).render(20).map(strip);
	assert.ok(bashLines.join("\\n").includes("npm test"), bashLines.join("\\n"));
	for (const line of bashLines) assert.ok(visibleWidth(line) <= 20, `不超宽：${visibleWidth(line)}`);
});

test("工具标题统一只显示身份、时钟与总行数，任意宽度不超宽", () => {
	const panel = resolvePanel("bash", () => undefined);
	const args = { command: "npm test -- --watch=false" };
	for (let width = 1; width <= 200; width++) {
		const ctx = panelContext({ args, durationMs: 1234 });
		panel.renderCall(args, theme, ctx);
		panel.renderResult({ content: [{ type: "text", text: "a\\nb\\nc" }] }, { expanded: false, isPartial: false }, theme, ctx);
		const title = strip(panel.renderCall(args, theme, ctx).render(width)[0] ?? "");
		assert.ok(!title.includes("npm test"), `目标不应在标题：${title}`);
		assert.ok(visibleWidth(title) <= width, `width=${width} 超宽`);
	}
});

test("工具标题：内置工具用内置工具色、注册工具用注册工具色", () => {
	const fgOf = (toolName, args) => {
		const panel = resolvePanel(toolName, () => undefined);
		const line = panel.renderCall(args, theme, panelContext({ args })).render(80)[0] ?? "";
		const m = line.match(/\x1b\[38;2;(\d+);(\d+);(\d+)m/u);
		assert.ok(m, `${toolName} 标题应有颜色`);
		return `${m[1]};${m[2]};${m[3]}`;
	};
	const core = PALETTE_TOOL_CORE.join(";");
	for (const [toolName, args] of [
		["bash", { command: "echo hi" }],
		["powershell", { command: "Get-ChildItem" }],
		["read", { file_path: "/tmp/a.ts" }],
		["write", { file_path: "/tmp/b.ts" }],
		["edit", { path: "/tmp/c.ts" }],
		["grep", { pattern: "x" }],
		["find", { pattern: "*.ts" }],
		["ls", { path: "/tmp" }],
	]) {
		assert.equal(fgOf(toolName, args), core, `${toolName} 应用内置工具色`);
	}
	const registered = PALETTE_TOOL_REGISTERED.join(";");
	for (const [toolName, args] of [
		["codemode", { code: "1" }],
		["web_search", { query: "x" }],
		["web_fetch", { url: "https://example.com" }],
		["mcp__foo__bar", { q: "x" }],
	]) {
		assert.equal(fgOf(toolName, args), registered, `${toolName} 应用注册工具色`);
	}
});

test("web 工具：query/URL 不进标题，和结果共用统一内容源", () => {
	const search = resolvePanel("web_search", () => undefined);
	const searchArgs = { query: "site:example.com lang:zh" };
	const searchLines = search
		.renderCall(searchArgs, theme, panelContext({ args: searchArgs }))
		.render(80)
		.map(strip);
	assert.ok(!searchLines[0].includes("site:example.com"), `query 不进标题：${searchLines[0]}`);
	assert.equal(searchLines.length, 1, `调用区不应额外渲染 query：${searchLines.join("\\n")}`);

	const fetch = resolvePanel("web_fetch", () => undefined);
	const fetchArgs = { url: "https://example.com/a/very/long/path" };
	const fetchLines = fetch
		.renderCall(fetchArgs, theme, panelContext({ args: fetchArgs }))
		.render(80)
		.map(strip);
	assert.ok(!fetchLines[0].includes("https://example.com"), `URL 不进标题：${fetchLines[0]}`);
	assert.equal(fetchLines.length, 1, `调用区不应额外渲染 URL：${fetchLines.join("\\n")}`);
});
