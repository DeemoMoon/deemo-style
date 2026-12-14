/**
 * 启动页渲染：logo + 上下文 / 技能 / 扩展清单，以及承载它的 `StartupHeader`。
 *
 * 纯渲染（只吃 `StartupData` + 宽度 + 主题），不读盘、不碰缓存。
 */

import { VERSION } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { BOLD_OFF, BOLD_ON, RESET_FG, sgr, STARTUP_CORAL_RGB, STARTUP_GOLD_RGB, STARTUP_LOGO_BLUE_RGB } from "./theme.ts";
import type { ThemeLike } from "./theme.ts";
import { shortenHome } from "./path-text.ts";
import {
	shortenTail,
} from "./text-preview.ts";
import { CachedView } from "./tail.ts";
import type { StartupData } from "./resource-scan.ts";

// ---- 常量与数据结构 --------------------------------------------------------

/** 启动页暖金色（值上收到 theme.ts 的装饰色区，这里只负责转成 SGR）。 */
const GOLD = sgr(STARTUP_GOLD_RGB);
/** pi 默认 logo 的珊瑚色（值上收到 theme.ts 的装饰色区 `STARTUP_CORAL_RGB`）。 */
const LOGO_CORAL = sgr(STARTUP_CORAL_RGB);
const LOGO_BLUE = sgr(STARTUP_LOGO_BLUE_RGB);
const LOGO_BLUE_BG = `\x1b[48;2;${STARTUP_LOGO_BLUE_RGB[0]};${STARTUP_LOGO_BLUE_RGB[1]};${STARTUP_LOGO_BLUE_RGB[2]}m`;
/** logo 的黄色就是 GOLD，不再写第二份同值常量。 */
const LOGO_YELLOW = GOLD;
const RESET = "\x1b[0m";

/** 默认的两行 logo：第一行珊瑚色 + 蓝色背景，第二行蓝/黄。 */
const LOGO_TOP = `${LOGO_CORAL}${LOGO_BLUE_BG}▀${RESET}${LOGO_CORAL}▀█${RESET} `;
const LOGO_BOTTOM = `${LOGO_BLUE}█▀${RESET} ${LOGO_YELLOW}█${RESET}`;
const LOGO_GAP = "  ";

/** 第一行快捷键提示与第二行说明文字。 */
const HINT_TEXT =
	"按Esc中断任务 · ctrl + c 退出程序 · / 调出命令菜单 · !bash 执行bash指令";
const TIP_TEXT =
	"Pi可以阅读使用手册和说明可以直接进行提问，例如：我能修改你哪些设置？";

/** 三个分区图标（Nerd Font）。 */
const ICON_CONTEXT = "󰆼";
const ICON_SKILLS = "󰒓";
const ICON_EXTENSIONS = "󰐱";

/** 太窄时退化成无边框布局，避免把内容挤出屏幕。 */
const MIN_BOX_WIDTH = 24;
/** 列表项的前缀宽度（"  ╰─ "）。 */
const ITEM_PREFIX_WIDTH = 5;

// ---- 渲染 ------------------------------------------------------------------

/** 给一整行补足到内宽，保证右边框对齐。 */
function boxLine(content: string, innerWidth: number): string {
	let text = content;
	if (visibleWidth(text) > innerWidth) {
		text = truncateToWidth(text, innerWidth, "…");
	}
	const padding = " ".repeat(Math.max(0, innerWidth - visibleWidth(text)));
	return `${GOLD}│${RESET_FG} ${text}${padding} ${GOLD}│${RESET_FG}`;
}

const gold = (text: string): string => `${GOLD}${text}${RESET_FG}`;
const goldBold = (text: string): string => `${GOLD}${BOLD_ON}${text}${BOLD_OFF}${RESET_FG}`;
const colored = (color: string, text: string): string => `${color}${text}${RESET_FG}`;
const coloredBold = (color: string, text: string): string =>
	`${color}${BOLD_ON}${text}${BOLD_OFF}${RESET_FG}`;

function sectionHeading(icon: string, title: string, color: string, innerWidth: number): string {
	return boxLine(`${colored(color, icon)} ${coloredBold(color, title)}`, innerWidth);
}

/**
 * 连续的圆角树状线：首行 ╭─、中间 ├─、末行 ╰─。
 * ╭ 向下连接，╰ 向上连接，因此行与行之间不会断开；每行都有横向分支。
 */
function treePrefix(color: string, index: number, total: number): string {
	const indent = "  ";
	if (total <= 1) return colored(color, `${indent}╰─ `);
	if (index === 0) return colored(color, `${indent}╭─ `);
	if (index === total - 1) return colored(color, `${indent}╰─ `);
	return colored(color, `${indent}├─ `);
}

/** 每个条目独占一行：首项 ╭─、中间 ├─、末项 ╰─，长路径从左侧截断保住文件名。 */
function renderStackedSection(
	icon: string,
	title: string,
	items: string[],
	color: string,
	innerWidth: number,
	format: (item: string, maxWidth: number) => string,
): string[] {
	const lines: string[] = [sectionHeading(icon, title, color, innerWidth)];
	const contentWidth = Math.max(1, innerWidth - ITEM_PREFIX_WIDTH);
	const continuation = colored(color, "  │  ");

	items.forEach((item, itemIndex) => {
		const text = format(item, contentWidth);
		for (const [segmentIndex, segment] of wrapTextWithAnsi(text, contentWidth).entries()) {
			const prefix =
				segmentIndex === 0 ? treePrefix(color, itemIndex, items.length) : continuation;
			lines.push(boxLine(`${prefix}${segment}`, innerWidth));
		}
	});

	return lines;
}

/** 条目在一行内用 ` · ` 连接：按“整个条目”换行，不把文件名或状态切成两半。 */
function renderInlineSection(
	icon: string,
	title: string,
	items: string[],
	color: string,
	innerWidth: number,
): string[] {
	const lines: string[] = [sectionHeading(icon, title, color, innerWidth)];
	const separator = colored(color, " · ");
	const contentWidth = Math.max(1, innerWidth - ITEM_PREFIX_WIDTH);
	const separatorWidth = visibleWidth(separator);

	const rows: string[] = [];
	let current = "";
	let currentWidth = 0;

	const flush = (): void => {
		if (!current) return;
		rows.push(current);
		current = "";
		currentWidth = 0;
	};

	for (const item of items) {
		let text = item;
		if (visibleWidth(text) > contentWidth) {
			text = truncateToWidth(text, contentWidth, "…");
		}
		const width = visibleWidth(text);

		if (current && currentWidth + separatorWidth + width > contentWidth) {
			flush();
		}
		if (current) {
			current += separator + text;
			currentWidth += separatorWidth + width;
		} else {
			current = text;
			currentWidth = width;
		}
	}
	flush();

	rows.forEach((row, index) => {
		lines.push(boxLine(`${treePrefix(color, index, rows.length)}${row}`, innerWidth));
	});

	return lines;
}

/**
 * 启动页条目着色：启用条目用分区主色，未启用条目用 dim。
 * `keepColorWhenDisabled` 给技能用——技能名始终是主色，只有「(未启用)」后缀变暗。
 */
function formatEntries(
	entries: ReadonlyArray<{ label: string; suffix?: string; enabled: boolean }>,
	theme: ThemeLike,
	color: string,
	options: { keepColorWhenDisabled?: boolean } = {},
): string[] {
	const keepColor = options.keepColorWhenDisabled === true;
	return entries.map((entry) => {
		const dim = !entry.enabled && !keepColor;
		const label = dim ? theme.fg("dim", entry.label) : colored(color, entry.label);
		if (entry.suffix === undefined) return label;
		const suffix = entry.enabled ? colored(color, entry.suffix) : theme.fg("dim", entry.suffix);
		return `${label}${suffix}`;
	});
}

function renderBox(data: StartupData, width: number, theme: ThemeLike): string[] {
	const innerWidth = width - 4;
	const lines: string[] = [gold(`╭${"─".repeat(Math.max(0, width - 2))}╮`)];

	const blocks: string[][] = [];

	if (data.context.length > 0) {
		blocks.push(
			renderStackedSection(
				ICON_CONTEXT,
				"上下文",
				data.context.map((file) => shortenHome(file)),
				LOGO_CORAL,
				innerWidth,
				(item, maxWidth) => colored(LOGO_CORAL, shortenTail(item, maxWidth)),
			),
		);
	}

	if (data.skills.length > 0) {
		blocks.push(
			renderInlineSection(
				ICON_SKILLS,
				"技能",
				formatEntries(
					data.skills.map((skill) => ({
						label: skill.name,
						suffix: skill.enabled ? "(已启用)" : "(未启用)",
						enabled: skill.enabled,
					})),
					theme,
					LOGO_BLUE,
					{ keepColorWhenDisabled: true },
				),
				LOGO_BLUE,
				innerWidth,
			),
		);
	}

	if (data.extensions.length > 0) {
		blocks.push(
			renderInlineSection(
				ICON_EXTENSIONS,
				"拓展",
				formatEntries(
					data.extensions.map((extension) => ({
						label: extension.name,
						enabled: extension.enabled,
					})),
					theme,
					LOGO_YELLOW,
				),
				LOGO_YELLOW,
				innerWidth,
			),
		);
	}

	if (blocks.length === 0) {
		blocks.push([boxLine(theme.fg("muted", "（未发现已加载的资源）"), innerWidth)]);
	}

	blocks.forEach((block, index) => {
		if (index > 0) lines.push(boxLine("", innerWidth));
		lines.push(...block);
	});

	lines.push(gold(`╰${"─".repeat(Math.max(0, width - 2))}╯`));
	return lines;
}

/** 扫描期间占位：先把 logo 与提示上屏，资源清单等扫完再填。 */
function renderScanningBox(width: number, theme: ThemeLike): string[] {
	const innerWidth = width - 4;
	return [
		gold(`╭${"─".repeat(Math.max(0, width - 2))}╮`),
		boxLine(theme.fg("muted", "正在扫描上下文 / 技能 / 扩展…"), innerWidth),
		gold(`╰${"─".repeat(Math.max(0, width - 2))}╯`),
	];
}

function renderStartup(data: StartupData | undefined, width: number, theme: ThemeLike): string[] {
	if (width < MIN_BOX_WIDTH) {
		return [
			// 第一行也要截：极窄终端（width < logo+版本 的宽度）不截会让 pi 抛超宽错误。
			truncateToWidth(`${LOGO_BOTTOM} ${gold(`v${VERSION}`)}`, width, "…"),
			theme.fg("muted", truncateToWidth("窗口太窄，已隐藏资源清单", width, "…")),
		];
	}

	const textWidth = Math.max(8, width - visibleWidth(LOGO_TOP) - visibleWidth(LOGO_GAP));
	const lines = [
		`${LOGO_TOP}${LOGO_GAP}${goldBold(truncateToWidth(HINT_TEXT, textWidth, "…"))}`,
		`${LOGO_BOTTOM}${LOGO_GAP}${theme.fg("text", truncateToWidth(TIP_TEXT, textWidth, "…"))}`,
		gold(`v${VERSION}`),
		"",
	];

	lines.push(...(data ? renderBox(data, width, theme) : renderScanningBox(width, theme)));
	return lines;
}

class StartupHeader extends CachedView {
	private data: StartupData | undefined;
	private readonly theme: ThemeLike;

	constructor(theme: ThemeLike, data?: StartupData) {
		super();
		this.theme = theme;
		this.data = data;
	}

	/** 扫描完成：换掉数据并作废缓存（调用方负责 requestRender）。 */
	setData(data: StartupData): void {
		this.data = data;
		this.invalidate();
	}

	protected renderLines(width: number): string[] {
		return renderStartup(this.data, width, this.theme);
	}
}

export { renderStartup, StartupHeader };
