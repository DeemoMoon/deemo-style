/**
 * 圆角输入框选区安全回归：外部改稿清理、长粘贴占位符原子性、单次原生 undo。
 *
 * 运行：bash tests/run.sh
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { editorLayoutMetrics, RoundedEditor } from "../extensions/ui-style.modules/editor.ts";

initTheme("dark");

const color = (text: string) => `\x1b[38;2;100;100;100m${text}\x1b[39m`;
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

const strip = (text: string) =>
	text.replace(/\x1b\][^\x07]*\x07/g, "").replace(/\x1b\[[0-9;]*m/g, "");

const UNDO_KEYS = ["\x1a", "\x1b[122;5u", "\x1f"] as const;

const keybindings = {
	matches(data: string, action: unknown) {
		if (!UNDO_KEYS.includes(data as (typeof UNDO_KEYS)[number])) return false;
		return /undo/iu.test(String(action));
	},
};

function createEditor(copied: string[] = []) {
	const tui = { requestRender() {}, terminal: { rows: 30, columns: 240 } };
	const editor = new RoundedEditor(tui as never, theme as never, keybindings as never, {
		paintBash: (text: string) => text,
		getThinkingLevel: () => "off",
		copyText: async (text: string) => { copied.push(text); },
	});
	return editor;
}

function hasSelectionHighlight(editor: RoundedEditor, width: number): boolean {
	return editor.render(width).some((line) => line.includes("\x1b[7m"));
}

function mouseEvent(type: string, x: number, y: number, width: number) {
	return {
		type,
		button: "left",
		x,
		y,
		screenX: x,
		screenY: y,
		width,
		height: 12,
		shift: false,
		alt: false,
		ctrl: false,
	};
}

async function selectColumns(
	editor: RoundedEditor,
	width: number,
	fromCol: number,
	toCol: number,
	line = 0,
): Promise<void> {
	editor.render(width);
	const origin = editorLayoutMetrics(width).textStartOuter;
	const y = line + 1;
	editor.handleMouse(mouseEvent("press", origin + fromCol, y, width) as never);
	editor.handleMouse(mouseEvent("drag", origin + toCol, y, width) as never);
	editor.handleMouse(mouseEvent("release", origin + toCol, y, width) as never);
	await new Promise((resolve) => setImmediate(resolve));
}

function undoOnce(editor: RoundedEditor): void {
	const rawBefore = editor.getText();
	const expandedBefore = editor.getExpandedText();
	for (const key of UNDO_KEYS) {
		editor.handleInput(key);
		if (editor.getText() !== rawBefore || editor.getExpandedText() !== expandedBefore) return;
	}
	const internal = editor as unknown as { undo?: () => void };
	if (typeof internal.undo === "function") internal.undo();
}

test("选区后 setText/外部改稿清理旧锚点，输入不会误删新文本", async () => {
	const editor = createEditor();
	const width = 80;
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4); // 选中 bcd
	assert.ok(hasSelectionHighlight(editor, width), "确认 bcd 选区已建立");

	editor.setText("different");
	assert.ok(!hasSelectionHighlight(editor, width), "setText 后旧选区高亮必须清理");
	editor.handleInput("X");
	assert.equal(editor.getText(), "differentX", "旧锚点不得把 different 删成 d 后再插 X");

	// 外部改成更短文本（旧列号越界）也不能误删。
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	editor.setText("d");
	editor.render(width);
	editor.handleInput("Y");
	assert.equal(editor.getText(), "dY", "外部改短后旧选区不得吞掉新文本");

	// 跨行外部改稿同样清理。
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	editor.setText("x\ny");
	editor.render(width);
	editor.handleInput("Z");
	assert.equal(editor.getText(), "x\nyZ");

	// 选区存在时方向键走原生历史/光标路径，也必须先清掉选区。
	editor.setText("hello");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	editor.handleInput("\x1b[A");
	assert.ok(!hasSelectionHighlight(editor, width), "方向键/历史路径后不应残留旧选区");
});

test("选区打字/删除/括号粘贴各有一次原生 undo，且不发送删除中间态 onChange", async () => {
	const editor = createEditor();
	const width = 80;
	const changes: string[] = [];
	(editor as unknown as { onChange?: (text: string) => void }).onChange = (text) => {
		changes.push(text);
	};

	// 打字替换：原文 abcdef，选中 bcd → aXef；一次 undo 恢复 abcdef。
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	changes.length = 0;
	editor.handleInput("X");
	assert.equal(editor.getText(), "aXef");
	assert.ok(!changes.includes("aef"), `不应发出删除后的中间空档：${JSON.stringify(changes)}`);
	assert.equal(changes[changes.length - 1], "aXef", "最终 onChange 应为替换后的文本");
	undoOnce(editor);
	assert.equal(editor.getText(), "abcdef", "一次 undo 必须还原整个原文，而不是退回 aef");
	assert.equal(editor.getExpandedText(), "abcdef");

	// Backspace 删除选区：一次 undo 恢复。
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	changes.length = 0;
	editor.handleInput("\x7f");
	assert.equal(editor.getText(), "aef");
	assert.ok(!changes.includes("abcdef"), "处理中不应再发旧文本中间态");
	assert.equal(changes[changes.length - 1], "aef");
	undoOnce(editor);
	assert.equal(editor.getText(), "abcdef");
	assert.equal(editor.getExpandedText(), "abcdef");

	// Delete 删除选区：一次 undo 恢复。
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	editor.handleInput("\x1b[3~");
	assert.equal(editor.getText(), "aef");
	undoOnce(editor);
	assert.equal(editor.getText(), "abcdef");
	assert.equal(editor.getExpandedText(), "abcdef");

	// 空括号粘贴不能误删选区，草稿与原选区都保持不变。
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	editor.handleInput("\x1b[200~\x1b[201~");
	assert.equal(editor.getText(), "abcdef");
	assert.equal(editor.getExpandedText(), "abcdef");
	assert.ok(hasSelectionHighlight(editor, width), "空粘贴后原选区必须保留");
	editor.handleInput("X");
	assert.equal(editor.getText(), "aXef", "空粘贴后原选区仍可直接被替换");

	// 括号粘贴替换：选区 bcd 换成 1100 字长粘贴，一次 undo 恢复原文。
	const longPaste = "p".repeat(1100);
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	changes.length = 0;
	const finalText = `a${longPaste}ef`;
	const pasteMarker = "[paste #1 1100 chars]";
	const rawFinalText = `a${pasteMarker}ef`;
	editor.handleInput(`\x1b[200~${longPaste}\x1b[201~`);
	assert.equal(editor.getText(), rawFinalText);
	assert.equal(editor.getExpandedText(), finalText);
	assert.ok(!changes.includes("aef"), `括号粘贴替换不得发删除中间态：${JSON.stringify(changes)}`);
	assert.equal(changes[changes.length - 1], rawFinalText, "括号粘贴替换的最终 onChange 应为含占位符的最终文本");
	undoOnce(editor);
	assert.equal(editor.getText(), "abcdef", "一次 undo 恢复括号粘贴替换前的原文");
	assert.equal(editor.getExpandedText(), "abcdef");

	// 原文本含真实长粘贴记录：替换占位符后 undo 必须恢复占位符与真实内容。
	const pasteEditor = createEditor();
	pasteEditor.setText("ab");
	pasteEditor.render(200);
	pasteEditor.handleInput(`\x1b[200~${longPaste}\x1b[201~`);
	const marker = "[paste #1 1100 chars]";
	assert.ok(pasteEditor.render(200).map(strip).join("\n").includes(marker), "长粘贴应折叠为原生占位符");
	assert.equal(pasteEditor.getText(), `ab${marker}`);
	assert.equal(pasteEditor.getExpandedText(), `ab${longPaste}`);
	const markerStart = "ab".length;
	await selectColumns(pasteEditor, 200, markerStart, markerStart + marker.length);
	pasteEditor.handleInput("Z");
	assert.equal(pasteEditor.getText(), "abZ");
	assert.equal(pasteEditor.getExpandedText(), "abZ");
	undoOnce(pasteEditor);
	assert.equal(pasteEditor.getText(), `ab${marker}`, "undo 后应恢复占位符原文");
	assert.equal(pasteEditor.getExpandedText(), `ab${longPaste}`, "undo 后仍能展开原粘贴记录");
});

test("长粘贴占位符原子：鼠标不切坏、复制展开真实文本、手写标记不展开", async () => {
	const copied: string[] = [];
	const editor = createEditor(copied);
	const width = 240;
	const longPaste = "你".repeat(1100);
	const marker = "[paste #1 1100 chars]";

	editor.setText("ab");
	editor.render(width);
	editor.handleInput(`\x1b[200~${longPaste}\x1b[201~`);
	editor.render(width);
	assert.ok(editor.render(width).map(strip).join("\n").includes(marker), "长粘贴在输入框内显示占位符");

	// 全选（ab + 占位符）复制：必须展开为真实长文本。
	await selectColumns(editor, width, 0, 2 + marker.length);
	assert.equal(copied[copied.length - 1], `ab${longPaste}`, "复制选区应展开真实粘贴内容");

	// 从占位符内部起拖到内部另一端：选区吸附到完整占位符边界，不切出半截标记。
	const before = copied.length;
	await selectColumns(editor, width, 2 + 6, 2 + marker.length - 5);
	assert.equal(copied.length, before + 1, "占位符内部拖选应复制完整占位符");
	assert.equal(copied[copied.length - 1], longPaste, "占位符内部拖选只能得到完整粘贴内容");
	assert.ok(!copied[copied.length - 1]!.includes("paste #"), "不能复制出半个占位符");

	// 选区存在时退格整体删掉占位符，undo 恢复占位符原文和真实内容。
	editor.handleInput("\x7f");
	assert.equal(editor.getText(), "ab", "退格应整体删除完整的占位符");
	assert.equal(editor.getExpandedText(), "ab");
	undoOnce(editor);
	assert.equal(editor.getText(), `ab${marker}`);
	assert.equal(editor.getExpandedText(), `ab${longPaste}`);

	// 普通手写标记（未登记在宿主粘贴记录）按普通文本处理，不展开。
	const literalCopied: string[] = [];
	const literalEditor = createEditor(literalCopied);
	literalEditor.setText(marker);
	literalEditor.render(width);
	assert.equal(literalEditor.getText(), marker);
	assert.equal(literalEditor.getExpandedText(), marker, "手写标记不得展开");
	await selectColumns(literalEditor, width, 0, marker.length);
	assert.equal(literalCopied[literalCopied.length - 1], marker, "手写标记不得当成真实长粘贴展开");
});

test("多行粘贴占位符：拖选复制、替换、删除和单次撤销都保持原文与展开", async () => {
	const copied: string[] = [];
	const editor = createEditor(copied);
	const width = 240;
	const firstPaste = "p".repeat(1100);
	const multiLinePaste = Array.from({ length: 11 }, (_, i) => `line ${i + 1}`).join("\n");
	assert.equal(multiLinePaste.split("\n").length, 11);

	editor.setText("ab");
	editor.render(width);
	editor.handleInput(`\x1b[200~${firstPaste}\x1b[201~`);
	const marker1 = "[paste #1 1100 chars]";
	assert.equal(editor.getText(), `ab${marker1}`);
	assert.equal(editor.getExpandedText(), `ab${firstPaste}`);

	editor.handleInput(`\x1b[200~${multiLinePaste}\x1b[201~`);
	const marker2 = "[paste #2 +11 lines]";
	const rawBoth = `ab${marker1}${marker2}`;
	const expandedBoth = `ab${firstPaste}${multiLinePaste}`;
	assert.equal(editor.getText(), rawBoth);
	assert.equal(editor.getExpandedText(), expandedBoth);
	editor.render(width);

	// 全选复制：两种占位符都展开为真实文本。
	await selectColumns(editor, width, 0, rawBoth.length);
	assert.equal(copied[copied.length - 1], expandedBoth);

	// 从多行占位符内部拖选：吸附为完整占位符，复制得到多行真实文本。
	const marker2Start = rawBoth.indexOf(marker2);
	await selectColumns(editor, width, marker2Start + 5, marker2Start + marker2.length - 4);
	assert.equal(copied[copied.length - 1], multiLinePaste);
	assert.ok(!copied[copied.length - 1]!.includes("paste #"), "不能复制出半个多行占位符");

	// 替换多行占位符后一次 undo 同时恢复原文与展开内容。
	editor.handleInput("Z");
	assert.equal(editor.getText(), `ab${marker1}Z`);
	assert.equal(editor.getExpandedText(), `ab${firstPaste}Z`);
	undoOnce(editor);
	assert.equal(editor.getText(), rawBoth);
	assert.equal(editor.getExpandedText(), expandedBoth);

	// 选中多行占位符整体退格删除，一次 undo 同样恢复。
	editor.render(width);
	await selectColumns(editor, width, marker2Start, marker2Start + marker2.length);
	editor.handleInput("\x7f");
	assert.equal(editor.getText(), `ab${marker1}`);
	assert.equal(editor.getExpandedText(), `ab${firstPaste}`);
	undoOnce(editor);
	assert.equal(editor.getText(), rawBoth);
	assert.equal(editor.getExpandedText(), expandedBoth);
});

test("填满原生撤销栈后选区替换仍生效且一次 undo 恢复原文", async () => {
	const editor = createEditor();
	const width = 80;
	for (let i = 0; i < 1001; i += 1) editor.setText(String(i));
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	editor.handleInput("X");
	assert.equal(editor.getText(), "aXef", "满栈时不能把替换结果误回滚成 abcdef");
	undoOnce(editor);
	assert.equal(editor.getText(), "abcdef", "一次 undo 必须恢复替换前原文，而不是删除后的中间态 aef");
	assert.equal(editor.getExpandedText(), "abcdef");

	// 同样的满栈条件下，括号粘贴替换也必须写入正确快照并可一次撤销。
	for (let i = 0; i < 1001; i += 1) editor.setText(`p${i}`);
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	const longPaste = "q".repeat(1100);
	editor.handleInput(`\x1b[200~${longPaste}\x1b[201~`);
	assert.equal(editor.getText(), "a[paste #1 1100 chars]ef");
	assert.equal(editor.getExpandedText(), `a${longPaste}ef`);
	undoOnce(editor);
	assert.equal(editor.getText(), "abcdef", "满栈括号粘贴替换一次 undo 也应恢复原文");
	assert.equal(editor.getExpandedText(), "abcdef");
});

test("原生未处理输入时恢复原文与选区，且不弹掉已有撤销栈顶", async () => {
	const { applyEditorSelectionEdit } = await import("../extensions/ui-style.modules/pi-host.ts");
	const editor = createEditor();
	const width = 80;
	for (let i = 0; i < 1001; i += 1) editor.setText(String(i));
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	const result = applyEditorSelectionEdit(editor, ["aef"], 0, 1, () => {});
	assert.equal(result, "reverted");
	assert.equal(editor.getText(), "abcdef", "未处理输入不得让静默删除吞掉 bcd");
	assert.ok(hasSelectionHighlight(editor, width), "未处理输入后原选区必须保留");
	undoOnce(editor);
	assert.equal(editor.getText(), "1000", "未处理输入不得弹掉或改写满栈原有栈顶");

	// 保留的选区随后仍可正常替换并单次撤销。
	editor.setText("abcdef");
	editor.render(width);
	await selectColumns(editor, width, 1, 4);
	editor.handleInput("Y");
	assert.equal(editor.getText(), "aYef");
	undoOnce(editor);
	assert.equal(editor.getText(), "abcdef");
});
