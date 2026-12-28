/**
 * 运行态尾窗（只取尾部 visual rows）回归：
 * - 与 contentWindowRows(..., { running: true }).rows 在 ANSI / CRLF / 空行 /
 *   中文 / 超长行 / 末尾空格下逐行等价；
 * - contentWindowRows 仍保留 totalRows / hiddenRows / hint 完整契约；
 * - 尾窗只为尾部真正需要的源行做样式（用调用次数验证，不用毫秒墙钟）。
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
	contentWindowRows,
	contentWindowTailRows,
} from "../extensions/ui-style.modules/content-window.ts";

const ansiStyle = (line: string): string => `\x1b[31m${line}\x1b[39m`;

const CORPUS: Array<{ name: string; text: string; width: number }> = [
	{ name: "普通多行", text: "1\n2\n3\n4\n5\n6\n7", width: 80 },
	{ name: "ANSI 行", text: "\x1b[31m红\x1b[39m\n\x1b[38;2;12;34;56m二\x1b[39m\n\x1b[1mbold\x1b[0m\nplain", width: 12 },
	{ name: "CRLF 与 CR 混合", text: "a\r\nb\rc\r\nd\n\r\ne", width: 20 },
	{ name: "空行与末尾空行（保留）", text: "a\n\nb\n\n\nc\n\n", width: 20 },
	{ name: "空行与末尾空行（跳过）", text: "a\n\nb\n\n\nc\n\n", width: 20 },
	{ name: "中文与宽字符折行", text: "第一段中文内容\n第二段比较长的中文内容需要折行\n第三段", width: 7 },
	{ name: "超长末行", text: "开头一行\n" + "长".repeat(30), width: 8 },
	{ name: "超长中间行后的短行", text: "x".repeat(60) + "\n尾一\n尾二", width: 10 },
	{ name: "末尾空格", text: "alpha  \nbeta   \n  ", width: 20 },
	{ name: "极窄宽度", text: "abcdef\nghijkl\nmnopqr", width: 1 },
];

test("运行态尾窗与整窗 running 结果等价（覆盖 ANSI/CRLF/空行/中文/超长行/末尾空格）", () => {
	for (const item of CORPUS) {
		for (const maxRows of [undefined, 1, 2, 4, 5]) {
			for (const skipEmptyLines of [false, true]) {
				for (const style of [undefined, ansiStyle]) {
					const options: { maxRows?: number; skipEmptyLines?: boolean; style?: (line: string) => string } = {
						skipEmptyLines,
					};
					if (maxRows !== undefined) options.maxRows = maxRows;
					if (style !== undefined) options.style = style;

					const full = contentWindowRows(item.text, item.width, { ...options, running: true });
					const tail = contentWindowTailRows(item.text, item.width, options);
					const label = `${item.name} maxRows=${maxRows ?? "default"} skipEmpty=${skipEmptyLines} style=${style ? "ansi" : "none"}`;
					assert.deepEqual(tail, full.rows, label);
					assert.equal(full.hiddenRows, 0, `${label}: 运行中不报告隐藏行`);
					assert.equal(full.hint, undefined, `${label}: 运行中不打提示`);
				}
			}
		}
	}
});

test("完整契约不回退：运行中 totalRows 仍是全部折行后的行数", () => {
	const text = Array.from({ length: 37 }, (_, index) => `line-${index + 1}`).join("\n");
	const full = contentWindowRows(text, 80, { running: true });
	const tail = contentWindowTailRows(text, 80);
	assert.equal(full.totalRows, 37);
	assert.equal(full.rows.length, 4);
	assert.deepEqual(tail, full.rows);
});

test("完整契约不回退：完成态 hiddenRows/hint 与展开态保持原样", () => {
	const text = "1\n2\n3\n4\n5";
	const folded = contentWindowRows(text, 80, { running: false });
	assert.deepEqual(folded.rows, ["3", "4", "5"]);
	assert.equal(folded.totalRows, 5);
	assert.equal(folded.hiddenRows, 2);
	assert.equal(folded.hint, "… 还有 2 行（展开）");

	const expanded = contentWindowRows(text, 80, { running: false, expanded: true });
	assert.deepEqual(expanded.rows, ["1", "2", "3", "4", "5"]);
	assert.equal(expanded.totalRows, 5);
	assert.equal(expanded.hiddenRows, 0);
	assert.equal(expanded.hint, undefined);
});

test("工作量对比：整窗遍历全部源行，尾窗只为尾部需要的源行做样式", () => {
	const lines = Array.from({ length: 1000 }, (_, index) => `第 ${index + 1} 行`);
	const text = lines.join("\n");

	let fullStyles = 0;
	const full = contentWindowRows(text, 80, {
		running: true,
		style: (line) => {
			fullStyles += 1;
			return line;
		},
	});
	assert.equal(fullStyles, 1000, "整窗仍为全部源行着色（totalRows 契约需要）");
	assert.equal(full.totalRows, 1000);
	assert.deepEqual(full.rows, lines.slice(-4));

	let tailStyles = 0;
	const tail = contentWindowTailRows(text, 80, {
		style: (line) => {
			tailStyles += 1;
			return line;
		},
	});
	assert.deepEqual(tail, full.rows);
	assert.equal(tailStyles, 4, "尾窗只为尾部 4 个源行着色");
});

test("工作量对比：末条超长行折出足够 visual rows 时只样式该末行", () => {
	const lines = [...Array.from({ length: 999 }, (_, index) => `旧 ${index + 1}`), "长".repeat(40)];
	const text = lines.join("\n");

	let fullStyles = 0;
	const full = contentWindowRows(text, 8, {
		running: true,
		style: (line) => {
			fullStyles += 1;
			return line;
		},
	});
	assert.equal(fullStyles, 1000);

	let tailStyles = 0;
	const tail = contentWindowTailRows(text, 8, {
		style: (line) => {
			tailStyles += 1;
			return line;
		},
	});
	assert.deepEqual(tail, full.rows);
	assert.equal(tailStyles, 1, "末行自身折出的 visual rows 已够窗口，不应继续向前着色");
});
