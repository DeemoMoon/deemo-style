/**
 * ANSI / 控制字符层：把终端控制序列从文本里剥干净，并判断剥离后还剩什么。
 *
 * 这一族是**纯字符串处理、零外部依赖**，与文本格式化、折叠预览、动画节拍无关，
 * 所以单独成块（候选项见 `.scratch/architecture-deepening/issues/02`）。
 *
 * 口径：
 *   - `stripAnsi` 只剥 ESC 序列，其余原样（用于测量显示宽度前的清理）；
 *   - `cleanText` 在剥 ANSI 之后归一换行、把制表符展开成 4 空格、删掉除换行/制表
 *     之外的 C0 控制字符（用于把工具输出变成可显示文本）；
 *   - `hasVisibleText` 看的是**剥掉 ANSI 之后**还有没有非空白字符（判断空行用）。
 */

/**
 * ANSI 转义序列的**正则源码片段**（不含标志位，可拼进更大的表达式）。
 * 全仓只此一份定义：`stripAnsi` 的全局匹配、行首前缀识别都从这里拼。
 */
export const OSC_CSI_SOURCE =
	"\\x1b\\][^\\x07\\x1b]*(?:\\x07|\\x1b\\\\)|\\x1b\\[[0-9;?]*[ -/]*[@-~]";
/** 再加上单字符转义（ESC + 单字节），只用于 `stripAnsi`。 */
export const ANSI_SEQUENCE = new RegExp(`${OSC_CSI_SOURCE}|\\x1b[@-_]`, "g");
/** 行首连续的一串 OSC/CSI 序列（保留控制序列，只处理其后的空格）。 */
export const LEADING_ANSI_SOURCE = `(?:(?:${OSC_CSI_SOURCE})*)`;
/** 行首的 OSC/CSI 控制序列（模块级常量：map 回调里每行都会用到）。 */
export const LEADING_CONTROL = new RegExp(`^${LEADING_ANSI_SOURCE}`);
/** 行首连续空格的匹配。 */
export const LEADING_SPACES = /^ +/;
/** 除换行/制表符外的 C0 控制字符。 */
export const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export function stripAnsi(text: string): string {
	return text.replace(ANSI_SEQUENCE, "");
}

export function cleanText(text: string): string {
	return stripAnsi(text)
		.replace(/\r\n?/g, "\n")
		.replace(/\t/g, "    ")
		.replace(CONTROL_CHARS, "");
}

/** 去掉 ANSI 后是否还有可见字符（判断空行用）。 */
export function hasVisibleText(line: string): boolean {
	return /\S/.test(line.replace(ANSI_SEQUENCE, ""));
}

/** 去掉 UTF-8 BOM（readFile 不剥；JSON.parse 与 diff 都容不下 BOM）。 */
export function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}