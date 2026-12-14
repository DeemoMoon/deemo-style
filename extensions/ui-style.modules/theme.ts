/**
 * 主题层：功能开关、配色 / 图标 / 对齐常量、颜色基元。
 *
 * 共享层的第一块（无本地依赖，其它模块都只从它取"视觉原料"）。补丁机制不在
 * 这里，在 `prototype-patch.ts`；扫光与节拍在 `motion.ts`；也没有聚合层，消费者直接 import 本文件。
 */

import { visibleWidth } from "@earendil-works/pi-tui";

// ---- 一、功能开关 ------------------------------------------------------------

/** 想临时停用某个功能块，把对应项改成 false（或注释掉）即可。 */
export const FEATURES = {
	/** 助手消息样式（\uE22C 缩进 / 去背景 / 思考块折叠预览）。 */
	assistantStyle: true,
	/** 用户消息样式（黄色加粗 + \uE370 图标 + 左移一列）。 */
	userMessage: true,
	/** 主题调色板注入：把统一色板写进 pi `Theme` 的 token（独立开关，与用户消息样式解耦）。 */
	themePalette: true,
	/** 助手/用户消息的三级及更深标题改写成 ▸ 前缀，绕开 pi 原样保留 "###" 的规则。 */
	headingRewrite: true,
	/** 圆角输入框与输入符号。 */
	roundedEditor: true,
	/** 输入框上方信息条。 */
	infoBar: true,
	/** 输入框下方状态栏。 */
	statusline: true,
	/** 状态栏第二行（原第三行已并入）目录后面追加技能计数 `Skill(已载/启用/总)`（不再逐名铺开）。 */
	statuslineSkills: true,
	/** 启动页资源清单。 */
	startupHeader: true,
	/** 技能调用横幅样式。 */
	skillBanner: true,
	/** `!` 内联命令的圆角边框（内置工具族色；`!!` 用唯一灰）。 */
	bashExecBox: true,
	/** bash/codemode/read/write/edit/grep/find/ls/powershell 工具面板。 */
	toolPanels: true,
	/** subagent 工具面板（单个/并行/链式统一视觉）。 */
	subagentPanel: true,
	/** 压缩摘要 / 分支摘要块（统一视觉 + 压缩中指示）。 */
	summaryBlocks: true,
	/** 整轮结束后把视口带回回复开头（长回复 + 原来在跟随时）。 */
	jumpToReplyStart: true,
	/** 运行中块的标题扫光（图标 + 工具名 / 思考中 / `!` 短命令）。 */
	shimmerTitle: true,
	/** 上下文占用面板（`/context` 命令）：占用网格 + 7 类汇总 + 明细。 */
	contextPanel: true,
	/** 技能、扩展与 MCP 面板（`alt+r`，只注册快捷键）。 */
	resourcesPanel: true,
	/** 会话信息面板（`alt+i`，只注册快捷键，不注册 /info）：模型/思考/名称 + 时间/分支/目录 + Token/缓存/费用。 */
	sessionInfoPanel: true,
	/** 历史问答视图（`alt+h` / `/history`）：只读浮层，只显示「问题 + 回复正文」。 */
	historyPanel: true,
	/** `/` 命令菜单的中文描述（只换描述文字，不动命令名与执行结果）。 */
	commandLabels: true,
	/** 兼容性自检面板（`alt+c`）：逐条探测 pi 内部零件还在不在。 */
	compatCheck: true,
} as const;

// ---- 二、共享常量（对齐系统 / 配色 / 图标 / 预览宽度） ----------------------

export type Rgb = readonly [number, number, number];

/**
 * 前景色 SGR：发给终端的是 `ESC[38;2;R;G;B m`（**十进制**三个通道）。
 *
 * 代码里的颜色一律写成 `[r, g, b]` 元组（`mixRgb()` / `fg24()` / 色板都吃这个形状）；
 * 文档/聊天里为了方便会写成十六进制 `#RRGGBB`，两者是同一个颜色的两种写法，
 * `0x81` = 129 这种逐通道对应关系，但**代码里别混用**：十六进制要先 parseInt 拆成
 * 三个通道，多一层转换 + 少了类型检查。
 */
export const sgr = (rgb: Rgb): string => `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
/** 用 24-bit 前景色渲染一段文字。 */
export const fg24 = (rgb: Rgb, text: string): string => `${sgr(rgb)}${text}\x1b[39m`;

// ---- 颜色基元：混合 / 逐字符着色 -------------------------------------------
//
// 扫光（motion.ts）与输入框呼吸文案（editor.ts）共用这两个原语，所以留在主题层。

/** 两个颜色按 t（0~1）线性混合。 */
export function mixRgb(from: Rgb, to: Rgb, t: number): Rgb {
	const clamped = Math.max(0, Math.min(1, t));
	return [
		Math.round(from[0] + (to[0] - from[0]) * clamped),
		Math.round(from[1] + (to[1] - from[1]) * clamped),
		Math.round(from[2] + (to[2] - from[2]) * clamped),
	];
}

/**
 * 逐字符着色：`colorAt` 返回该字符的 SGR 前缀，返回连续字符串。
 *
 * 标题扫光与输入框呼吸文案都是“每个字符取一个颜色再拼起来”，抽在这里，
 * 两边只保留各自的波形/配色函数。
 */
export function perCharGradient(
	chars: readonly string[],
	colorAt: (index: number, char: string) => string,
): string {
	let out = "";
	for (let index = 0; index < chars.length; index++) {
		const char = chars[index]!;
		out += `${colorAt(index, char)}${char}`;
	}
	return out;
}

// ---- 对齐系统（全文件唯一出处） -------------------------------------------
//
// 屏幕上只有两套左边缘，其余缩进/内边距全部由下面两个数字派生，改一处即全局一致：
//
//   消息族（用户消息 / 助手正文）：图标占第 0 列 + 1 个空格，正文悬挂缩进到
//     第 MESSAGE_ICON_WIDTH 列；
//   块族（思考块 / 工具面板 / 技能横幅 / `!` 命令框 / 信息条 / 状态栏 / 输入符号）：
//     统一从第 BLOCK_INDENT_WIDTH 列开始，正好落在消息族图标右侧一列。
//
// 两族唯一的纽带就是「块族首列 = 消息族图标右侧」这句话；下面的 GUTTER /
// UI_INDENT / CHROME_PAD / USER_PAD_SHIFT / PROMPT_WIDTH 都是派生值，不要单独改。

/** 消息族：图标 + 其后 1 个空格的宽度（用户 \uE370 与助手 \uE22C 共用）。 */
const MESSAGE_ICON_WIDTH = 2;
/** 块族：统一左缩进列数（= 消息族图标右侧一列）。 */
const BLOCK_INDENT_WIDTH = 1;

/** pi 的 Markdown / Text 默认左内边距（outputPad）：用户消息靠减掉它左移。 */
export const PI_OUTPUT_PAD = 1;

/** 助手正文 / 用户消息正文的悬挂缩进 = 图标 + 空格。 */
export const GUTTER = MESSAGE_ICON_WIDTH;
/** 块族缩进字符串。 */
export const UI_INDENT_WIDTH = BLOCK_INDENT_WIDTH;
export const UI_INDENT = " ".repeat(BLOCK_INDENT_WIDTH);

/** 信息条 / 状态栏缩进：与输入框内的输入符号同列，即块族首列。 */
export const CHROME_LEFT_PAD = BLOCK_INDENT_WIDTH;
export const CHROME_PAD = " ".repeat(BLOCK_INDENT_WIDTH);

export const BOLD_ON = "\x1b[1m";
export const BOLD_OFF = "\x1b[22m";
export const RESET_FG = "\x1b[39m";

/** 工具面板与各处状态色（24-bit）。 */
export const ACCENT_BLUE: Rgb = [95, 135, 215]; // bash / powershell / 技能横幅
export const ACCENT_CYAN: Rgb = [95, 215, 215]; // read / web（都是"读外部内容"）
export const ACCENT_GREEN: Rgb = [95, 191, 127]; // write / ls / `!` 命令框
export const ACCENT_VIOLET: Rgb = [177, 142, 250]; // edit / grep / find
/** 状态档位色（旧：diff / 错误 / 警告；新票逐步换到 PALETTE_*）。 */
export const OK_GREEN: Rgb = [63, 185, 80];
export const WARN_YELLOW: Rgb = [227, 179, 65];
export const BAD_RED: Rgb = [248, 81, 73];

/**
 * 思考档位边框的三色：**只服务输入框圆角边框**，与状态三色（`PALETTE_OK/WARN/BAD`）无关。
 *
 * 青 = 低档（minimal/low）、黄 = 中档（medium/high）、红 = 高档（xhigh/max）；档位文字不上色，
 * 只有边框按档位取这三色（见 `levels.ts` 的 `thinkingBorderRgb()`）。**值保持不变**，
 * 不要再拿去当状态色（上下文/速度/缓存另用统一色板）。
 */
export const THINKING_BORDER_CYAN: Rgb = [99, 187, 208];
export const THINKING_BORDER_YELLOW: Rgb = [227, 179, 65];
export const THINKING_BORDER_RED: Rgb = [240, 63, 36];
/** 预览内容 / 分隔符的暗灰。 */
export const MUTED = "\x1b[38;2;128;128;128m";
/** 更暗一档的灰：未占用格子 / `!!` 边框。 */
export const DIM_GRAY_RGB: Rgb = [110, 110, 110];
export const DIM_GRAY = sgr(DIM_GRAY_RGB);
/** 天青（命令菜单 `→` 选中箭头）。Rgb 原值只在本文件用来做 `sgr()`，不对外导出。 */
const SKY_BLUE_RGB: Rgb = [125, 211, 252];
export const SKY_BLUE = sgr(SKY_BLUE_RGB);
/** 思考块的淡黄色（扫光要 Rgb 原值，SGR 交给 sgr() 生成，别写成两份常量）。 */
export const THINKING_YELLOW_RGB: Rgb = [240, 216, 130];
/** pi logo 的珊瑚色（输入符号 ❯）。 */
export const CORAL = "\x1b[38;2;228;138;122m";

/**
 * 胭脂红：历史问答视图的分区线专用。
 *
 * 深色背景用亮一档（#E23E57），浅色背景用深一档（#A62639）——同一色相，
 * 换主题只换亮度，保证在白底上不至于糊掉。Rgb 原值只在本文件里交给 `sgr()`。
 */
const CARMINE_ON_DARK_RGB: Rgb = [226, 62, 87];
const CARMINE_ON_LIGHT_RGB: Rgb = [166, 38, 57];
export const CARMINE_DARK = sgr(CARMINE_ON_DARK_RGB);
export const CARMINE_LIGHT = sgr(CARMINE_ON_LIGHT_RGB);

// ---- 统一色板（新语义；全部 Rgb 元组，供各票接线） ---------------------
//
// 与上面的「旧工具色 / 旧状态色 / 旧灰阶」并存：旧常量一律保留、调用点不改，
// 新色板是后续把颜色收敛成「唯一灰 + 身份色 + 状态三色 + 类别色」的唯一来源。
// 值见 `.scratch/ui-consistency/spec.md`（文档写十六进制，代码写 Rgb）。
//
// ⚠ 色板是「唯一灰 + 身份色 + 状态三色 + 类别色」的唯一来源；注入见 `theme-palette.ts`，
// 由 `FEATURES.themePalette` 独立开关接线（与用户消息样式解耦）。

/** 唯一灰：次要文字 / 提示 / 边框 / 只读工具 / 禁用项；`muted` 与 `dim` token 都映射到它。 */
export const PALETTE_MUTED: Rgb = [178, 187, 206];
/** 主色：助手图标 / 面板焦点·标题 / Markdown 链接与行内代码 / `/` 输入符号。 */
export const PALETTE_ACCENT: Rgb = [47, 144, 185];
/** 用户身份色：用户消息 / `❯` 输入符号。 */
export const PALETTE_USER: Rgb = [235, 177, 13];
/** 状态三色：成功 / 警告 / 错误（diff、错误、阈值、速度、缓存、技能已载…）。 */
export const PALETTE_OK: Rgb = [150, 194, 78];
export const PALETTE_WARN: Rgb = [240, 148, 93];
export const PALETTE_BAD: Rgb = [240, 90, 70];
/** 思考块标题色（正文用唯一灰斜体）。 */
export const PALETTE_THINK: Rgb = [244, 206, 105];
/** 内置工具族（read/write/edit/grep/find/ls/bash/powershell、`!`）。 */
export const PALETTE_TOOL_CORE: Rgb = [186, 207, 101];
/** 注册工具族（web / codemode / MCP / 未知工具 / 子代理）。 */
export const PALETTE_TOOL_REGISTERED: Rgb = [34, 162, 195];
/** 摘要族（压缩摘要 / 分支摘要 / 技能横幅）。 */
export const PALETTE_SUMMARY: Rgb = [173, 101, 152];

// ---- 装饰 / 图表色（上收到主题层；值保持原样，不算语义色） -------------------
//
// 这些颜色只服务品牌 / 辨识，不承载「颜色 = 含义」。原先散落在 startup-view、
// motion、editor、context-breakdown 各写一份私有常量，这里统一收口、值分毫不动。

/** 启动页暖金色（logo 边框 / 标题 / 版本号；原 startup-view.ts 的 GOLD）。 */
export const STARTUP_GOLD_RGB: Rgb = [234, 182, 93];
/** 启动页 logo 的蓝色（前景与背景同色；原 startup-view.ts 的 LOGO_BLUE/BG）。 */
export const STARTUP_LOGO_BLUE_RGB: Rgb = [79, 142, 179];
/** 标题扫光的最高光色（原 motion.ts 的 SHIMMER_HIGHLIGHT）。 */
export const SHIMMER_HIGHLIGHT_RGB: Rgb = [255, 255, 255];
/** 输入框呼吸的两极：亮黄 ↔ 暗紫（原 editor.ts 的 BREATH_YELLOW/PURPLE）。 */
export const BREATH_YELLOW_RGB: Rgb = [255, 214, 64];
export const BREATH_PURPLE_RGB: Rgb = [96, 62, 156];
/** `/context` 占用网格 12 个分项的分类色（原 context-breakdown.ts，键与值都不变）。 */
export const CONTEXT_CHART_COLORS = {
	system: [129, 129, 207],
	tools: [129, 207, 207],
	project: [168, 207, 129],
	skills: [168, 129, 207],
	extensions: [207, 129, 207],
	images: [207, 129, 168],
	user: [207, 168, 129],
	assistant: [129, 168, 207],
	thinking: [207, 207, 129],
	toolCall: [129, 207, 168],
	toolResult: [129, 207, 129],
	other: [138, 138, 138],
} as const;

/** 组装「信息条 / 状态栏」那种整行：统一缩进 + 整行加粗（两处共用）。 */
export function chromeLine(content: string): string {
	return `${CHROME_PAD}${BOLD_ON}${content}${BOLD_OFF}`;
}

/** Nerd Font 图标（宽度均为 1 列；图标 + 空格 = 2 列，与缩进计算配套）。 */
export const ICON_BASH = "\uF489";
export const ICON_READ = "\uDB80\uDE1E"; // Plane 15，代理对
export const ICON_WRITE = "\uEE3C";
export const ICON_EDIT = "\uDB83\uDDC9"; // Plane 15，代理对
export const ICON_SEARCH = "\uEBC4"; // grep/find/powershell/ls/`!` 命令
export const ICON_WEB = "\uDB81\uDF0F"; // Plane 15，代理对：web_search/web_fetch
export const ICON_CLOCK = "\uE382"; // 各面板与思考块的耗时
export const ICON_THINKING = "\uEC59"; // 思考块
export const ICON_SKILL = "\uE947"; // 技能横幅
export const ICON_USER_MESSAGE = "\uE370"; // 用户消息（与助手同列的对齐图标）
export const ICON_ASSISTANT_MESSAGE = "\uE22C"; // 助手消息

/** 工具面板折叠预览行数。 */
export const PANEL_PREVIEW_LINES = 3;
/** `!` 命令框折叠预览行数（与 pi 原行为一致）。 */
export const EXEC_PREVIEW_LINES = 20;
/** 技能横幅折叠预览行数。 */
export const SKILL_PREVIEW_LINES = 3;
/**
 * 折叠预览的 ⎿ 连接符（工具面板 / 思考块 / 技能横幅共用；ls 框无连接符）：
 * 块缩进之后空 2 列接 ⎿，⎿ 之后再空 2 列接正文，因此正文可用宽度 =
 * 区域宽度 - PREVIEW_CONNECTOR_WIDTH。
 */
const PREVIEW_CONNECTOR_LEAD = "  ";
export const PREVIEW_CONNECTOR_GAP = "  ";
/** 连接符占用的总列数（前导空格 + ⎿ + 后置空格）。 */
export const PREVIEW_CONNECTOR_WIDTH = PREVIEW_CONNECTOR_LEAD.length + 1 + PREVIEW_CONNECTOR_GAP.length;

/**
 * 块正文可用宽度 = 宽 - 块缩进 - nest 缩进 - `⎿` 连接符 - hang（续行前缀多缩进）- extra。
 *
 * 全项目唯一出处（三.1）：以前 `width - UI_INDENT_WIDTH - nest - PREVIEW_CONNECTOR_WIDTH`
 * 在 tail/panels/subagent-block/summary-blocks 各写一遍、还漂移过。改宽度口径只改这里。
 */
export function contentWidthOf(
	width: number,
	opts: { nest?: string; hang?: number; extra?: number } = {},
): number {
	const nestWidth = opts.nest ? visibleWidth(opts.nest) : 0;
	return Math.max(
		1,
		width - UI_INDENT_WIDTH - nestWidth - PREVIEW_CONNECTOR_WIDTH - (opts.hang ?? 0) - (opts.extra ?? 0),
	);
}
export const PREVIEW_CONNECTOR_FIRST = `${PREVIEW_CONNECTOR_LEAD}⎿${PREVIEW_CONNECTOR_GAP}`;
export const PREVIEW_CONNECTOR_REST = " ".repeat(PREVIEW_CONNECTOR_WIDTH);


export interface ThemeLike {
	fg(token: string, text: string): string;
}

/**
 * 文件系统路径是否大小写不敏感（Windows / macOS）。
 * 统一出处：path-text.ts 的 home 缩写与 resource-scan.ts 的路径归一都用它，避免两份 drift。
 */
export const CASE_INSENSITIVE_FS = process.platform === "win32" || process.platform === "darwin";
