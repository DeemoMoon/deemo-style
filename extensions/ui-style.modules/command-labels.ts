/**
 * `/` 命令菜单的中文描述（官方扩展点：`ctx.ui.addAutocompleteProvider`）。
 *
 * 只替换菜单里的**描述文字**：命令名、参数提示、执行后的界面与提示仍是 pi 自己的英文。
 * 未收录的名字（模型参数、技能、模板命令）原样放行。
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";

/** 内置命令的中文描述（键是命令名，不含 `/`）。 */
export const COMMAND_LABELS: Readonly<Record<string, string>> = {
	settings: "打开设置菜单",
	model: "选择模型（打开选择器）",
	tree: "浏览会话树（切换分支）",
	thinking: "设置思考档位",
	"scoped-models": "配置 Ctrl+P 循环可用的模型",
	export: "导出会话（默认 HTML，可指定 .html/.jsonl 路径）",
	import: "导入 JSONL 会话（保留原 ID 与工作目录）",
	share: "分享会话（Radius 制品或 GitHub gist）",
	bug: "向 pi 开发者报告问题",
	copy: "复制最后一条助手消息",
	name: "设置会话显示名",
	session: "查看会话信息与统计",
	changelog: "查看更新日志",
	hotkeys: "查看全部快捷键",
	fork: "从之前的用户消息创建分支会话",
	clone: "在当前位置复制当前会话",
	trust: "保存项目信任决定（对后续会话生效）",
	login: "配置提供商认证",
	logout: "移除提供商认证",
	new: "开始新会话",
	compact: "手动压缩当前上下文（可附自定义指令）",
	resume: "恢复另一个会话",
	reload: "重新加载键位、扩展、技能、提示词、主题与上下文文件",
	quit: "退出 pi",
	context: "上下文占用面板（精确细分）",
	history: "回看当前分支的问答（问题 + 回复正文）",
};

/**
 * 菜单项 → 中文描述。
 *
 * 内置项的描述形如 `<hint> — 英文描述`；只留参数提示（语法不翻译），把描述换掉。
 * 键里没有的名字原样返回（技能、模板、模型参数补全等）。
 */
export function localizeCommandItems(
	items: readonly AutocompleteItem[],
	labels: Readonly<Record<string, string>> = COMMAND_LABELS,
): AutocompleteItem[] {
	return items.map((item) => {
		const zh = labels[item.value];
		if (zh === undefined) return item;
		const hint = /^(<[^>]+>) — /.exec(item.description ?? "")?.[1];
		return { ...item, description: hint ? `${hint} — ${zh}` : zh };
	});
}

/** 在 `session_start` 时叠加一层补全器：只改 `/` 菜单里的描述。 */
export function setupCommandLabels(pi: ExtensionAPI): void {
	pi.on("session_start", (_event, ctx: ExtensionContext) => {
		if (typeof ctx.ui.addAutocompleteProvider !== "function") return;
		ctx.ui.addAutocompleteProvider((current) => ({
			async getSuggestions(lines, cursorLine, cursorCol, options) {
				const result = await current.getSuggestions(lines, cursorLine, cursorCol, options);
				if (result === null) return null;
				const beforeCursor = (lines[cursorLine] ?? "").slice(0, cursorCol).trimStart();
				// 只在"正在输入命令名"时替换；带空格的参数补全（如 /model 前缀）原样放行。
				if (!beforeCursor.startsWith("/") || beforeCursor.includes(" ")) return result;
				return { ...result, items: localizeCommandItems(result.items) };
			},
			applyCompletion: (lines, cursorLine, cursorCol, item, prefix) =>
				current.applyCompletion(lines, cursorLine, cursorCol, item, prefix),
			shouldTriggerFileCompletion: (lines, cursorLine, cursorCol) =>
				current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true,
		}));
	});
}
