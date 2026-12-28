/**
 * 会话名单行编辑的共享纯函数（状态栏与信息面板共用）。
 *
 * cursor 对外统一为 UTF-16 码元索引（与 Pi 输入 / 字符串下标口径一致）；内部按码点处理，
 * 不拆 emoji 代理对。信息面板的渲染光标按码点计数，调用前后自行换算。
 */

import { decodePrintableKey, matchesKey } from "@earendil-works/pi-tui";
import { stripAnsi } from "./ansi.ts";

/** 过滤输入/粘贴文本：剥 ANSI、换行压成空格、去 C0 控制字符（会话名为单行，防 SGR 注入）。 */
export function filterSessionNameInput(raw: string): string {
	return stripAnsi(raw)
		.replace(/\r\n?|\n/gu, " ")
		.replace(/\t/gu, " ")
		.replace(/[\x00-\x1f\x7f]/gu, "");
}

export type SessionDraftAction = "stay" | "commit" | "cancel";

/** 草稿状态机：cursor 为 UTF-16 码元索引；内部按码点处理，不拆 emoji 代理对。 */
export function stepSessionDraft(
	draft: string,
	cursor: number,
	data: string,
): { draft: string; cursor: number; action: SessionDraftAction } {
	if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) return { draft, cursor, action: "cancel" };
	if (matchesKey(data, "enter")) return { draft, cursor, action: "commit" };

	const cp = Array.from(draft);
	const pos = Math.max(0, Math.min(cp.length, Array.from(draft.slice(0, Math.max(0, cursor))).length));
	const toU16 = (nextCp: string[], nextPos: number): { draft: string; cursor: number; action: SessionDraftAction } => ({
		draft: nextCp.join(""),
		cursor: nextCp.slice(0, nextPos).join("").length,
		action: "stay",
	});
	const insert = (text: string) => {
		const clean = filterSessionNameInput(text);
		if (!clean) return { draft, cursor, action: "stay" as const };
		const add = Array.from(clean);
		const next = [...cp.slice(0, pos), ...add, ...cp.slice(pos)];
		return toU16(next, pos + add.length);
	};

	if (matchesKey(data, "backspace")) {
		if (pos === 0) return { draft, cursor, action: "stay" };
		return toU16([...cp.slice(0, pos - 1), ...cp.slice(pos)], pos - 1);
	}
	if (matchesKey(data, "delete")) {
		if (pos >= cp.length) return { draft, cursor, action: "stay" };
		return toU16([...cp.slice(0, pos), ...cp.slice(pos + 1)], pos);
	}
	if (matchesKey(data, "left")) return toU16(cp, Math.max(0, pos - 1));
	if (matchesKey(data, "right")) return toU16(cp, Math.min(cp.length, pos + 1));
	if (matchesKey(data, "home") || matchesKey(data, "ctrl+a")) return toU16(cp, 0);
	if (matchesKey(data, "end") || matchesKey(data, "ctrl+e")) return toU16(cp, cp.length);
	if (data.startsWith("\x1b[200~") && data.endsWith("\x1b[201~")) {
		return insert(data.slice(6, -6));
	}
	const printable = decodePrintableKey(data);
	if (printable !== undefined) return insert(printable);
	if (!data.startsWith("\x1b") && data.length > 0 && !/[\x00-\x1f\x7f]/u.test(data)) return insert(data);
	return { draft, cursor, action: "stay" };
}
