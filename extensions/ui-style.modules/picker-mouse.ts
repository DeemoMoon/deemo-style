/** 只观察 Pi 的终端输入，不拦截；不把粘贴内容解释成鼠标操作。 */
import type { OverlayBounds } from "@earendil-works/pi-tui";

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

function outsidePress(button: number, x: number, y: number, rect?: OverlayBounds): boolean {
	// 仅允许左键及 Shift/Alt/Ctrl 修饰，不接受滚轮、移动、附加键或无效坐标。
	return !!rect && button >= 0 && button <= 28 && !(button & 3) && x >= 0 && y >= 0 &&
		(x < rect.col || x >= rect.col + rect.width || y < rect.row || y >= rect.row + rect.height);
}

/** carry 只保留不完整的鼠标序列，或粘贴中标志与结束符的前缀，不保留粘贴正文。 */
export function scanOutsideLeftPresses(
	carry: string,
	chunk: string,
	rect: OverlayBounds | undefined,
): { outsidePress: boolean; carry: string } {
	const s = carry + chunk;
	let outside = false;
	let i = 0;
	while ((i = s.indexOf("\x1b", i)) !== -1) {
		if (s.startsWith(PASTE_START, i)) {
			const end = s.indexOf(PASTE_END, i + PASTE_START.length);
			if (end < 0) {
				const tail = s.slice(Math.max(i + PASTE_START.length, s.length - PASTE_END.length + 1));
				const suffix = tail.includes("\x1b") ? tail.slice(tail.lastIndexOf("\x1b")) : "";
				return { outsidePress: outside, carry: PASTE_START + (PASTE_END.startsWith(suffix) ? suffix : "") };
			}
			i = end + PASTE_END.length;
			continue;
		}
		if (s.startsWith("\x1b[M", i)) {
			if (i + 6 > s.length) break;
			outside ||= outsidePress(s.charCodeAt(i + 3) - 32, s.charCodeAt(i + 4) - 33, s.charCodeAt(i + 5) - 33, rect);
			i += 6;
			continue;
		}
		const part = s.slice(i, i + 64);
		if (PASTE_START.startsWith(part) || /^\x1b\[<?[0-9;]*$/u.test(part) && part.length < 64) break;
		const match = /^\x1b\[<(\d+);(\d+);(\d+)M/u.exec(part);
		if (match) outside ||= outsidePress(Number(match[1]), Number(match[2]) - 1, Number(match[3]) - 1, rect);
		i += match?.[0].length ?? 1;
	}
	return { outsidePress: outside, carry: i < 0 ? "" : s.slice(i) };
}

/** 使用和 Pi 一致的 UTF-8 字符串；只在浮层存活期间订阅，由挂载方统一摘除。 */
export function watchOutsideLeftClick(opts: {
	getRect: () => OverlayBounds | undefined;
	onOutsideClick: () => void;
	stdinTarget?: Pick<NodeJS.EventEmitter, "prependListener" | "removeListener">;
}): () => void {
	const target = opts.stdinTarget ?? process.stdin;
	if (!target?.prependListener || !target.removeListener) return () => {};
	let carry = "";
	const handler = (data: Buffer | string) => {
		const chunk = typeof data === "string" ? data : data.toString("latin1");
		if (!carry && !chunk.includes("\x1b")) return;
		const result = scanOutsideLeftPresses(carry, chunk, opts.getRect());
		carry = result.carry;
		if (result.outsidePress) opts.onOutsideClick();
	};
	target.prependListener("data", handler);
	return () => { target.removeListener("data", handler); };
}
