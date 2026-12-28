/**
 * ANSI / 控制字符层：把终端控制序列从文本里剥干净，并判断剥离后还剩什么。
 *
 * 这一族是**纯字符串处理、零外部依赖**，与文本格式化、折叠预览、动画节拍无关，
 * 所以单独成块。
 *
 * 口径：
 *   - `stripAnsi` 只剥 ESC 序列，其余原样（用于测量显示宽度前的清理）；
 *   - `cleanText` 在剥 ANSI 之后归一换行、把制表符展开成 4 空格、删掉除换行/制表
 *     之外的 C0 控制字符（用于把工具输出变成可显示文本）；
 *   - `hasVisibleText` 看的是**剥掉 ANSI 之后**还有没有非空白字符（判断空行用）；
 *   - `stripBackgroundSgr` 只剥**背景色参数**（保留前景/OSC/可见宽度），给「永远
 *     无背景」的消息在显示层兜底。
 */

/**
 * ANSI 转义序列的**正则源码片段**（不含标志位，可拼进更大的表达式）。
 * 全仓只此一份定义：`stripAnsi` 的全局匹配、行首前缀识别都从这里拼。
 */
const OSC_CSI_SOURCE =
	"\\x1b\\][^\\x07\\x1b]*(?:\\x07|\\x1b\\\\)|\\x1b\\[[0-9;?]*[ -/]*[@-~]";
/** 再加上单字符转义（ESC + 单字节），只用于 `stripAnsi`。 */
const ANSI_SEQUENCE = new RegExp(`${OSC_CSI_SOURCE}|\\x1b[@-_]`, "g");
/** 行首连续的一串 OSC/CSI 序列（保留控制序列，只处理其后的空格）。 */
export const LEADING_ANSI_SOURCE = `(?:(?:${OSC_CSI_SOURCE})*)`;
/** 单个 SGR 颜色/属性序列的正则源码片段（拼新正则用，字符串常量无 lastIndex 状态）。 */
export const SGR_SEQUENCE_SOURCE = "\\x1b\\[[0-9;]*m";
/** 行首的 OSC/CSI 控制序列（模块级常量：map 回调里每行都会用到）。 */
export const LEADING_CONTROL = new RegExp(`^${LEADING_ANSI_SOURCE}`);
/** 行首连续空格的匹配。 */
export const LEADING_SPACES = /^ +/;
/** 除换行/制表符外的 C0 控制字符。 */
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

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

/** SGR 序列（ESC [ 数字/分号参数 m）。 */
const SGR_SEQUENCE = /\x1b\[([0-9;]*)m/g;

/**
 * 背景色"可能存在于这一行"的廉价判据。
 *
 * 助手消息里基本没有背景色，而 `SGR_SEQUENCE.replace(回调)` 要逐段解析参数，
 * 500 行带彩码的代码实测 ~6.7ms/帧。先用一条正则扫一遍：命中才进回调。
 * （误命中只是"多解析一行"，代价可忽略。）
 */
const BACKGROUND_HINT = /[\x1b\[;](?:4[0-7]|10[0-7]|48|49)(?![0-9])/;

/**
 * 去掉整行里所有背景色参数（40-47、100-107、48;5;n、48;2;r;g;b），
 * 其余参数（49 重置、前景色、加粗等）原样保留；背景参数与前景参数
 * 混在同一条 SGR 里时也能正确剥离。整条序列只剩背景参数时整条删除。
 *
 * 只动 SGR：OSC（如 OSC 133 zone 标记）与可见宽度都不受影响。
 */
export function stripBackgroundSgr(line: string): string {
	// 没有背景候选就直接返回，省掉整行解析
	if (!BACKGROUND_HINT.test(line)) return line;
	return line.replace(SGR_SEQUENCE, (sequence: string, params: string): string => {
		if (params === "") return sequence; // ESC[m 等价于重置，保留
		const parts = params.split(";");
		const kept: string[] = [];
		let changed = false;
		for (let i = 0; i < parts.length; ) {
			const part = parts[i] ?? "";
			const code = part === "" ? Number.NaN : Number(part);
			if (code === 38 || code === 48) {
				// 扩展颜色：38;5;n / 38;2;r;g;b（48 同理），参数必须整组消费。
				// mode 缺失/未知时无法判断后续参数归谁，保守起见把剩余参数原样保留、
				// 不再继续解释（否则后续的 41 之类会被误当成新的背景参数删掉）。
				const mode = parts[i + 1];
				if (mode !== "5" && mode !== "2") {
					// 未知 mode：无法判断后续参数归谁，整段原样保留（38/48 都一样）。
					// 以前 48 会直接丢弃尾部，连带把后面的前景参数也丢了。
					kept.push(...parts.slice(i));
					break;
				}
				const take = mode === "5" ? 3 : 5;
				const consumed = parts.slice(i, i + take);
				if (code === 48) changed = true;
				else kept.push(...consumed);
				i += consumed.length;
				continue;
			}
			if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) {
				changed = true;
				i++;
				continue;
			}
			kept.push(part);
			i++;
		}
		if (!changed) return sequence;
		return kept.length === 0 ? "" : `\x1b[${kept.join(";")}m`;
	});
}

/** 去掉 UTF-8 BOM（readFile 不剥；JSON.parse 与 diff 都容不下 BOM）。 */
export function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}