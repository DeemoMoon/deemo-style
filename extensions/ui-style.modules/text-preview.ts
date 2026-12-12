/**
 * 文本预览与取尾：折叠预览（取头 N 行 + 「还有 N 行」）、取尾（字符/字节、按行/
 * SGR 对齐）、换行归一、单复数名词与行数统计。
 *
 * 这一族都是**纯字符串处理**：文本进、行数组或子串出，不碰 pi 状态、不碰缓存。
 * 拆自 `text.ts`（那里还剩下数字格式化、上下文缓存、工具输出与宽度工具）。
 */

import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

/** “还有 N 行”提示的英文名词（单复数）。 */
export function moreLinesNoun(remaining: number): string {
	return remaining === 1 ? "line" : "lines";
}


/**
 * 折叠预览的源：头部源行 + 源行总数。
 *
 * 长文本（思考链、技能说明）只需要前几行就能填满预览，全量 split/join 会把
 * 每帧成本拉成 O(文本长度)；这类调用方用 headLinesOfTexts() 先裁出头部。
 */
interface PreviewSource {
	head: string[];
	/** 源行总数（含尾部空行；数组形式由 collapsePreviewLines 自己裁掉）。 */
	total: number;
}

/**
 * 折叠预览的核心算法（工具面板 / 思考块 / 技能横幅 / ls 框共用）：
 * 逐源行 wrap，收满 previewLines 行即停。
 *
 * 剩余数量按**源行数**计，不精确到视觉行：一旦收满就不再 wrap 后面的行，
 * 折叠态的成本从 O(全部源行)（旧实现全量 wrap 后再 slice）降到 O(前几行)。
 * 被截在中间的那条源行也算未显示；尾部空行不计数，避免“只多一个换行”
 * 也报 N more lines。
 */
export function collapsePreviewLines(
	source: readonly string[] | PreviewSource,
	previewLines: number,
	contentWidth: number,
	style: (line: string) => string,
): { lines: string[]; remaining: number } {
	const isArray = Array.isArray(source);
	let head = isArray ? (source as readonly string[]) : (source as PreviewSource).head;
	let total = isArray ? head.length : (source as PreviewSource).total;

	// 尾部空行不参与计数（也不进预览）。
	// 数组入参可以直接砍 total；PreviewSource 的 head 之外的行数本来就没记，
	// 所以只能边砍 total 边砍 head 里能看见的那部分——够用了（差值是尾部空行）。
	if (isArray) {
		while (total > 0 && !(head[total - 1] ?? "").trim()) total--;
	} else if (head.length >= total) {
		// 同上：head 没覆盖全文时，末尾空行属于文本中间，不能当"文末空行"裁掉
		({ head, total } = trimTrailingBlanks({ head: [...head], total }));
	}

	const lines: string[] = [];
	let remaining = 0;
	for (let i = 0; i < head.length && i < total && remaining === 0; i++) {
		for (const segment of wrapTextWithAnsi(style(head[i] ?? ""), contentWidth)) {
			if (lines.length < previewLines) {
				lines.push(segment);
				continue;
			}
			// 从这条源行起（含它未显示的剩余部分）都算未显示。
			remaining = total - i;
			break;
		}
	}
	return { lines, remaining };
}

/**
 * 取多段文本（段间用一个空行连接）的前 maxLines 条源行，并顺手数出总行数。
 *
 * 只对真正需要参与换行的头部行做 slice：思考链每帧都要出预览，全量 split
 * 再 join 是 O(文本长度) 的重复开销（旧实现每个 token 都把整段思考 join 一次）。
 */
export function headLinesOfTexts(texts: readonly string[], maxLines: number): PreviewSource {
	const head: string[] = [];
	let total = 0;
	const pushLine = (line: string): void => {
		total++;
		if (head.length < maxLines) head.push(line);
	};

	for (let index = 0; index < texts.length; index++) {
		if (index > 0) pushLine("");
		const text = texts[index] ?? "";
		let start = 0;
		while (true) {
			const newline = text.indexOf("\n", start);
			if (newline === -1) {
				// 文本以换行结尾时，末尾的空片段不算一行。
				if (start < text.length) pushLine(text.slice(start));
				break;
			}
			pushLine(text.slice(start, newline));
			start = newline + 1;
		}
	}
	// 尾部空行既不算预览行、也不该算进"还有多少行"。
	// **但 head 被 maxLines 截断时不能裁**：那时 head 末尾的空行是"文本中间的空行"，
	// 裁掉会把 total 一起减少，导致「还有 N 行」少算甚至变成 0（实测 8 行文本
	// 第 5 行是空行时，remaining 会从 4 变成 0）。
	if (head.length < total) return { head, total };
	return trimTrailingBlanks({ head, total });
}

/**
 * 结论的折叠视图：**看头部** N 行（结论通常先说结论，后文是细节）。
 *
 * 返回要显示的行 + 被折叠掉的行数（0 表示全部显示）。
 *
 * 与 `headLinesOfTexts` 同一族（预览取头），所以住在这里；子代理的结论、
 * 压缩摘要的原文窗口都用它——别再各写一份。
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

/**
 * 裁尾部空行：head 之外的行数不可见，只能扣 head 覆盖到的那部分
 * （collapsePreviewLines 与 headLinesOfTexts 共用这一段，别各写一遍）。
 */
function trimTrailingBlanks(source: PreviewSource): PreviewSource {
	const covered = Math.min(source.total, source.head.length);
	let visible = covered;
	while (visible > 0 && !(source.head[visible - 1] ?? "").trim()) visible--;
	const trimmed = covered - visible;
	if (trimmed === 0) return source;
	return { head: source.head.slice(0, visible), total: source.total - trimmed };
}

/** 换行归一（`\r\n` / `\r` → `\n`）。面板、diff 预览、子代理结论都走这一份。 */
export function normalizeNewlines(text: string): string {
	return text.replace(/\r\n?/g, "\n");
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

