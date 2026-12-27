/**
 * B 选择弹窗动态布局与公共排版函数测试。
 *
 * 覆盖：同一个 layout 对象反复 resize、模型/思考/文件的宽度与高度夹限、
 * 极窄极矮至少保留一行、旧 computeModelPopupPosition 迁移后的兼容性、
 * padInner / tailByWidth / pickerFrame 的可见宽度安全。无定时器。
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
	computeModelPopupPosition,
	createPickerLayout,
	padInner,
	pickerFrame,
	tailByWidth,
} from "../extensions/ui-style.modules/picker-layout.ts";

const stripAnsi = (text: string): string =>
	text.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/gu, "").replace(/\x1b\[[0-9;]*m/gu, "");

test("模型弹窗：同一个 layout 对象随尺寸变化动态重算宽高/视口/列", () => {
	let size = { cols: 100, rows: 40 };
	const anchor = { row: 30, col: 4 };
	const picker = createPickerLayout({
		kind: "model",
		size: () => size,
		anchor,
		itemCount: 30,
		preferredWidth: 40,
	});
	const { layout } = picker;

	assert.equal(layout.width, 40);
	assert.equal(layout.maxHeight, 16);
	assert.equal(layout.row, "100%");
	assert.equal(layout.col, 4);
	assert.deepEqual(layout.margin, { top: 0, bottom: 10, left: 0, right: 0 });
	assert.equal(picker.viewportRows(), 12);
	assert.equal(picker.availableHeight(), 16);

	// 与旧计算函数在打开尺寸下保持一致。
	const legacy = computeModelPopupPosition(anchor, 100, 40, 30, 40);
	assert.deepEqual(
		{
			width: layout.width,
			maxHeight: layout.maxHeight,
			col: layout.col,
			viewportRows: picker.viewportRows(),
			availableHeight: picker.availableHeight(),
		},
		{
			width: legacy.width,
			maxHeight: legacy.totalLines,
			col: legacy.col,
			viewportRows: legacy.viewportRows,
			availableHeight: legacy.totalLines,
		},
	);

	// 终端变窄变矮：宽度跟随列数，可用高度变少，列被夹到屏幕内。
	size = { cols: 30, rows: 20 };
	assert.equal(layout.width, 30);
	assert.equal(layout.maxHeight, 10);
	assert.equal(layout.col, 0);
	assert.equal(picker.viewportRows(), 6);
	assert.equal(picker.availableHeight(), 10);

	// 极矮：仍保证一行可显示，且尽量用掉可用高度。
	size = { cols: 5, rows: 12 };
	assert.equal(layout.width, 5);
	assert.equal(layout.maxHeight, 2);
	assert.equal(layout.col, 0);
	assert.equal(picker.viewportRows(), 1);
	assert.equal(picker.availableHeight(), 2);

	size = { cols: 5, rows: 5 };
	assert.equal(layout.width, 5);
	assert.equal(layout.maxHeight, 1);
	assert.equal(layout.col, 0);
	assert.equal(picker.viewportRows(), 1);
	assert.equal(picker.availableHeight(), 1);

	// 再次放大回普通尺寸：同一个对象重新得到正常布局，margin.bottom 保持打开时锚定值。
	size = { cols: 120, rows: 50 };
	assert.equal(layout.width, 40);
	assert.equal(layout.maxHeight, 16);
	assert.equal(layout.col, 4);
	assert.equal(picker.viewportRows(), 12);
	assert.equal(picker.availableHeight(), 16);
	assert.equal(layout.margin.bottom, 10);

	// 入口靠近右边界：列位置跟随入口并在当前宽度下夹限。
	size = { cols: 50, rows: 40 };
	const edge = createPickerLayout({
		kind: "model",
		size: () => size,
		anchor: { row: 30, col: 45 },
		itemCount: 8,
		preferredWidth: 40,
	});
	assert.equal(edge.layout.width, 40);
	assert.equal(edge.layout.col, 10);
	assert.ok(edge.layout.col + edge.layout.width <= size.cols);
});

test("模型/思考宽度夹在 28–56；思考弹窗无搜索头部，开销为 3", () => {
	let size = { cols: 120, rows: 40 };
	const narrowPref = createPickerLayout({
		kind: "model",
		size: () => size,
		anchor: { row: 30, col: 2 },
		itemCount: 3,
		preferredWidth: 10,
	});
	assert.equal(narrowPref.layout.width, 28);

	const widePref = createPickerLayout({
		kind: "model",
		size: () => size,
		anchor: { row: 30, col: 2 },
		itemCount: 3,
		preferredWidth: 200,
	});
	assert.equal(widePref.layout.width, 56);

	// 极窄终端：宽度不超过终端列数。
	size = { cols: 17, rows: 40 };
	assert.equal(widePref.layout.width, 17);

	const thinking = createPickerLayout({
		kind: "thinking",
		size: () => size,
		anchor: { row: 30, col: 2 },
		itemCount: 4,
		preferredWidth: 30,
	});
	// 当前 rows=40、anchor=30 → 可用 30 行；无搜索行开销 3，4 项总高 7。
	assert.equal(thinking.layout.width, 17);
	assert.equal(thinking.layout.maxHeight, 7);
	assert.equal(thinking.viewportRows(), 4);
	assert.equal(thinking.availableHeight(), 7);

	size = { cols: 30, rows: 12 };
	assert.equal(thinking.layout.maxHeight, 2);
	assert.equal(thinking.viewportRows(), 1);
	assert.equal(thinking.availableHeight(), 2);

	// 旧 API：headerRows=0 时总高为 itemCount + 3。
	const legacyThinking = computeModelPopupPosition({ row: 30, col: 4 }, 100, 40, 4, 30, 0);
	assert.equal(legacyThinking.viewportRows, 4);
	assert.equal(legacyThinking.totalLines, 7);
	assert.equal(legacyThinking.row + legacyThinking.totalLines, 30);
});

test("文件弹窗：动态宽度/高度随 terminal 变化，居中留白，极窄极矮保留一行", () => {
	let size = { cols: 100, rows: 24 };
	const picker = createPickerLayout({ kind: "file", size: () => size });
	const { layout } = picker;

	assert.equal(layout.width, 64);
	assert.equal(layout.maxHeight, 20);
	assert.equal(layout.anchor, "center");
	assert.equal(layout.margin, 1);
	assert.equal(picker.viewportRows(), 14);
	assert.equal(picker.availableHeight(), 20);

	size = { cols: 200, rows: 30 };
	assert.equal(layout.width, 92);
	assert.equal(layout.maxHeight, 20);
	assert.equal(picker.viewportRows(), 14);
	assert.equal(picker.availableHeight(), 20);

	size = { cols: 40, rows: 10 };
	assert.equal(layout.width, 30);
	assert.equal(layout.maxHeight, 8);
	assert.equal(picker.viewportRows(), 2);
	assert.equal(picker.availableHeight(), 8);

	size = { cols: 20, rows: 5 };
	assert.equal(layout.width, 18);
	assert.equal(layout.maxHeight, 3);
	assert.equal(picker.viewportRows(), 1);
	assert.equal(picker.availableHeight(), 3);

	size = { cols: 3, rows: 3 };
	assert.equal(layout.width, 1);
	assert.equal(layout.maxHeight, 1);
	assert.equal(picker.viewportRows(), 1);
	assert.equal(picker.availableHeight(), 1);

	size = { cols: 1, rows: 1 };
	assert.equal(layout.width, 1);
	assert.equal(layout.maxHeight, 1);
	assert.equal(picker.viewportRows(), 1);
	assert.equal(picker.availableHeight(), 1);

	// 回到普通尺寸仍是同一个 layout 对象并正常放大。
	size = { cols: 120, rows: 36 };
	assert.equal(layout.width, 76);
	assert.equal(layout.maxHeight, 20);
	assert.equal(picker.viewportRows(), 14);
	assert.equal(picker.availableHeight(), 20);
});

test("computeModelPopupPosition 迁移后保留旧行为：贴状态栏上一行、右边界夹限、默认 header=1", () => {
	const p1 = computeModelPopupPosition({ row: 30, col: 4 }, 100, 40, 30, 40);
	assert.equal(p1.width, 40);
	assert.equal(p1.viewportRows, 12);
	assert.equal(p1.totalLines, 16);
	assert.equal(p1.row, 14);
	assert.equal(p1.row + p1.totalLines, 30);
	assert.equal(p1.col, 4);

	const rightEdge = computeModelPopupPosition({ row: 30, col: 95 }, 100, 40, 3, 40);
	assert.equal(rightEdge.width, 40);
	assert.equal(rightEdge.col, 60);
	assert.ok(rightEdge.col + rightEdge.width <= 100);
	assert.equal(rightEdge.viewportRows, 3);
	assert.equal(rightEdge.totalLines, 7);

	const narrow = computeModelPopupPosition({ row: 30, col: 4 }, 12, 40, 30, 56);
	assert.equal(narrow.width, 12);
	assert.equal(narrow.col, 0);
	assert.equal(narrow.row + narrow.totalLines, 30);

	const noHeader = computeModelPopupPosition({ row: 30, col: 4 }, 100, 40, 4, 30, 0);
	assert.equal(noHeader.viewportRows, 4);
	assert.equal(noHeader.totalLines, 7);
});

test("padInner：补齐到精确可见宽度，截断不超宽，ANSI 与 CJK 安全", () => {
	assert.equal(padInner("abc", 5), "abc  ");
	assert.equal(visibleWidth(padInner("选择文件", 8)), 8);
	for (const width of [0, 1, 2, 3, 5, 9]) {
		const padded = padInner("选择文件路径-very-long", width);
		assert.equal(visibleWidth(padded), width, `width=${width}`);
		assert.ok(!padded.includes("\n"));
	}
	const styled = padInner("\x1b[31mabcdef\x1b[39m", 4);
	assert.equal(visibleWidth(styled), 4);
	assert.ok(styled.includes("\x1b[31m"));
	assert.equal(stripAnsi(styled).length, 4);
	assert.equal(padInner("abc", 0), "");
	assert.equal(padInner("abc", -3), "");
});

test("tailByWidth：从尾部保留且不超可见宽度，宽字符/代理对安全", () => {
	assert.equal(tailByWidth("abcdef", 3), "def");
	assert.equal(tailByWidth("abcdef", 0), "");
	assert.equal(tailByWidth("abcdef", -1), "");
	assert.equal(tailByWidth("abc", 10), "abc");
	assert.equal(tailByWidth("选择文件", 4), "文件");
	assert.equal(tailByWidth("选择文件", 3), "件");
	assert.equal(tailByWidth("选a", 2), "a");
	const emoji = tailByWidth("ab👋cd", 4);
	assert.equal(visibleWidth(emoji), 4);
	assert.equal(emoji, "👋cd");
	for (const maxCols of [0, 1, 2, 3, 4, 5, 8]) {
		const tail = tailByWidth("这是很长的中文路径abc👋", maxCols);
		assert.ok(visibleWidth(tail) <= maxCols, `maxCols=${maxCols} -> ${tail}`);
		assert.ok(!tail.includes("\n"));
	}
});

test("pickerFrame：常规外观与旧版一致，标题不含装饰，极窄宽度不超列", () => {
	const border = (s: string): string => s;
	const normal = pickerFrame("选择文件", 40, border);
	assert.equal(normal.innerWidth, 38);
	assert.equal(normal.top, `╭─ 选择文件 ${"─".repeat(38 - visibleWidth("─ 选择文件 "))}╮`);
	assert.equal(normal.bottom, `╰${"─".repeat(38)}╯`);
	assert.equal(normal.wrap("abc"), "│abc│");
	for (const line of [normal.top, normal.bottom, normal.wrap(padInner("内容", normal.innerWidth))]) {
		assert.equal(visibleWidth(line), 40);
	}

	const styled = pickerFrame("选择模型", 40, (s) => `\x1b[2m${s}\x1b[22m`);
	assert.equal(visibleWidth(styled.top), 40);
	assert.equal(visibleWidth(styled.bottom), 40);
	assert.ok(styled.wrap("abc").includes("\x1b[2m│\x1b[22m"));
	assert.equal(stripAnsi(styled.top), normal.top.replace("选择文件", "选择模型"));

	// 极窄：标题、边框、包裹内容全部不超列，宽度 0 也安全。
	for (let width = 0; width <= 20; width += 1) {
		const frame = pickerFrame("选择文件", width, border);
		assert.equal(frame.innerWidth, Math.max(0, width - 2), `width=${width} innerWidth`);
		for (const line of [frame.top, frame.bottom, frame.wrap("很长的内容内容"), frame.wrap("")]) {
			assert.ok(visibleWidth(line) <= width, `width=${width} 超宽：${JSON.stringify(line)}`);
			assert.ok(!line.includes("\n"), `width=${width} 含换行`);
		}
		if (width >= 2) {
			assert.equal(visibleWidth(frame.top), width, `width=${width} top 应占满宽度`);
			assert.equal(visibleWidth(frame.bottom), width, `width=${width} bottom 应占满宽度`);
			assert.equal(
				visibleWidth(frame.wrap(padInner("很长的内容内容", frame.innerWidth))),
				width,
				`width=${width} 已补齐的 wrap 应占满宽度`,
			);
		}
	}
});
