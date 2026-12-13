/**
 * 主题取色 + Markdown 主题拼装（共享层，弹窗正文共用）
 *
 * 为什么单独成模块：`theme.ts` 是"视觉原料"（开关/配色/图标/对齐），不 import pi 的
 * 值；而把一份 pi `Theme` 拼成 `MarkdownTheme` 是"渲染适配"，还要兜住测试桩缺方法、
 * 以及语法高亮未初始化时抛错。它被 `subagent-result-overlay.ts` 与 `history-view.ts`
 * 共用，所以放在两者之上、不依赖任何业务模块。
 */

import { highlightCode, type Theme } from "@earendil-works/pi-coding-agent";
import type { MarkdownTheme } from "@earendil-works/pi-tui";

/** `theme.fg` 的可选调用版（单测桩里可能没有这个方法）。 */
export function fgToken(theme: Theme, token: string, text: string): string {
	const fg = theme.fg as unknown as ((token: string, text: string) => string) | undefined;
	return typeof fg === "function" ? (fg.call(theme, token, text) ?? text) : text;
}

/**
 * 用调用方手里那份 pi Theme 拼出 MarkdownTheme。
 *
 * 不用全局的 `getMarkdownTheme()`：那个依赖模块级 `theme` 变量（未 init 时会抛），
 * 而调用方已经拿到了 Theme 实例。token 名与 pi 的助手消息渲染完全一致
 * （mdHeading/mdCode/mdListBullet…），所以弹窗里的 markdown 观感与正文一致。
 * 单测桩 theme 只有 `fg`，其余方法可能缺失 —— 一律走可选调用。
 */
export function markdownThemeFor(theme: Theme): MarkdownTheme {
	const color = (token: string, text: string): string => fgToken(theme, token, text);
	const style = (name: "bold" | "italic" | "underline" | "strikethrough", text: string): string => {
		const fn = theme[name] as unknown as ((text: string) => string) | undefined;
		return typeof fn === "function" ? (fn.call(theme, text) ?? text) : text;
	};
	return {
		heading: (text) => color("mdHeading", text),
		link: (text) => color("mdLink", text),
		linkUrl: (text) => color("mdLinkUrl", text),
		code: (text) => color("mdCode", text),
		codeBlock: (text) => color("mdCodeBlock", text),
		codeBlockBorder: (text) => color("mdCodeBlockBorder", text),
		quote: (text) => color("mdQuote", text),
		quoteBorder: (text) => color("mdQuoteBorder", text),
		hr: (text) => color("mdHr", text),
		listBullet: (text) => color("mdListBullet", text),
		bold: (text) => style("bold", text),
		italic: (text) => style("italic", text),
		underline: (text) => style("underline", text),
		strikethrough: (text) => style("strikethrough", text),
		// 代码块语法高亮沿用 pi 的实现；测试环境里全局主题可能没 init，
		// 抛错就退回无色原文（宁可没高亮，也不要整个弹窗炸掉）。
		highlightCode: (code, lang) => {
			try {
				const lines = highlightCode(code, lang);
				if (Array.isArray(lines) && lines.length > 0) return lines;
			} catch {
				// 落到下面
			}
			return code.split("\n");
		},
	};
}
