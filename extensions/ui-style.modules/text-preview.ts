/**
 * 文本处理：取尾（字符/字节、按行或 SGR 对齐）、换行归一、行数统计。
 *
 * 这一族都是**纯字符串处理**：文本进、行数组或子串出，不碰 pi 状态、不碰缓存。
 * 拆自 `text.ts`（那里还剩下数字格式化、上下文缓存、工具输出与宽度工具）。
 */

import { visibleWidth } from "@earendil-works/pi-tui";
import { cleanText } from "./ansi.ts";

/**
 * 结论的折叠视图：**看头部** N 行（结论通常先说结论，后文是细节）。
 *
 * 返回要显示的行 + 被折叠掉的行数（0 表示全部显示）。
 */
export function conclusionHead(
	text: string,
	maxLines: number,
): { lines: string[]; remaining: number } {
	const lines = normalizeNewlines(text).split("\n");
	// 尾部空行不计入（模型常在结尾多留一个换行）。
	let end = lines.length;
	while (end > 0 && (lines[end - 1] ?? "").trim() === "") end--;
	if (end <= maxLines) return { lines: lines.slice(0, end), remaining: 0 };
	return { lines: lines.slice(0, maxLines), remaining: end - maxLines };
}

/** 换行归一（`\r\n` / `\r` → `\n`）。面板、diff 预览、子代理结论都走这一份。 */
export function normalizeNewlines(text: string): string {
	return text.replace(/\r\n?/g, "\n");
}

/** 控制字符清洗后压成单行（展示用名称、参数、错误文本共用）。 */
export function oneLine(value: string): string {
	return cleanText(value).replace(/\s+/gu, " ").trim();
}

/** 压成单行并转义 Markdown 控制符，供只读结果弹窗拼装标题/URL/摘要。 */
export function markdownText(value: string): string {
	return oneLine(value).replace(/[\\`*_{}\[\]<>#|]/gu, "\\$&");
}






/**
 * 从左侧截断、保留末尾（文件名部分）。输入应为不含 ANSI 的纯文本；
 * 逐字符从尾部累加，避免每步重新拼接整段字符串的 O(n²)。
 */
export function shortenTail(text: string, maxWidth: number): string {
	if (maxWidth <= 0) return "";
	if (visibleWidth(text) <= maxWidth) return text;

	// ASCII 快路径：宽度 = 字符数，直接切片，省掉逐字符 visibleWidth 调用
	// （shortenTail / formatCwd 在启动页与状态栏会走）。
	if (ASCII_ONLY.test(text)) return `…${text.slice(Math.max(0, text.length - (maxWidth - 1)))}`;

	const chars = Array.from(text);
	const kept: string[] = [];
	let keptWidth = 0;
	for (let i = chars.length - 1; i >= 0; i--) {
		const ch = chars[i] ?? "";
		const width = visibleWidth(ch);
		if (keptWidth + width > maxWidth - 1) break;
		kept.push(ch);
		keptWidth += width;
	}
	return `…${kept.reverse().join("")}`;
}

/** 纯可打印 ASCII（每个码位 1 列）。 */
const ASCII_ONLY = /^[\x20-\x7e]*$/;

/**
 * 安全取尾部（统一的底层原语，C2）：从 text 末尾截取，切点绝不落在代理对中间。
 *
 * - `unit: "chars"` 按 UTF-16 码元；`unit: "bytes"` 按 UTF-8 字节（切点保成对）。
 * - `align`：截断后切点的吸附方式：
 *   - `"none"` / `"surrogate"`：只保证不切断代理对；
 *   - `"line"`：从切点起找下一个换行，从该行开始（丢掉半截首行）；
 *   - `"sgr"`：先按 `"line"` 对齐；单行超长时若切点落在未结束的 SGR 里，
 *     回退到 ESC 起点（避免留下 `[38;2;…m` 半截参数）。
 *
 * 内容本就未超限时原样返回（不做任何对齐）——这点与旧的 `tailSlice`/
 * `cleanedTailText` 的"先判长再对齐"一致。返回子串不做 cleanText，调用方自行处理。
 */
export function takeTail(
	text: string,
	options: { limit: number; unit?: "chars" | "bytes"; align?: "none" | "line" | "sgr" | "surrogate" },
): string {
	const limit = options.limit;
	const unit = options.unit ?? "chars";
	const align = options.align ?? "none";
	if (limit <= 0) return "";

	let start: number;
	if (unit === "bytes") {
		start = tailStartByBytes(text, limit);
	} else {
		start = Math.max(0, text.length - limit);
	}
	// 未截断（整段都装得下）→ 原样返回，不对齐。
	if (start <= 0) return text;
	// 字符模式：切点落在代理对低位则少取一个，保成对。
	if (unit === "chars") {
		const c = text.charCodeAt(start);
		if (c >= 0xdc00 && c <= 0xdfff) start -= 1;
	}

	if (align === "line" || align === "sgr") {
		const newline = text.indexOf("\n", start);
		if (newline !== -1 && (align === "line" || newline + 1 < text.length)) {
			start = newline + 1;
		} else if (align === "sgr") {
			// 单行超长：若切点落在未结束的 SGR 序列中间，回退到 ESC 起点（最多回扫 40）。
			const escape = text.lastIndexOf("\x1b", start);
			if (escape !== -1 && escape >= start - 40) {
				const end = text.indexOf("m", escape);
				if (end === -1 || end - escape > 40) start = text.length;
				else if (end >= start) start = escape;
			}
		}
	}
	return text.slice(start);
}

/** 按 UTF-8 字节从尾部返回 start 下标（不超 maxBytes，且不切断代理对）。 */
function tailStartByBytes(text: string, maxBytes: number): number {
	let bytes = 0;
	let index = text.length;
	while (index > 0) {
		let width = 1;
		let size = 0;
		const low = text.charCodeAt(index - 1);
		if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
			const high = text.charCodeAt(index - 2);
			if (high >= 0xd800 && high <= 0xdbff) {
				width = 2;
				size = 4;
			}
		}
		if (size === 0) size = low < 0x80 ? 1 : low < 0x800 ? 2 : 3;
		if (bytes + size > maxBytes) break;
		bytes += size;
		index -= width;
	}
	return index;
}


/** 数行数但**不** split 成数组：`split("\n")` 会为每行建子串（50KB 输出每帧白跑一趟 O(n) 分配），
 * 这里只数换行符，O(n) 扫描、零数组分配。空串返回 0。 */
export function countTextLines(text: string): number {
	if (text === "") return 0;
	let lines = 1;
	for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines += 1;
	return lines;
}

