/**
 * 纯函数单测（不依赖 pi 的运行时状态，只需要共享层的导出）。
 *
 * 运行：bash tests/run.sh
 */

import assert from "node:assert/strict";
import { homedir } from "node:os";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";

// keyHint() 会读全局主题（pi 进程里本来就已经初始化），测试里补一下。
initTheme("dark");
import {
	BOLD_OFF,
	BOLD_ON,
	BREATH_PURPLE_RGB,
	BREATH_YELLOW_RGB,
	CARMINE_ON_DARK_RGB,
	CHROME_PAD,
	CONTEXT_CHART_COLORS,
	GUTTER,
	HOURGLASS_BOTTOM_RGB,
	HOURGLASS_TOP_RGB,
	ICON_ASSISTANT_MESSAGE,
	ICON_USER_MESSAGE,
	PALETTE_ACCENT,
	PALETTE_BAD,
	PALETTE_COMPACTION,
	PALETTE_MUTED,
	PALETTE_OK,
	PALETTE_SUMMARY,
	PALETTE_THINK,
	PALETTE_TOOL_CORE,
	PALETTE_TOOL_REGISTERED,
	PALETTE_USER_DARK,
	PALETTE_USER_LIGHT,
	PALETTE_WARN,
	SHIMMER_HIGHLIGHT_RGB,
	STARTUP_GOLD_RGB,
	STARTUP_LOGO_BLUE_RGB,
	UI_INDENT,
	chromeLine,
	contentWidthOf,
	mixRgb,
	sgr,
	userColorFor,
} from "../extensions/ui-style.modules/theme.ts";
import {
	applyThemePalette,
	restoreThemePalette,
} from "../extensions/ui-style.modules/theme-palette.ts";
import {
	shimmerFrame,
	shimmerPosition,
	SHIMMER_PERIOD_MS,
	shimmerText,
	ANIMATION_TICK_MS,
	spiralCometFrame,
	SPIRAL_COMET_FRAMES,
	SPIRAL_COMET_INTERVALS_MS,
	SPIRAL_COMET_PERIOD_MS,
	hourglassFrame,
	createSpeedWave,
	speedWaveFrequency,
	loopFrame,
	LOOP_FRAMES,
	LOOP_FRAME_MS,
	LOOP_PERIOD_MS,
} from "../extensions/ui-style.modules/motion.ts";
import {
	ExtensionStatusText,
	formatDateOnly,
	formatDuration,
	formatPanelDuration,
	formatTimeOnly,
	formatTokens,
	lruGet,
	lruSet,
	promptTokens,
	resultOutput,
	trimZero,
} from "../extensions/ui-style.modules/text.ts";
import {
	clockElapsedMs,
	execClockText,
	touchClock,
} from "../extensions/ui-style.modules/block-clock.ts";
import {
	countTextLines,
	shortenTail,
	takeTail,
} from "../extensions/ui-style.modules/text-preview.ts";
import {
	cleanText,
	hasVisibleText,
	stripAnsi,
	stripBom,
	LEADING_CONTROL,
	LEADING_SPACES,
} from "../extensions/ui-style.modules/ansi.ts";
import { textVersion } from "../extensions/ui-style.modules/content-version.ts";
import { contentWindowRows } from "../extensions/ui-style.modules/content-window.ts";
import { hiddenLinesHint } from "../extensions/ui-style.modules/pi-shapes.ts";
import { CASE_INSENSITIVE_FS, formatCwd, shortenHome, shortenPathLine, stripHomePrefix } from "../extensions/ui-style.modules/path-text.ts";
import {
	isCoreTool,
	targetText,
	toolAccent,
	toolTarget,
} from "../extensions/ui-style.modules/tool-target.ts";
import { hasPanelSpec } from "../extensions/ui-style.modules/panels.ts";
import {
	blockHeaderLine,
	layoutBlockHeader,
} from "../extensions/ui-style.modules/block-header.ts";
import {
	parseSkillDescription,
	skillTitleLabel,
} from "../extensions/ui-style.modules/skill-banner.ts";
import { branchTitle, compactionTitle, compressionPercent, summaryTokens } from "../extensions/ui-style.modules/summary-blocks.ts";
import {
	patchMapSlots,
	patchPrototypeSlots,
	prototypeOriginal,
	unpatchMapSlots,
	unpatchPrototypeSlots,
} from "../extensions/ui-style.modules/prototype-patch.ts";
import {
	buildSessionInfoRows,
	cursorAtColumn,
	modelLabel,
	panelInnerWidth,
	panelViewport,
	reconcileModel,
} from "../extensions/ui-style.modules/info-panel-view.ts";
import { FRAME_EXTRA, ROW_PREFIX_WIDTH, clampScroll, framePanel, terminalInnerWidth } from "../extensions/ui-style.modules/panel-chrome.ts";
import { collectUsageByKind, computeSessionStats, createSessionStatsComputer, emptyStats } from "../extensions/ui-style.modules/session-stats.ts";
import { transformUserMarkdown } from "../extensions/ui-style.modules/user-message.ts";
import {
	renderContextBar,
	levelOf,
	levelRgb,
	hitRateAccent,
	hitRateText,
	contextPercentRgb,
	LEVEL_COLORS,
} from "../extensions/ui-style.modules/context-bar.ts";
import {
	applyPreviewEdits,
	colorizeDiffLine,
	getPreviewInput,
	normalizeForFuzzyMatch,
} from "../extensions/ui-style.modules/edit-preview.ts";
import { replyStartScrollDirection } from "../extensions/ui-style.modules/reading.ts";
import { supportedThinkingLevels, thinkingBorderRgb } from "../extensions/ui-style.modules/levels.ts";
import { stripBackgroundSgr } from "../extensions/ui-style.modules/ansi.ts";
import {
	IMAGE_CHARS,
	messageChars,
} from "./context-oracle.ts";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import { tokensOf, parseRequestSnapshot, calibrateSnapshot } from "../extensions/ui-style.modules/context-snapshot.ts";
import { GitStatusPoller } from "../extensions/ui-style.modules/git-status-poller.ts";
import { buildHistoryItems, capHistoryItems, formatSpanShort, historyInnerWidth, renderHistoryItems, turnTokenText } from "../extensions/ui-style.modules/history-view.ts";
import { buildResourcesPanelModel, renderResourcesPanelLines } from "../extensions/ui-style.modules/resources-panel-view.ts";
import { ACCENT_SUBAGENT, TASK_TEXT_RGB, candidateLine, isSubagentDetails, layoutSubagentTitle, progressRows, resultText, roleFromArgs, statusMarkText, subagentFooterText, subagentTitleData, taskFromArgs } from "../extensions/ui-style.modules/subagent-data.ts";
import {
	advertisedSkillNames,
	enabledUnloadedSkills,
	formatSkillCounts,
	loadedSkillName,
} from "../extensions/ui-style.modules/skill-status.ts";
import { isEnabledByPatterns, pathKey } from "../extensions/ui-style.modules/resource-patterns.ts";
import { TpsEstimator } from "../extensions/ui-style.modules/tps-estimator.ts";
import { OverlayPanelView, overlayNavAction, overlayRegion, overlayWidthFor } from "../extensions/ui-style.modules/overlay.ts";

/** 只做“不改变文本”的 theme 替身，方便断言纯文本行为。 */
const plainTheme = {
	fg: (_token: string, text: string): string => text,
};

test("formatDuration：秒/分/时三档", () => {
	assert.equal(formatDuration(1500), "1.5s");
	assert.equal(formatDuration(0), "0.0s");
	assert.equal(formatDuration(60_000), "1 m 0 s");
	assert.equal(formatDuration(168_000), "2 m 48 s");
	assert.equal(formatDuration(3_723_000), "1 h 2 m 3 s");
});

test("formatPanelDuration：不足 1 秒用毫秒（17ms 不能显示成 0.0s）", () => {
	assert.equal(formatPanelDuration(17), "17ms");
	assert.equal(formatPanelDuration(999), "999ms");
	assert.equal(formatPanelDuration(1000), "1.0s");
	assert.equal(formatPanelDuration(-5), "0ms");
});

test("trimZero / formatTokens 缩写", () => {
	assert.equal(trimZero("1.0M"), "1M");
	assert.equal(trimZero("2.5k"), "2.5k");
	assert.equal(formatTokens(999), "999");
	assert.equal(formatTokens(1000), "1k");
	assert.equal(formatTokens(1234), "1.2k");
	assert.equal(formatTokens(12_345), "12k");
	assert.equal(formatTokens(1_234_567), "1.2M");
	assert.equal(formatTokens(10_000_000), "10M");
});

test("stripAnsi / cleanText / hasVisibleText", () => {
	assert.equal(stripAnsi("\x1b[38;2;1;2;3mred\x1b[39m"), "red");
	assert.equal(stripAnsi("\x1b]8;;https://x\x07link\x1b]8;;\x07"), "link");
	assert.equal(cleanText("a\r\nb\tc\u0007"), "a\nb    c");
	assert.equal(hasVisibleText("   "), false);
	assert.equal(hasVisibleText("\x1b[31m  \x1b[39m"), false);
	assert.equal(hasVisibleText("\x1b[31mx\x1b[39m"), true);
});

test("LEADING_CONTROL / LEADING_SPACES：只认行首的控制序列，其后的空格才算缩进", () => {
	// 行首连续的 OSC + CSI 全部归控制前缀（OSC 133 区标记必须保住）。
	const line = "\x1b[49m\x1b]133;C\x07  hello  ";
	const prefix = LEADING_CONTROL.exec(line)?.[0] ?? "";
	assert.equal(prefix, "\x1b[49m\x1b]133;C\x07");
	// 前缀之后的前导空格才是缩进（用户消息左移一列靠这个口径）。
	assert.equal(LEADING_SPACES.exec(line.slice(prefix.length))?.[0], "  ");
	// 行中间的 SGR 不算控制前缀（否则会把正文当成缩进切掉）。
	assert.equal(LEADING_CONTROL.exec("abc\x1b[31m")?.[0], "");
	// 纯空格行 / 空串：前缀为空，空格全归缩进。
	assert.equal(LEADING_CONTROL.exec("   ")?.[0], "");
	assert.equal(LEADING_SPACES.exec("   ")?.[0], "   ");
	assert.equal(LEADING_CONTROL.exec("")?.[0], "");
});

test("stripBom", () => {
	assert.equal(stripBom("\uFEFF{}"), "{}");
	assert.equal(stripBom("{}"), "{}");
	assert.equal(stripBom(""), "");
});

test("shortenHome：home 边界不能被误缩写", () => {
	const home = homedir();
	if (!home) return;
	assert.equal(shortenHome(home), "~");
	assert.equal(shortenHome(`${home}/a/b`), "~/a/b");
	// home 前缀但下一字符不是分隔符：保持原样
	assert.equal(shortenHome(`${home}2x`), `${home}2x`);
	// Windows 盘符根不能退化成 "C:"（否则整盘都会被当成 home）
	assert.equal(stripHomePrefix("C:\\Windows", "C:\\", true), "Windows");
});

test("shortenTail：ASCII 快路径与宽字符都收在宽度内", () => {
	assert.equal(shortenTail("abcdefghij", 5), "…ghij");
	assert.equal(shortenTail("abc", 5), "abc");
	assert.equal(shortenTail("abc", 0), "");
	const cjk = shortenTail("这是一个很长的中文路径", 6);
	assert.ok(cjk.startsWith("…"));
	assert.ok(visibleWidth(cjk) <= 6);
	assert.ok(cjk.endsWith("路径"));
});

test("统一块内容窗口：运行尾 4、完成提示顶部+3尾行、无隐藏不提示、展开全量", () => {
	const running = contentWindowRows("1\n2\n3\n4\n5", 80, { running: true });
	assert.deepEqual(running.rows, ["2", "3", "4", "5"]);
	assert.equal(running.hiddenRows, 0, "运行中不报告折叠隐藏行");
	assert.equal(running.hint, undefined, "运行中没有提示");

	const folded = contentWindowRows("1\n2\n3\n4\n5", 80, { running: false });
	assert.deepEqual(folded.rows, ["3", "4", "5"]);
	assert.equal(folded.hiddenRows, 2);
	assert.equal(folded.hint, "… 还有 2 行（展开）");

	const short = contentWindowRows("1\n2\n3\n4", 80, { running: false });
	assert.deepEqual(short.rows, ["1", "2", "3", "4"]);
	assert.equal(short.hint, undefined, "没有隐藏内容不显示提示");

	const expanded = contentWindowRows("1\n2\n3\n4\n5", 80, { running: false, expanded: true });
	assert.deepEqual(expanded.rows, ["1", "2", "3", "4", "5"]);
	assert.equal(expanded.hiddenRows, 0);

	const oneRow = contentWindowRows("1\n2", 40, { maxRows: 1 });
	assert.deepEqual(oneRow.rows, [], "一行总预算只能留折叠提示，不能显示全文");
	assert.equal(oneRow.hiddenRows, 2);
	assert.match(oneRow.hint ?? "", /还有 2 行/);
});

test("统一块内容窗口：previewRows 让技能保持前 3 行 + 可选提示", () => {
	const three = contentWindowRows("1\n2\n3", 80, {
		running: false,
		maxRows: 4,
		previewRows: 3,
		direction: "head",
	});
	assert.deepEqual(three.rows, ["1", "2", "3"]);
	assert.equal(three.hint, undefined, "恰好 3 visual rows 时不应显示提示");

	const four = contentWindowRows("1\n2\n3\n4", 80, {
		running: false,
		maxRows: 4,
		previewRows: 3,
		direction: "head",
	});
	assert.deepEqual(four.rows, ["1", "2", "3"]);
	assert.equal(four.hiddenRows, 1);
	assert.match(four.hint ?? "", /还有 1 行/);
});

test("统一块内容窗口：隐藏计数按宽度折行，长文本不超宽", () => {
	const folded = contentWindowRows(["abcdefghij", "klmnopqrst", "uvwxyz"].join("\n"), 5, {
		running: false,
	});
	assert.equal(folded.totalRows, 6);
	assert.equal(folded.hiddenRows, 3, "总 6 个 visual rows - 可见尾部 3 个");
	assert.equal(folded.rows.length, 3);
	for (const row of folded.rows) assert.ok(visibleWidth(row) <= 5);
});

test("BlockClock：开始幂等、结束定格", () => {
	const clock = {};
	touchClock(clock, true, 1000);
	touchClock(clock, true, 1500);
	assert.equal(clockElapsedMs(clock, 2000), 1000);
	touchClock(clock, false, 3000);
	touchClock(clock, false, 4000);
	assert.equal(clockElapsedMs(clock, 5000), 2000);
	assert.equal(clockElapsedMs({}), undefined);
});

test("execClockText：回放时的一帧耗时不当成真实耗时", () => {
	assert.equal(execClockText(undefined), undefined);
	assert.equal(execClockText({}), undefined);
	// 回放：构造即完成，只跨几毫秒
	assert.equal(execClockText({ startedAt: 1000, endedAt: 1003 }), undefined);
	// 真实命令
	assert.equal(execClockText({ startedAt: 1000, endedAt: 1612 }), "612ms");
	// 运行中：正在计时的块要出数字（用固定偏移量避开毫秒抖动）
	assert.match(execClockText({ startedAt: Date.now() - 40 }), /^\d{1,3}ms$/);
});

test("promptTokens：input + 缓存读写", () => {
	assert.equal(promptTokens(undefined), 0);
	assert.equal(promptTokens({ input: 10, cacheRead: 5, cacheWrite: 1, output: 99 }), 16);
});

test("mixRgb：按比例混合并钳制越界值", () => {
	assert.deepEqual(mixRgb([0, 0, 0], [255, 255, 255], 0), [0, 0, 0]);
	assert.deepEqual(mixRgb([0, 0, 0], [255, 255, 255], 1), [255, 255, 255]);
	assert.deepEqual(mixRgb([0, 0, 0], [100, 100, 100], 0.5), [50, 50, 50]);
	assert.deepEqual(mixRgb([10, 10, 10], [20, 20, 20], 5), [20, 20, 20]);
	assert.deepEqual(mixRgb([10, 10, 10], [20, 20, 20], -5), [10, 10, 10]);
});

test("主题统一色板：角色 → 唯一 RGB 值", () => {
	// 期望值来自 spec.md 的十六进制（独立真源），不是从常量反算。
	assert.deepEqual(PALETTE_MUTED, [249, 233, 205]); // #F9E9CD 唯一灰
	assert.deepEqual(PALETTE_ACCENT, [99, 187, 208]); // #63BBD0 主色
	assert.deepEqual(PALETTE_USER_DARK, [235, 177, 13]); // #EBB10D 用户（深色）
	assert.deepEqual(PALETTE_USER_LIGHT, [154, 107, 0]); // #9A6B00 用户（浅色）
	assert.deepEqual(userColorFor("dark"), PALETTE_USER_DARK);
	assert.deepEqual(userColorFor(undefined), PALETTE_USER_DARK, "无外观信息按深色");
	assert.deepEqual(userColorFor("light"), PALETTE_USER_LIGHT);
	assert.deepEqual(PALETTE_OK, [58, 176, 140]); // #3AB08C
	assert.deepEqual(PALETTE_WARN, [240, 148, 93]); // #F0945D
	assert.deepEqual(PALETTE_BAD, [240, 90, 70]); // #F05A46
	assert.deepEqual(PALETTE_THINK, [244, 206, 105]); // #F4CE69 思考
	assert.deepEqual(PALETTE_TOOL_CORE, [123, 192, 146]); // #7BC092 内置工具
	assert.deepEqual(PALETTE_TOOL_REGISTERED, [34, 162, 195]); // #22A2C3 注册工具
	assert.deepEqual(PALETTE_SUMMARY, [173, 101, 152]); // #AD6598 摘要（分支摘要 / 技能横幅）
	assert.deepEqual(PALETTE_COMPACTION, [110, 77, 126]); // #6E4D7E 压缩（块标题 + 输入框指示）
});

test("装饰/图表色已上收到主题层，值保持原样", () => {
	// 启动页 logo（原来散在 startup-view.ts 的预烘焙字符串，改为 Rgb）
	assert.deepEqual(STARTUP_GOLD_RGB, [234, 182, 93]);
	assert.deepEqual(STARTUP_LOGO_BLUE_RGB, [79, 142, 179]);
	// 扫光白（原 motion.ts）
	assert.deepEqual(SHIMMER_HIGHLIGHT_RGB, [255, 255, 255]);
	// 呼吸两极（原 editor.ts）
	assert.deepEqual(BREATH_YELLOW_RGB, [255, 214, 64]);
	assert.deepEqual(BREATH_PURPLE_RGB, [96, 62, 156]);
	// /context 十二色（原 context-breakdown.ts），键与值都不变
	assert.equal(Object.keys(CONTEXT_CHART_COLORS).length, 12);
	assert.deepEqual(CONTEXT_CHART_COLORS.system, [129, 129, 207]);
	assert.deepEqual(CONTEXT_CHART_COLORS.toolResult, [129, 207, 129]);
	assert.deepEqual(CONTEXT_CHART_COLORS.other, [138, 138, 138]);
});

test("applyThemePalette：写入统一色板 token，restoreThemePalette 全部还原", () => {
	const theme = {
		fgAnsi: new Map<string, string>(),
		bgAnsi: new Map<string, string>(),
		getColorMode: () => "truecolor" as const,
		appearance: "dark" as const,
	};
	applyThemePalette(theme);
	// 主色 / 唯一灰 / 状态三色都从新色板来；ANSI 由 theme.sgr 生成（同一出口）。
	assert.equal(theme.fgAnsi.get("accent"), sgr(PALETTE_ACCENT));
	assert.equal(theme.fgAnsi.get("muted"), sgr(PALETTE_MUTED));
	assert.equal(theme.fgAnsi.get("dim"), sgr(PALETTE_MUTED), "dim 与 muted 必须是同一个唯一灰");
	assert.equal(theme.fgAnsi.get("borderMuted"), sgr(PALETTE_MUTED));
	// 思考正文用唯一灰（标题才用思考色，见 thinking-preview.ts 的 PALETTE_THINK）。
	assert.equal(theme.fgAnsi.get("thinkingText"), sgr(PALETTE_MUTED), "思考正文必须映射到唯一灰");
	assert.equal(theme.fgAnsi.get("error"), sgr(PALETTE_BAD));
	assert.equal(theme.fgAnsi.get("warning"), sgr(PALETTE_WARN));
	assert.equal(theme.fgAnsi.get("userMessageText"), sgr(PALETTE_USER_DARK));
	// Markdown：链接 / 行内代码主色；列表/引用/分隔/代码块边框唯一灰。
	assert.equal(theme.fgAnsi.get("mdLink"), sgr(PALETTE_ACCENT));
	assert.equal(theme.fgAnsi.get("mdCode"), sgr(PALETTE_ACCENT));
	for (const token of ["mdListBullet", "mdQuote", "mdQuoteBorder", "mdHr", "mdCodeBlockBorder"]) {
		assert.equal(theme.fgAnsi.get(token), sgr(PALETTE_MUTED), `${token} 应使用唯一灰`);
	}
	assert.equal(theme.bgAnsi.get("userMessageBg"), "\x1b[49m");
	restoreThemePalette();
	assert.equal(theme.fgAnsi.size, 0, "restore 后 fg token 必须全部还原");
	assert.equal(theme.bgAnsi.size, 0, "restore 后 bg token 必须全部还原");
});

test("主题调色板：用户金按 Theme.appearance 选深/浅两版（其余单值）", () => {
	const light = {
		fgAnsi: new Map<string, string>(),
		bgAnsi: new Map<string, string>(),
		getColorMode: () => "truecolor" as const,
		appearance: "light" as const,
	};
	applyThemePalette(light);
	assert.equal(light.fgAnsi.get("userMessageText"), sgr(PALETTE_USER_LIGHT), "浅色外观用深金 #9A6B00");
	assert.equal(light.fgAnsi.get("accent"), sgr(PALETTE_ACCENT), "其余颜色仍单值");
	restoreThemePalette();

	const dark = {
		fgAnsi: new Map<string, string>(),
		bgAnsi: new Map<string, string>(),
		getColorMode: () => "truecolor" as const,
		appearance: "dark" as const,
	};
	applyThemePalette(dark);
	assert.equal(dark.fgAnsi.get("userMessageText"), sgr(PALETTE_USER_DARK), "深色外观用亮金 #EBB10D");
	restoreThemePalette();
});

test("shimmerPosition：三角波左右往返（0 → 1 → 0）", () => {
	const base = 1_000;
	// 周期从常量取，调速度不会让用例失效
	const period = SHIMMER_PERIOD_MS;
	assert.equal(shimmerPosition(base, base), 0);
	assert.ok(Math.abs(shimmerPosition(base, base + period / 4) - 0.5) < 1e-9);
	assert.ok(Math.abs(shimmerPosition(base, base + period / 2) - 1) < 1e-9);
	assert.ok(Math.abs(shimmerPosition(base, base + (period * 3) / 4) - 0.5) < 1e-9);
	assert.ok(Math.abs(shimmerPosition(base, base + period)) < 1e-9);
	// 时间倒流（理论上不该发生）也不能出现 NaN
	assert.ok(Number.isFinite(shimmerPosition(base, base - 100)));
});

test("shimmerFrame：相位粒度 = 节拍 ÷2（50ms），无起点时为 0", async () => {
	const { ANIMATION_TICK_MS, SIGNATURE_TICK_FAST_MS } = await import(
		"../extensions/ui-style.modules/motion.ts"
	);
	// 缓存粒度只能是节拍或它的一半（09 的口径）；写成第三个数字就会让「调一个数
	// 会影响什么」失去答案。
	assert.equal(SIGNATURE_TICK_FAST_MS, ANIMATION_TICK_MS / 2);
	assert.equal(shimmerFrame(undefined), 0);
	assert.equal(shimmerFrame(1000, 1049), 0);
	assert.equal(shimmerFrame(1000, 1050), 1);
	assert.equal(shimmerFrame(1000, 1999), Math.floor(999 / SIGNATURE_TICK_FAST_MS));
});

test("spiralCometFrame：向内螺旋彗星全部两列宽，步长为 100ms 整数倍且按节拍采样不漏行进点", () => {
	assert.equal(SPIRAL_COMET_FRAMES.length, 19);
	assert.equal(SPIRAL_COMET_INTERVALS_MS.length, 19);
	assert.equal(SPIRAL_COMET_PERIOD_MS, 3_700);
	for (const glyph of SPIRAL_COMET_FRAMES) {
		assert.match(glyph, /^[\u2800-\u28ff]{2}$/u);
		assert.equal(visibleWidth(glyph), 2, "每帧（含收尾空白帧）都占两列");
	}
	for (const ms of SPIRAL_COMET_INTERVALS_MS) assert.equal(ms % ANIMATION_TICK_MS, 0, "每步停留为统一节拍的整数倍");

	// 行进段 16 个螺旋点位互不重复，每点恰好停留 2 拍。
	assert.equal(new Set(SPIRAL_COMET_FRAMES.slice(0, 16)).size, 16);
	for (let step = 0; step < 16; step++) {
		assert.equal(spiralCometFrame(step * 200), SPIRAL_COMET_FRAMES[step]);
		assert.equal(spiralCometFrame(step * 200 + 199), SPIRAL_COMET_FRAMES[step]);
	}
	// 拉尾收回 → 短暂清空 → 循环回起点；startedAt 偏移与负时间绕回。
	assert.equal(spiralCometFrame(3_200), SPIRAL_COMET_FRAMES[16]);
	assert.equal(spiralCometFrame(3_300), SPIRAL_COMET_FRAMES[17]);
	assert.equal(spiralCometFrame(3_400), "⠀⠀");
	assert.equal(spiralCometFrame(3_699), "⠀⠀");
	assert.equal(spiralCometFrame(3_700), SPIRAL_COMET_FRAMES[0]);
	assert.equal(spiralCometFrame(1_200, 1_000), SPIRAL_COMET_FRAMES[1]);
	assert.equal(spiralCometFrame(-200), SPIRAL_COMET_FRAMES[18]);

	// 按 100ms 整拍连续采样一整圈，行进段 16 个点全部按序出现、一个不漏。
	const sampled = Array.from({ length: 37 }, (_, k) => spiralCometFrame(k * ANIMATION_TICK_MS));
	assert.deepEqual(sampled.slice(0, 32).filter((_, k) => k % 2 === 0), [...SPIRAL_COMET_FRAMES.slice(0, 16)]);
});

test("hourglassFrame：两列六点，最后一粒过半时切色，按 3.55 秒循环", () => {
	const period = 3_550;
	const frames = new Set<string>();
	for (let elapsed = 0; elapsed < period; elapsed++) {
		const { glyph } = hourglassFrame(elapsed);
		assert.equal(visibleWidth(glyph), 2);
		assert.match(glyph, /^[\u2800-\u28ff]{2}$/u);
		const dots = [...glyph].reduce((sum, cell) =>
			sum + (cell.charCodeAt(0) - 0x2800).toString(2).replaceAll("0", "").length, 0);
		assert.equal(dots, 6, `相位 ${elapsed}ms`);
		frames.add(glyph);
	}
	assert.ok(frames.size > 20);
	const top = HOURGLASS_TOP_RGB;
	const bottom = HOURGLASS_BOTTOM_RGB;
	// 落沙段 17 个姿态的停留区间均匀相接，按各区间中点取样能依次完整取到。
	const fallGlyphs = ["⠙⠋", "⠙⠍", "⠹⠉", "⠹⠃", "⢙⠃", "⢙⠅", "⢘⠇", "⢘⡃", "⢘⡅", "⢸⡁", "⢸⡂", "⣘⡂", "⣘⡄", "⣘⡠", "⣐⡢", "⣐⣂", "⣐⣄"];
	assert.deepEqual(fallGlyphs.map((_, i) => hourglassFrame(i * 118 + 59).glyph), fallGlyphs);
	for (const [elapsed, glyph, color] of [
		[0, "⠙⠋", top], [117, "⠙⠋", top], [118, "⠙⠍", top],
		// 窄口先并排两点，再留中左一点；最后一粒进入下半部才切色。
		[1_769, "⣐⡢", top], [1_770, "⣐⣂", top], [2_009, "⣐⣄", top], [2_010, "⣠⣄", bottom],
		[2_554, "⣠⣄", bottom], [2_555, "⣤⡄", bottom], [2_804, "⣶⠀", bottom],
		// 翻转期间，最后一粒回到上半部才切回暖橙。
		[3_301, "⠻⠁", bottom], [3_302, "⠛⠃", top], [3_549, "⠙⠋", top],
		[period, "⠙⠋", top], [period + 118, "⠙⠍", top], [-1, "⠙⠋", top],
	] as const) {
		assert.deepEqual(hourglassFrame(elapsed), { glyph, color }, `相位 ${elapsed}ms`);
	}
});

test("speedWaveFrequency：按确认的五个锚点插值并夹限", () => {
	for (const [tps, periodMs] of [[20, 2_020], [60, 1_370], [100, 820], [150, 370], [220, 350]]) {
		assert.ok(Math.abs(1_000 / speedWaveFrequency(tps) - periodMs) < 1e-9);
	}
	assert.equal(speedWaveFrequency(80), (1_000 / 1_370 + 1_000 / 820) / 2);
	assert.equal(speedWaveFrequency(1), speedWaveFrequency(20));
	assert.equal(speedWaveFrequency(1_000), speedWaveFrequency(220));
	for (const tps of [undefined, 0, -1, Number.NaN, Infinity]) assert.equal(speedWaveFrequency(tps), 0);
	for (let tps = 20; tps < 220; tps++) {
		assert.ok(speedWaveFrequency(tps + 1) > speedWaveFrequency(tps));
	}
});

test("createSpeedWave：固定速度重现确认的预览，变速续相位，停流不补跳", () => {
	// 150 tok/s，100 ms 一帧。快档刻意比节拍快，跳过的帧与预览一致。
	const fast = createSpeedWave();
	const samples = [];
	for (let ms = 0; ms <= 800; ms += 100) {
		fast.update(ms, 150);
		samples.push(fast.frame());
	}
	assert.deepEqual(samples, ["⢂⠌", "⠑⡠", "⠌⢂", "⡠⠑", "⢂⠌", "⠑⡠", "⠌⢂", "⢄⠊", "⠡⡐"]);
	assert.ok(samples.every((glyph) => visibleWidth(glyph) === 2));

	const wave = createSpeedWave();
	wave.update(1_000, 60);
	wave.update(1_300, 60);
	assert.equal(wave.frame(), "⠡⡐");
	wave.update(1_300, 150);
	assert.equal(wave.frame(), "⠡⡐");
	wave.update(1_400, 150);
	assert.equal(wave.frame(), "⠊⢄");
	wave.update(1_400, undefined);
	wave.update(5_000, undefined);
	assert.equal(wave.frame(), "⠊⢄");
	wave.update(5_000, 60);
	assert.equal(wave.frame(), "⠊⢄", "重新开流不补进空闲时间");
	wave.update(5_100, 60);
	assert.equal(wave.frame(), "⠌⢂");
	wave.reset();
	assert.equal(wave.frame(), "⢂⠌");
});

test("loopFrame：按 ↺ ↻ ⟳ ⟲ 四帧循环", () => {
	assert.deepEqual([...LOOP_FRAMES], ["↺", "↻", "⟳", "⟲"]);
	assert.equal(LOOP_FRAME_MS, 200);
	assert.equal(LOOP_PERIOD_MS, 800);
	assert.equal(loopFrame(0), "↺");
	assert.equal(loopFrame(199), "↺");
	assert.equal(loopFrame(200), "↻");
	assert.equal(loopFrame(400), "⟳");
	assert.equal(loopFrame(600), "⟲");
	assert.equal(loopFrame(800), "↺");
	assert.equal(loopFrame(1_199, 1_200), "⟲");
	assert.equal(loopFrame(1_200 + 200, 1_200), "↻");
});

test("shimmerText：宽度不变、颜色随时间变化、无起点时退化成单色", () => {
	const base = [95, 135, 215] as const;
	const ansi = "\x1b[38;2;95;135;215m";
	const colors = (text) => [...text.matchAll(/\x1b\[38;2;(\d+);(\d+);(\d+)m/g)];

	// 平色：只有一个前景色 + RESET，且文本原样
	const flat = shimmerText("Bash", base, undefined);
	assert.equal(visibleWidth(flat), 4);
	assert.equal(flat.replace(/\x1b\[[0-9;]*m/g, ""), "Bash");
	assert.equal(new Set(colors(flat).map((m) => m[0])).size, 1);
	assert.ok(flat.startsWith(ansi));

	// 扫光：中段位置时不同字符颜色不同，但可见宽度与纯文本一致
	const swept = shimmerText("Bash", base, 0, 350);
	assert.equal(visibleWidth(swept), 4);
	assert.equal(swept.replace(/\x1b\[[0-9;]*m/g, ""), "Bash");
	assert.ok(new Set(colors(swept).map((m) => m[0])).size > 1);
	// 结尾必须有前景复位，否则会污染后面的内容
	assert.ok(swept.endsWith("\x1b[39m"));

	// 相位一开始在最左：首字符比末字符亮
	const left = shimmerText("Bash", base, 0, 0);
	const leftColors = colors(left).map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
	const first = leftColors[0] ?? [0, 0, 0];
	const last = leftColors[leftColors.length - 1] ?? [0, 0, 0];
	assert.ok(first[0]! + first[1]! + first[2]! > last[0]! + last[1]! + last[2]!);

	// CJK 也不改变宽度（每个字 2 列）
	const cjk = shimmerText("思考中", base, 0, 500);
	assert.equal(visibleWidth(cjk), visibleWidth("思考中"));
});

test("统一块内容窗口：跳过空行时，可视行数和隐藏行数都不计空行", () => {
	const source = "a\n\nb\n\nc\n";
	const plain = contentWindowRows(source, 40);
	assert.equal(plain.totalRows, 5);
	assert.equal(plain.hiddenRows, 2);
	const compact = contentWindowRows(source, 40, { skipEmptyLines: true });
	assert.deepEqual(compact.rows, ["a", "b", "c"]);
	assert.equal(compact.hiddenRows, 0);
});

test("hiddenLinesHint：唯一的折叠提示句式「… 还有 N 行（键位 展开）」", () => {
	const hint = hiddenLinesHint(7, (binding, description) => `\u0001${binding}\u0002${description}`);
	assert.equal(hint, "… 还有 7 行（\u0001app.tools.expand\u0002展开）");
	// 不给 keyHint 时退回包里的实现，句式与中文省略号都不变
	const fallback = hiddenLinesHint(3);
	// 单测里 keyText() 可能拿到空键位字符串：去掉 ANSI 后仍是「… 还有 3 行（… 展开）」
	assert.match(fallback.replace(/\x1b\[[0-9;]*m/gu, ""), /^… 还有 3 行（[^）]*展开）$/u);
	assert.ok(!fallback.includes("..."), fallback);
});


test("formatCwd / shortenPathLine：home 缩写、统一斜杠、超长从左边砍", () => {
	const home = homedir();
	assert.equal(formatCwd(`${home}/proj/demo`), "~/proj/demo");
	assert.equal(formatCwd("/opt/x"), "/opt/x");
	assert.equal(shortenPathLine("~/proj/demo", 40), "~/proj/demo");
	const long = "~/a/b/c/proj/demo";
	const cut = shortenPathLine(long, 12);
	assert.ok(visibleWidth(cut) <= 12, cut);
	assert.ok(cut.endsWith("demo"), cut);
	assert.equal(shortenPathLine("~/proj/demo", 0), "");
});

test("computeSessionStats：token/费用/缓存命中率/轮次/累计用时", () => {
	const usage = { input: 100, output: 50, cacheRead: 300, cacheWrite: 0, cost: { total: 0.1 } };
	const entries = [
		{ type: "message", timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user" } },
		{ type: "message", timestamp: "2026-01-01T00:00:30.000Z", message: { role: "assistant", usage } },
		{ type: "message", timestamp: "2026-01-01T00:01:00.000Z", message: { role: "toolResult", usage: { input: 10, output: 0 } } },
		{ type: "message", timestamp: "2026-01-01T00:09:00.000Z", message: { role: "user" } },
		{ type: "message", timestamp: "2026-01-01T00:10:00.000Z", message: { role: "assistant", usage } },
	];
	const stats = computeSessionStats(entries, Date.parse("2026-01-01T00:10:00.000Z"));

	assert.equal(stats.inputTokens, 210);
	assert.equal(stats.outputTokens, 100);
	assert.equal(stats.cacheReadTokens, 600);
	assert.equal(stats.promptTokens, 210 + 600);
	assert.equal(stats.totalTokens, 910);
	assert.equal(stats.turnCount, 2);
	assert.ok(Math.abs(stats.cost - 0.2) < 1e-9, `cost=${stats.cost}`);
	assert.equal(stats.hasCache, true);
	assert.ok(Math.abs((stats.cacheHitRate ?? 0) - (600 / 810) * 100) < 1e-6);
	// 第 1 轮：60s（到最后一个条目）；第 2 轮：60s
	assert.equal(stats.activeMs, 120_000);
	assert.equal(stats.wallMs, 10 * 60_000);
});

test("computeSessionStats：没有缓存读写时命中率为 undefined（不误报 0%）", () => {
	const stats = computeSessionStats([
		{ type: "message", timestamp: "2026-01-01T00:00:00.000Z", message: { role: "assistant", usage: { input: 10, output: 5 } } },
	]);
	assert.equal(stats.hasCache, false);
	assert.equal(stats.cacheHitRate, undefined);
	assert.equal(stats.totalTokens, 15);
});

test("computeSessionStats：assistant 收尾后不补尾；user/toolResult 收尾才补", () => {
	const finished = [
		{ type: "message", timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user" } },
		{ type: "message", timestamp: "2026-01-01T00:00:10.000Z", message: { role: "assistant" } },
	];
	// 最后一条是 assistant：本轮已给出答案，读屏/离开的时间不能算进 activeMs。
	const idle = computeSessionStats(finished, Date.parse("2026-01-01T00:02:00.000Z"));
	assert.equal(idle.activeMs, 10_000);

	// 最后一条是 toolResult：agent 还在跑，距现在 110s（≤120s）时补上。
	const running = [...finished, {
		type: "message",
		timestamp: "2026-01-01T00:00:20.000Z",
		message: { role: "toolResult" },
	}];
	const live = computeSessionStats(running, Date.parse("2026-01-01T00:02:10.000Z"));
	assert.equal(live.activeMs, 20_000 + 110_000);
});

test("配色 A 方案：上下文 <70 成功绿 / <90 警告橙 / ≥90 错误红；命中率只在 ≥90 用成功绿高亮", () => {
	// 上下文占用（越高越糟）：<70 绿、70~89 橙、≥90 红（统一色板 PALETTE_OK/WARN/BAD）
	assert.deepEqual(contextPercentRgb(10), [58, 176, 140]);
	assert.deepEqual(contextPercentRgb(69.9), [58, 176, 140]);
	assert.deepEqual(contextPercentRgb(70), [240, 148, 93]);
	assert.deepEqual(contextPercentRgb(89.9), [240, 148, 93]);
	assert.deepEqual(contextPercentRgb(90), [240, 90, 70]);
	assert.deepEqual(contextPercentRgb(100), [240, 90, 70]);

	// 缓存命中率：<90 一律中性（不上色），≥90 才有成功绿高亮；永远不给红/橙
	assert.equal(hitRateAccent(40), undefined);
	assert.equal(hitRateAccent(89.9), undefined);
	assert.deepEqual(hitRateAccent(90), [58, 176, 140]);
	assert.deepEqual(hitRateAccent(99.2), PALETTE_OK);

	// 文案：没有高亮时不带任何颜色序列
	assert.equal(hitRateText(60.5), "60.5%");
	assert.ok(hitRateText(95).includes(`38;2;${PALETTE_OK.join(";")}`));
	assert.equal(hitRateText(undefined), "--");
});

test("renderContextBar：格子数正确、整条一色、档位阈值 <70/<90", () => {
	assert.equal(levelOf(69.9), "ok");
	assert.equal(levelOf(70), "warn");
	assert.equal(levelOf(89.9), "warn");
	assert.equal(levelOf(90), "bad");
	assert.equal(levelOf(undefined), "ok");
	assert.equal(renderContextBar(50, 0), "");
	assert.equal(visibleWidth(renderContextBar(50, 10)), 10);
	assert.equal(visibleWidth(renderContextBar(undefined, 6)), 6);
	// 字形固定为 ▣（占用，档位色）/ ❑（未占用，默认前景色）
	const box = renderContextBar(50, 10);
	assert.equal((box.match(/\u25A3/g) ?? []).length, 5);
	assert.equal((box.match(/\u2751/g) ?? []).length, 5);
	assert.ok(!/\x1b\[38;2;[^m]*m\u2751/.test(box), "未占用格子不应带真彩色前景");
	assert.equal(visibleWidth(box), 10);

	// 整条一个颜色：一段 SGR 包住所有实心格（不再逐格发 sgr/复位）
	const full = renderContextBar(95, 8);
	assert.equal((full.match(/\x1b\[38;2;/g) ?? []).length, 1, "实心格应只用一段 SGR");
	assert.equal((full.match(/\x1b\[39m/g) ?? []).length, 1, "整条只需一次前景复位");

	// 整条一个颜色：不逐格渐变（95% 全红、30% 全绿，各自只出现一种前景色）
	for (const [percent, rgb] of [[95, PALETTE_BAD.join(";")], [30, PALETTE_OK.join(";")]] as const) {
		const colors = new Set(
			[...renderContextBar(percent, 8).matchAll(/\x1b\[38;2;(\d+;\d+;\d+)m/g)].map((m) => m[1]),
		);
		assert.deepEqual([...colors], [rgb], `${percent}% 的色条应只有一种颜色`);
	}
});

test("panelViewport / clampScroll：窗口按终端行数封顶，滚动不越界", () => {
	assert.equal(panelViewport(40, 10), 10);
	assert.equal(panelViewport(40, 100), 36);
	assert.equal(panelViewport(6, 100), 2);
	assert.equal(clampScroll(-5, 20, 10), 0);
	assert.equal(clampScroll(999, 20, 10), 10);
	assert.equal(clampScroll(3, 5, 10), 0);
});

test("reconcileModel：ctx 追上即清、未追上即覆盖并换下标、清单外只换模型", () => {
	type View = Parameters<typeof reconcileModel>[0];
	const A = { id: "a", provider: "p" };
	const B = { id: "b", provider: "p" };
	const C = { id: "c", provider: "p" };
	const makeView = (model: typeof A, models: (typeof A)[], modelIndex: number): View =>
		({
			model,
			thought: "medium",
			models,
			modelIndex,
			sessionName: "",
			cwd: "/tmp",
			stats: {},
			entryCount: 0,
			resources: { skills: [], extensions: [], mcp: [] },
		}) as unknown as View;

	// 没有待收敛的值：原样返回，不动对象身份（每次刷新不该造垃圾）。
	const plain = makeView(A, [A, B], 0);
	const r0 = reconcileModel(plain, undefined);
	assert.equal(r0.view, plain);
	assert.equal(r0.override, undefined);

	// ctx 已追上本地权威值：覆盖作废。
	const caught = makeView(A, [A, B], 0);
	const r1 = reconcileModel(caught, A);
	assert.equal(r1.view, caught, "追上时不该重建视图");
	assert.equal(r1.override, undefined);

	// ctx 还慢一帧：用本地值覆盖显示，并把下标一起改正（否则「按 → 停在原地」）。
	const stale = makeView(A, [A, B], 0);
	const r2 = reconcileModel(stale, B);
	assert.equal(r2.view.model, B);
	assert.equal(r2.view.modelIndex, 1, "下标必须跟着本地权威值");
	assert.equal(r2.override, B, "本地值要留着，等 ctx 追上后才作废");
	assert.equal(stale.model, A, "原视图不能被就地改写");

	// 本地值不在可切换清单里：只换模型，下标保留。
	const outside = makeView(A, [A, B], 0);
	const r3 = reconcileModel(outside, C);
	assert.equal(r3.view.model, C);
	assert.equal(r3.view.modelIndex, 0, "清单里找不到就保留原下标");
	assert.equal(r3.override, C);
});

test("overlayNavAction：导航键 → 语义（含 j/k/g/G/q 别名与未知键）",  () => {
	assert.equal(overlayNavAction("\x1b[A"), "up", "方向键上");
	assert.equal(overlayNavAction("\x1b[B"), "down", "方向键下");
	assert.equal(overlayNavAction("k"), "up", "vi 别名");
	assert.equal(overlayNavAction("j"), "down");
	assert.equal(overlayNavAction("\x1b[5~"), "pageUp");
	assert.equal(overlayNavAction("\x1b[6~"), "pageDown");
	assert.equal(overlayNavAction("\x1b[H"), "home");
	assert.equal(overlayNavAction("g"), "home");
	assert.equal(overlayNavAction("\x1b[F"), "end");
	assert.equal(overlayNavAction("G"), "end");
	assert.equal(overlayNavAction("\x1b"), "close");
	assert.equal(overlayNavAction("q"), "close");
	assert.equal(overlayNavAction("r"), undefined, "其它键交回调用方");
});

test("overlayWidthFor：不传内宽按内容自适应，传了就夹在 [30,110] 内", async () => {
	const spec = (lines: string[], innerWidth?: number) => ({ title: "t", lines, innerWidth });

	// 不传：按内容最宽行（小于下限时抬到 30）。
	assert.equal(overlayWidthFor(spec(["abc"])), 30 + FRAME_EXTRA);
	assert.equal(overlayWidthFor(spec(["x".repeat(50)])), 50 + FRAME_EXTRA);
	// 传 74：固定 74，不受短内容影响。
	assert.equal(overlayWidthFor(spec(["abc"], 74)), 74 + FRAME_EXTRA);
	// 越界夹住。
	assert.equal(overlayWidthFor(spec(["abc"], 10)), 30 + FRAME_EXTRA);
	assert.equal(overlayWidthFor(spec(["abc"], 500)), 110 + FRAME_EXTRA);
});

test("兼容性自检：分组排版 / 汇总 / 当前 pi 上静态探测全绿", async () => {
	const { collectCompatReport, compatSummary, formatCompatRows } = await import(
		"../extensions/ui-style.modules/compat-check.ts"
	);
	const host = await import("../extensions/ui-style.modules/pi-host.ts");

	// 排版：分组只打印一次，失败项带原因
	const rows = [
		{ group: "A", label: "one", ok: true },
		{ group: "A", label: "two", ok: false, detail: "不是函数" },
		{ group: "B", label: "three", ok: true },
	];
	const lines = formatCompatRows(rows);
	const plainLines = lines.map(stripAnsi);
	assert.equal(lines.filter((line) => line.includes("A")).length, 1, "分组标题只出现一次");
	assert.ok(plainLines.includes("  ✔ one"));
	assert.ok(plainLines.includes("  ✘ two  — 不是函数"));
	assert.ok(lines.some((line) => line.includes(sgr(PALETTE_OK) + "✔")));
	assert.ok(lines.some((line) => line.includes(sgr(PALETTE_BAD) + "✘")));
	assert.deepEqual(compatSummary(rows), { total: 3, ok: 2, failed: [rows[1]] });

	// 静态探测（pi 包导出 / 能力接缝）在本机安装的 pi 上必须全绿——
	// 这是我们升级 pi 时的回归护栏：哪一项变红就说明那块补丁的前提没了。
	const report = collectCompatReport({} as never, { mode: "tui", ui: { theme: {} } } as never);
	// 旧的「原型补丁」组已经收敛到 pi-host 能力接缝，不能靠不存在的空组假绿。
	assert.equal(report.some((entry) => entry.group === "原型补丁"), false, "不再有旧的原型补丁组");
	const staticGroups = new Set(["pi 包导出", "能力接缝"]);
	for (const group of staticGroups) {
		assert.ok(report.some((entry) => entry.group === group), `${group} 组不应为空，否则全绿检查会假绿`);
	}
	const staticFailed = report.filter((entry) => staticGroups.has(entry.group) && !entry.ok);
	assert.deepEqual(staticFailed.map((entry) => `${entry.group}:${entry.label}`), [], "静态探测应全绿");
	// 实测最新 probe：能力接缝行必须与当前 pi-host 的探测一致（不是旧清单、也不是空组）。
	const capabilityRows = report.filter((entry) => entry.group === "能力接缝");
	const expectedCapabilities = host.inspectHostCapabilities();
	assert.ok(expectedCapabilities.length > 0, "当前 pi 应能探出能力接缝");
	assert.deepEqual(
		capabilityRows.map((entry) => entry.label),
		expectedCapabilities.map((check) => `${check.feature} · ${check.id}`),
		"能力接缝探针应与 pi-host 的最新探测一致",
	);
	for (const check of expectedCapabilities) {
		const row = capabilityRows.find((entry) => entry.label === `${check.feature} · ${check.id}`);
		assert.ok(row, `缺少能力接缝探针：${check.feature} · ${check.id}`);
		assert.equal(row.ok, check.state !== "missing" || check.tier !== "required", `能力探针 ok 口径不一致：${check.id}`);
	}
	// 实例相关组用空 stub 探出来必然是红的（stub 上没有这些 API），但那不影响静态组。
	assert.ok(report.some((entry) => entry.group === "pi 实例"), "实例 API 也要列出来");
	assert.ok(report.length > 30, `探测项不该太少：${report.length}`);
	assert.equal(report.find((entry) => entry.label === "startupHeader · packages.resolveWithoutInstall")?.status, "ready");
	assert.equal(report.find((entry) => entry.group === "能力计划" && entry.label === "startupHeader")?.status, "ready");

	// pi 的 ui.theme 是稳定代理：`in` 不一定反映代理背后的 token 表，但直接读取可以。
	// selectList 则属于 CustomEditor 的 EditorTheme，不应从 ctx.ui.theme 误探。
	const proxyTheme = new Proxy(
		{ fgAnsi: new Map<string, string>(), bgAnsi: new Map<string, string>() },
		{ has: () => false },
	);
	const proxyReport = collectCompatReport({} as never, { mode: "tui", ui: { theme: proxyTheme } } as never);
	assert.equal(
		proxyReport.find((entry) => entry.label === "ui.theme.fgAnsi / bgAnsi（主题 token 表）")?.ok,
		true,
	);
	assert.equal(proxyReport.some((entry) => entry.label === "ui.theme.selectList.selectedText"), false);

	// 私有接缝的所有 prototype 入口由 pi-host 统一提供，业务模块不再各自取 prototype。
	assert.equal(typeof host.assistantPrototype().render, "function");
	assert.equal(typeof host.userMessagePrototype().render, "function");
	assert.equal(typeof host.loaderPrototype().updateDisplay, "function");
	assert.equal(typeof host.bashExecutionPrototype().updateDisplay, "function");
	assert.equal(typeof host.skillBannerPrototype().updateDisplay, "function");
	assert.equal(typeof host.compactionSummaryPrototype().updateDisplay, "function");
	assert.equal(typeof host.branchSummaryPrototype().updateDisplay, "function");

	const degradedPlan = host.buildHostCapabilityPlan(
		{ assistantStyle: true, userMessage: true, skillBanner: true, bashExecBox: true, summaryBlocks: true, roundedEditor: true, startupHeader: true },
		undefined,
		{
			assistant: { render() {} },
			userMessage: {},
			skillBanner: { updateDisplay() {} },
			bashExecution: {},
			compactionSummary: { updateDisplay() {} },
			branchSummary: {},
			loader: {},
			editor: { render() {}, handleInput() {} },
			packageResolution: { resolve() {}, fromStorage() {} }, // 旧宿主无法传入跳过安装的回调。
		},
	);
	assert.equal(degradedPlan.features.assistantStyle?.outcome, "degraded");
	assert.equal(degradedPlan.features.userMessage?.outcome, "blocked");
	assert.equal(degradedPlan.features.bashExecBox?.outcome, "blocked");
	assert.equal(degradedPlan.features.summaryBlocks?.outcome, "degraded");
	assert.equal(degradedPlan.features.startupHeader?.outcome, "degraded");
	assert.equal(degradedPlan.features.startupHeader?.install, true, "包解析不可用时，仍安装本地扫描启动页");

	const { withPrototypePatch } = await import("../extensions/ui-style.modules/lifecycle.ts");
	const handlers = new Map<string, (() => void)[]>();
	const fakePi = {
		on(event: string, handler: () => void) {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
	} as never;
	let unpatches = 0;
	withPrototypePatch(fakePi, () => { throw new Error("missing private seam"); }, () => { unpatches++; });
	for (const handler of handlers.get("session_shutdown") ?? []) handler();
	assert.equal(unpatches, 1, "安装失败后仍应尽力清理半套槽位，但 shutdown 不应重复清理");
});

test("TpsEstimator：实报稀疏时累计不倒退，结束后以最终实报为准",  () => {
	const tps = new TpsEstimator();
	tps.startMessage(1_000, "model");
	tps.observe(1_200, "x".repeat(100), undefined, 1_000);
	assert.equal(tps.liveOutput, 25);
	tps.observe(1_300, "", 50, 1_000);
	assert.equal(tps.liveOutput, 50);
	tps.observe(1_400, "abcd", undefined, 1_000);
	tps.observe(1_450, undefined, 40, 1_000);
	assert.equal(tps.liveOutput, 51, "缺实报或收到过时累计值，仍能估算新增");
	assert.equal(tps.endMessage(49, true), 49, "最终实报可以修正流式估计");
	assert.equal(tps.liveOutput, 0, "已落账的值不再计入流式输出");
	tps.startMessage(2_000, undefined);
	tps.observe(2_100, "abcd", undefined, 2_000);
	assert.equal(tps.endMessage(undefined, true), 1, "无最终实报时用估算落账");
});

test("TpsEstimator：混合文本估算、按模型校准、近期样本与会话重置",  () => {
	const tps = new TpsEstimator();
	const mixed = "abcd汉あ한🙂";
	tps.startMessage(0, "a");
	tps.observe(100, mixed, undefined, 0);
	assert.equal(tps.liveOutput, 4.5, "ASCII + 中日韩 + 其它非 ASCII，按 Unicode 码点计");
	tps.observe(200, mixed.repeat(9), undefined, 0);
	tps.endMessage(90, true); // 基线 45，首次有效校准 ×2。
	tps.startMessage(1_000, "b");
	tps.observe(1_100, mixed, undefined, 1_000);
	assert.equal(tps.liveOutput, 4.5, "不同模型不共享校准");
	tps.endMessage(999, true); // 字符不足，不能训练。
	tps.startMessage(2_000, "a");
	tps.observe(2_100, mixed.repeat(10), undefined, 2_000);
	assert.equal(tps.liveOutput, 90, "回到原模型仍使用之前的校准");
	tps.endMessage(45, true);
	tps.startMessage(3_000, "a");
	tps.observe(3_100, mixed.repeat(10), undefined, 3_000);
	assert.equal(tps.liveOutput, 76.5, "近期样本会调整历史比例");
	tps.reset();
	tps.startMessage(4_000, "a");
	tps.observe(4_100, mixed, undefined, 4_000);
	assert.equal(tps.liveOutput, 4.5, "新会话不继承比例");
});

test("TpsEstimator：实时速度排除首字等待，平滑响应最近 3 秒的变速",  () => {
	const tps = new TpsEstimator();
	tps.startMessage(1_000, undefined);
	tps.observe(3_000, "", 10, 0);
	tps.observe(3_400, "", 50, 0);
	tps.sampleSpeed(3_400);
	assert.equal(tps.liveSpeed, undefined, "观测跨度不满半秒，不给实时速度");
	let output = 50;
	for (let at = 3_500; at <= 33_000; at += 100) {
		tps.observe(at, "", output += 10, 0);
		tps.sampleSpeed(at);
	}
	assert.equal(tps.liveSpeed, 100);
	for (let at = 33_100; at <= 37_500; at += 100) {
		tps.observe(at, "", output += 2, 0);
		tps.sampleSpeed(at);
		if (at === 33_400) assert.ok(tps.liveSpeed > 90 && tps.liveSpeed < 96, "平滑，但开始反映降速");
	}
	assert.ok(tps.liveSpeed >= 20 && tps.liveSpeed < 21, "只反映近期的 20 tok/s，不被前 30 秒拖住");
	assert.equal(tps.ttftMs, 3_000, "TTFT 与实时速度分开算");
});

test("TpsEstimator：停流时归未知，续流重新预热，不重写本轮首字延迟",  () => {
	const tps = new TpsEstimator();
	tps.startMessage(1_000, undefined);
	tps.observe(1_500, "abcd", undefined, 0);
	tps.observe(2_000, "x".repeat(200), undefined, 0);
	tps.sampleSpeed(2_000);
	assert.equal(tps.liveSpeed, 100);
	tps.observe(3_999, undefined, 900, 0); // 控制事件实报，不是生成进展。
	tps.sampleSpeed(4_000);
	assert.equal(tps.liveSpeed, undefined);
	tps.observe(5_000, "x".repeat(40), undefined, 0);
	tps.sampleSpeed(5_000);
	assert.equal(tps.liveSpeed, undefined, "不拿停顿前的样本与续流的第一个块拼速度");
	tps.observe(5_500, "x".repeat(40), undefined, 0);
	tps.sampleSpeed(5_500);
	assert.equal(tps.liveSpeed, 20);
	assert.equal(tps.ttftMs, 1_500);
	tps.startTurn();
	assert.equal(tps.ttftMs, undefined);
});

test("TpsEstimator：整轮速度按流式时长加权，不混入工具等待或无计时样本",  () => {
	const tps = new TpsEstimator();
	tps.startTurn();
	tps.startMessage(1_000, undefined);
	tps.observe(3_000, "", 10, 0);
	tps.observe(4_000, "", 100, 0);
	tps.endMessage(100, true);
	tps.startMessage(44_000, undefined); // 两条消息之间等待工具。
	tps.observe(47_000, "", 5, 0);
	tps.observe(50_000, "", 600, 0);
	tps.endMessage(600, true);
	tps.startMessage(65_000, undefined, 10_000); // 非流式，仅用于计数。
	assert.equal(tps.endMessage(10_000, true), 10_000);
	assert.equal(tps.turnSpeed, 175, "700 token / 4 秒，排除首字、工具等待及非流式");
	assert.equal(tps.liveSpeed, undefined, "任务平均不能用来驱动实时微波");
	assert.equal(tps.ttftMs, 3_000, "工具往返不中途覆盖首字");
	tps.startTurn();
	assert.equal(tps.turnSpeed, undefined, "新一轮不显示上一轮的平均速度");
});

test("classifyPanelMouse：坐标换算与判定（滚轮 / 下拉 / 箭头 / 值 / 改名 / 交还 pi）", async () => {
	const { classifyPanelMouse, dropdownInnerWidth } = await import(
		"../extensions/ui-style.modules/info-panel-mouse.ts"
	);
	const { ARROW_LEFT, ARROW_ZONE, DROPDOWN_PAD } = await import(
		"../extensions/ui-style.modules/info-panel-view.ts"
	);
	const { visibleWidth } = await import("@earendil-works/pi-tui");

	// 布局：viewport 10、top 0、20 行；第 0 行不可编辑、第 1 行模型、第 2 行会话名。
	const layout = {
		viewport: 10,
		top: 0,
		rowCount: 20,
		width: 60,
		hits: [{}, { field: "model", arrowsCol: 0, valueCol: 8 }, { field: "name", valueCol: 6 }],
	};
	const ev = (over: Record<string, unknown>) => ({ type: "press", button: "left", x: 0, y: 1, ...over });

	// ① 滚轮：只滚面板，delta 原样带走
	assert.deepEqual(classifyPanelMouse(ev({ type: "wheel", wheelDelta: -3 }), layout), {
		kind: "scroll",
		delta: -3,
	});

	// ② 非点击类 / 非左键 / 标题与底边框 / 行不存在 → 交还 pi（undefined 语义）
	assert.equal(classifyPanelMouse(ev({ type: "move" }), layout).kind, "none");
	assert.equal(classifyPanelMouse(ev({ button: "right" }), layout).kind, "none");
	assert.equal(classifyPanelMouse(ev({ y: 0 }), layout).kind, "none", "标题行不是内容行");
	assert.equal(classifyPanelMouse(ev({ y: 11 }), layout).kind, "none", "底边框之外");
	assert.equal(classifyPanelMouse(ev({ y: 1 }), { ...layout, hits: [] }).kind, "none", "缺少 hits 的布局行不命中");

	// ③ 命中不可编辑行 → handled:false（不是 none：坐标是认过的）
	assert.equal(classifyPanelMouse(ev({ y: 1 }), { ...layout, hits: [{}] }).kind, "handled-false");

	// ④ 箭头区：按可见宽度算，左侧/右侧方向不同；超出箭头区则不算快切
	const arrowsAbs = ROW_PREFIX_WIDTH; // arrowsCol(0) + 正文前缀
	assert.deepEqual(classifyPanelMouse(ev({ y: 2, x: arrowsAbs }), layout), {
		kind: "arrow",
		field: "model",
		direction: -1,
	});
	assert.deepEqual(classifyPanelMouse(ev({ y: 2, x: arrowsAbs + visibleWidth(ARROW_LEFT) }), layout), {
		kind: "arrow",
		field: "model",
		direction: 1,
	});
	const beyondZone = classifyPanelMouse(ev({ y: 2, x: arrowsAbs + visibleWidth(ARROW_ZONE) + 1 }), layout);
	assert.equal(beyondZone.kind, "focus", "箭头区之外就是普通行点击");

	// ⑤ 点的列在值的右半边 → 模型/思考直接展开下拉
	assert.deepEqual(classifyPanelMouse(ev({ y: 2, x: 8 + ROW_PREFIX_WIDTH }), layout), {
		kind: "open-dropdown",
		field: "model",
	});

	// ⑥ 会话名：双击（或点值）改名，offset 相对值的起点
	assert.deepEqual(classifyPanelMouse(ev({ y: 3, x: 6 + ROW_PREFIX_WIDTH + 2, clickCount: 2 }), layout), {
		kind: "rename",
		selectAll: true,
		offset: 2,
	});
	assert.deepEqual(classifyPanelMouse(ev({ y: 3, x: 6 + ROW_PREFIX_WIDTH }), layout), {
		kind: "rename",
		selectAll: false,
		offset: 0,
	});

	// ⑦ 普通行点击（值左边）→ 聚焦
	assert.deepEqual(classifyPanelMouse(ev({ y: 2, x: 1 }), layout), { kind: "focus", field: "model" });

	// ⑧ 下拉打开时：区域内转发（x 扣两层前缀、y 相对列表、宽度按内容区算），区域外滚轮/点击/其它各走各的
	const withDropdown = { ...layout, dropdown: { start: 2, end: 5 } };
	const dropdownTop = 2 + 1; // start - top + 1
	const forward = classifyPanelMouse(ev({ y: dropdownTop + 1, x: 10 }), withDropdown);
	assert.equal(forward.kind, "dropdown-forward");
	if (forward.kind === "dropdown-forward") {
		assert.deepEqual(forward.point, {
			x: 10 - ROW_PREFIX_WIDTH - DROPDOWN_PAD - 2,
			y: 0,
			width: dropdownInnerWidth(60 - FRAME_EXTRA),
			height: 3,
		});
	}
	assert.deepEqual(classifyPanelMouse(ev({ type: "wheel", wheelDelta: 2, y: 9 }), withDropdown), {
		kind: "scroll",
		delta: 2,
	});
	assert.equal(classifyPanelMouse(ev({ y: 9 }), withDropdown).kind, "dropdown-close");
	assert.equal(classifyPanelMouse(ev({ type: "click", y: 9 }), withDropdown).kind, "handled");
});

test("信息面板下拉：选项生成 / 过滤 / 过滤后选中项位置 / 可见行数", async () => {
	const { dropdownItemsFor, filterDropdownItems, preservedIndex, dropdownCapacity } = await import(
		"../extensions/ui-style.modules/info-panel-dropdown.ts"
	);
	const baseView = {
		models: [
			{ id: "a", provider: "p", contextWindow: 200000, reasoning: true },
			{ id: "b", provider: "q" },
		],
		model: { id: "a", provider: "p", reasoning: true },
	};

	// 模型项：说明行 = provider · 上下文窗口 · ⚡（推理模型才带 ⚡）
	const models = dropdownItemsFor(baseView as never, "model");
	assert.equal(models.length, 2);
	assert.equal(models[0].value, "p/a", "value 是 provider/id");
	assert.ok(models[0].description.includes("p") && models[0].description.includes("⚡"), models[0].description);
	assert.ok(models[0].description.includes("200k"), `上下文窗口要缩写：${models[0].description}`);
	assert.ok(!models[1].description.includes("⚡"), "非推理模型不带 ⚡");

	// 思考项：按模型能力过滤（非推理模型只有 off），说明是中文名
	const thinking = dropdownItemsFor(baseView as never, "thinking");
	assert.ok(thinking.some((item) => item.value === "medium"), "推理模型应有 medium");
	assert.equal(thinking.find((item) => item.value === "medium")?.description, "中");
	const offOnly = dropdownItemsFor(
		{ models: [], model: { id: "x", provider: "y", reasoning: false } } as never,
		"thinking",
	);
	assert.deepEqual(offOnly.map((item) => item.value), ["off"], "非推理模型只有 off");
	assert.deepEqual(dropdownItemsFor(baseView as never, "name"), [], "会话名不是下拉字段");

	// 过滤：空查询原样、命中、无匹配返回空（不能回退全量）
	assert.deepEqual(filterDropdownItems(models, ""), models);
	const filtered = filterDropdownItems(models, "q/b");
	assert.deepEqual(filtered.map((item) => item.value), ["q/b"], `按 value 也要能过滤：${JSON.stringify(filtered)}`);
	assert.deepEqual(filterDropdownItems(models, "zzzz"), [], "无匹配必须返回空数组");

	// 选中项位置：同名项保留、消失回第 0、空结果 -1
	assert.equal(preservedIndex(models, "q/b"), 1);
	assert.equal(preservedIndex(models, "不存在"), 0);
	assert.equal(preservedIndex([], "p/a"), -1);

	// 可见行数：默认 8，终端矮了跟着缩，最低 3
	assert.equal(dropdownCapacity(60), 8);
	assert.equal(dropdownCapacity(22), 6);
	assert.equal(dropdownCapacity(10), 3);
});

test("buildSessionInfoRows：窄宽度下不超宽，长会话名被截断", () => {
	const model = { id: "very-long-model-name-here", provider: "some-provider", contextWindow: 200000, reasoning: true };
	const view = {
		model,
		thought: "xhigh",
		models: [model],
		modelIndex: 0,
		sessionName: "一个很长很长的会话名字用来测试截断行为",
		cwd: "/home/somewhere/very/deep/path/to/project",
		gitBranch: "main",
		stats: {
			...emptyStats(),
			cost: 1.234,
			cacheHitRate: 92.5,
			hasCache: true,
			totalTokens: 99999,
			promptTokens: 90000,
			inputTokens: 4000,
			outputTokens: 2000,
			cacheReadTokens: 93000,
			cacheWriteTokens: 999,
			turnCount: 6,
			activeMs: 5_000,
			wallMs: 60_000,
		},
		entryCount: 12,
		usageByKind: [
			{ kind: "subagent", cost: 0.1234, totalTokens: 1500, count: 2 },
			{ kind: "cache_warm", cost: 0.0012, totalTokens: 300, count: 5 },
		],
	};
	for (const width of [24, 40, 72, 80, 120]) {
		const lines = buildSessionInfoRows(view, plainTheme, width).map((row) => row.text);
		for (const line of lines) {
			assert.ok(visibleWidth(line) <= width, `width=${width} 超宽：${visibleWidth(line)}\n${stripAnsi(line)}`);
		}
	}
	const wide = buildSessionInfoRows(view, plainTheme, 100).map((row) => stripAnsi(row.text)).join("\n");
	assert.ok(wide.includes("xhigh"), wide);
	// 概览：创建（无 createdAt 时退回 wallMs → 1 m 0 s）+ 目录 + 分支
	assert.ok(wide.includes("1 m 0 s"), wide);
	assert.ok(wide.includes("创建"), wide);
	assert.ok(wide.includes("目录"), wide);
	assert.ok(wide.includes("main"), wide);
	// Token 三件套与缓存三件套
	assert.ok(wide.includes("输入"), wide);
	assert.ok(wide.includes("输出"), wide);
	assert.ok(wide.includes("总计"), wide);
	assert.ok(wide.includes("命中率"), wide);
	assert.ok(wide.includes("92.5%"), wide);
	// 费用与来源拆分
	assert.ok(wide.includes("费用"), wide);
	assert.ok(wide.includes("￥8.88"), wide);
	// 费用来源：外部用量按 kind 拆分（subagent → 代理，cache_warm → 预热）
	assert.ok(wide.includes("代理"), wide);
	assert.ok(wide.includes("￥0.89"), wide);
	assert.ok(wide.includes("预热"), wide);
	assert.ok(wide.includes("2 次"), wide);
	// 上下文/资源清单已拆走；流式状态 / 会话 id 仍不在面板里
	assert.ok(!wide.includes("6.2%"), wide);
	assert.ok(!wide.includes("生成中"), wide);
	assert.ok(!wide.includes("01JC"), wide);
});

test("messageChars oracle：字符口径与 pi 的 estimateTokens 逐条一致", () => {
	const messages = [
		{
			role: "system",
			content: "",
			sections: { preamble: "x".repeat(100), tools: "- a", project_context: "y".repeat(50) },
			toolsAdded: [{ name: "read" }, { name: "bash" }],
		},
		{ role: "user", content: [{ type: "text", text: "hello" }, { type: "image", data: "" }] },
		{
			role: "assistant",
			content: [
				{ type: "thinking", thinking: "hmm" },
				{ type: "text", text: "ok" },
				{ type: "toolCall", name: "read", arguments: { path: "/x" } },
			],
		},
		{ role: "toolResult", content: [{ type: "text", text: "file body" }] },
		{ role: "bashExecution", command: "ls", output: "a\nb" },
		{ role: "compactionSummary", summary: "summary text" },
	];
	for (const message of messages) {
		assert.equal(
			Math.ceil(messageChars(message) / 4),
			estimateTokens(message as never),
			`${message.role} 的字符口径与 pi 漂移`,
		);
	}
});

test("messageChars oracle：`!!`（excludeFromContext）不计入", () => {
	const excluded = { role: "bashExecution", command: "ls", output: "x".repeat(400), excludeFromContext: true };
	const plain = { role: "bashExecution", command: "ls", output: "x".repeat(400) };
	assert.equal(messageChars(excluded), 0, "!! 的字符数应为 0");
	// pi 自己的 `estimateTokens` 从 1.9 起不再看 excludeFromContext（而 `convertToLlm`
	// 仍会把 `!!` 整条跳过），所以这条是**外部假设**、按版本断言：1.6.x 为 0，
	// 1.9.x 起计入（402 字符 / 4 = 101）。本仓库自己的口径始终是 0。
	const piTokens = estimateTokens(excluded as never);
	assert.ok(
		piTokens === 0 || piTokens === 101,
		`pi 的 estimateTokens 对 !! 的口径又变了：${piTokens}（1.6 为 0，1.9 起计入）`,
	);
	assert.equal(messageChars(plain), 402, "普通 ! 命令仍计 2 + 400");
});

test("上下文图表 12 色各有一个不重复、够拉得开的分类色", () => {
	const entries = Object.entries(CONTEXT_CHART_COLORS);
	assert.equal(entries.length, 12);
	const keys = new Set(entries.map(([key]) => key));
	assert.equal(keys.size, 12, "分类色的键不能重复");
	const values = new Set(entries.map(([, rgb]) => rgb.join(",")));
	assert.equal(values.size, 12, "分类色不能重复");
	// 两两 RGB 欧氏距离 ≥ 30：并排的两条不能看起来像同一个颜色
	for (let i = 0; i < entries.length; i++) {
		for (let j = i + 1; j < entries.length; j++) {
			const a = entries[i]![1];
			const b = entries[j]![1];
			const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
			assert.ok(
				distance >= 30,
				`${entries[i]![0]} 与 ${entries[j]![0]} 的颜色太近（${distance.toFixed(0)}）`,
			);
		}
	}
});

test("thinkingBorderRgb：off/未知用默认色，minimal·low 青，medium·high 黄，xhigh·max 红", () => {
	assert.equal(thinkingBorderRgb("off"), undefined, "off 用终端默认边框色");
	assert.equal(thinkingBorderRgb(undefined), undefined);
	assert.equal(thinkingBorderRgb("bogus"), undefined);
	assert.deepEqual(thinkingBorderRgb("minimal"), [99, 187, 208]);
	assert.deepEqual(thinkingBorderRgb("low"), [99, 187, 208]);
	assert.deepEqual(thinkingBorderRgb("medium"), [227, 179, 65]);
	assert.deepEqual(thinkingBorderRgb("high"), [227, 179, 65]);
	assert.deepEqual(thinkingBorderRgb("xhigh"), [240, 63, 36]);
	assert.deepEqual(thinkingBorderRgb("max"), [240, 63, 36]);
});

test("supportedThinkingLevels / modelLabel：档位过滤与显示名", () => {
	assert.deepEqual(supportedThinkingLevels({ id: "m", provider: "p", reasoning: false }), ["off"]);
	assert.deepEqual(supportedThinkingLevels(undefined), ["off"]);
	assert.deepEqual(supportedThinkingLevels({ id: "m", provider: "p", reasoning: true }), [
		"off",
		"minimal",
		"low",
		"medium",
		"high",
	]);
	assert.deepEqual(
		supportedThinkingLevels({
			id: "m",
			provider: "p",
			reasoning: true,
			thinkingLevelMap: { low: null, xhigh: "high", max: "high" },
		}),
		["off", "minimal", "medium", "high", "xhigh", "max"],
	);
	assert.equal(modelLabel({ id: "x", provider: "y" }), "x (y)");
	assert.equal(modelLabel(undefined), "no-model");
});

test("framePanel：边框与所有行等宽，过长的行被截断", () => {
	const rows = [
		{ text: "短" },
		{ text: "x".repeat(500) },
		{ text: "", field: "name" as const },
	];
	for (const inner of [20, 42, 74]) {
		const lines = framePanel(rows, inner, plainTheme, "会话信息", "↑↓ 选择 · Esc 关闭", 3, 0);
		assert.equal(lines.length, 5, "内容 3 行 → 上下边框各 1 行");
		for (const line of lines) {
			assert.equal(visibleWidth(line), inner + 4, `宽度不一致：${visibleWidth(line)}`);
		}
		// 底边提示水平居中：左右填充差不超过 1
		const bottom = lines[lines.length - 1]!;
		const matched = /^╰(─*) (.*?) (─*)╯$/u.exec(bottom);
		assert.ok(matched, `底边格式不对：${bottom}`);
		assert.ok(Math.abs(matched![1]!.length - matched![3]!.length) <= 1, `提示未居中：${bottom}`);
	}
});

test("信息面板：颜色全部走主题 token（不再硬编码灰阶），色条保留分类色", () => {
	// 用零宽的 OSC 标记代替真实颜色：既能断言"用了哪个 token"，又不影响行宽，
	// 不会因为标记本身把行撑宽、被 truncateToWidth 截掉。
	const themed = {
		fg: (token: string, text: string) => `\u001b]777;${token}\u0007${text}`,
	};
	const model = { id: "m", provider: "p", contextWindow: 100_000, reasoning: true };
	const view = {
		model,
		thought: "high",
		models: [model],
		modelIndex: 0,
		sessionName: "主题色用例",
		cwd: "/tmp",
		entryCount: 1,
		stats: { ...emptyStats(), cacheHitRate: 0 },
	};
	const rows = buildSessionInfoRows(view as never, themed as never, 60);
	const text = rows.map((row) => row.text).join("\n");
	for (const token of ["text", "muted", "dim"]) {
		assert.ok(text.includes(`]777;${token}\u0007`), `应使用主题 token ${token}`);
	}
	// 旧实现写死的灰阶（灰标签 / 深灰标题）与"思考档位"的天蓝：都不该再出现。
	for (const rgb of ["38;2;128;128;128", "38;2;110;110;110", "38;2;125;211;252"]) {
		assert.ok(!text.includes(rgb), `不该再硬编码 ${rgb}：\n${text}`);
	}
	// 思考档位与其它值同色（主题 text），不再按档位上色
	assert.ok(text.includes("]777;text\u0007high"), `思考档位应走 text 色：\n${text}`);

	// 边框 / 标题 / 底部提示也走主题
	const framedLines = framePanel(rows, 60, themed as never, "会话信息", "hint", 20, 0);
	const framed = framedLines.join("\n");
	assert.ok(framed.includes("]777;borderMuted\u0007"), "边框应用 borderMuted");
	assert.ok(framed.includes("]777;accent\u0007"), "标题应用 accent");
	assert.ok(framed.includes("]777;muted\u0007"), "底部提示应用 muted");
	// 标题行 / 底边不再用旧的天蓝强调色（正文里的思考档位色不算）
	const frameOnly = `${framedLines[0]}\n${framedLines[framedLines.length - 1]}`;
	assert.ok(!frameOnly.includes("38;2;125;211;252"), `边框/标题不该再硬编码天蓝：\n${frameOnly}`);
});

test("所有 openOverlay 浮窗共用 framePanel：边框唯一灰 / 标题主色 / 提示唯一灰",  () => {
	// 用零宽 OSC 标记替代真实颜色，断言用的是哪个主题 token（不影响行宽）。
	const themed = { fg: (token: string, text: string) => `\u001b]777;${token}\u0007${text}` };
	const tui = { requestRender() {}, terminal: { rows: 40, columns: 100 } };
	const spec = { title: "上下文", lines: ["行一", "行二"] };
	const view = new OverlayPanelView(tui as never, themed as never, spec as never, () => {});
	view.setBoxCap(20);
	const out = view.render(60).join("\n");
	assert.ok(out.includes("]777;borderMuted\u0007"), "边框应用 borderMuted（→唯一灰）");
	assert.ok(out.includes("]777;accent\u0007"), "标题应用 accent（→主色）");
	assert.ok(out.includes("]777;muted\u0007"), "底部提示应用 muted（→唯一灰）");
});

test("panelInnerWidth：夹在上下限之间，且受终端宽度约束（窄终端允许小于 MIN_INNER）",  () => {
	assert.equal(terminalInnerWidth(120), 112, "内宽 = 终端 − 边框 4 − 边距 4");
	assert.equal(terminalInnerWidth(8), 1, "扣完为 0/负数时取 1");
	assert.equal(panelInnerWidth(10, 120), 54);
	assert.equal(panelInnerWidth(1000, 120), 74);
	assert.equal(panelInnerWidth(1000, 64), 56);
	// 窄终端：MIN_INNER=54 只在"终端够宽"时生效，否则面板会比终端还宽
	// （全屏被裁掉右边、普通模式 pi-tui 直接抛 "exceeds terminal width"）。
	assert.equal(panelInnerWidth(1000, 50), 42);
	assert.equal(panelInnerWidth(1000, 30), 22);
	for (const cols of [10, 20, 30, 50, 58, 80, 200]) {
		const inner = panelInnerWidth(1000, cols);
		assert.ok(inner >= 1, `cols=${cols} 内宽应 ≥1，实际 ${inner}`);
		assert.ok(
			inner <= Math.max(1, cols - 8),
			`cols=${cols} 面板（内宽+4 边框）不该比终端宽：inner=${inner}`,
		);
	}
});

test("cursorAtColumn：点击列换算成字符下标（含宽字符）", () => {
	const ascii = Array.from("abcdef");
	// column = 点击处左侧有多少列 → 光标下标
	assert.equal(cursorAtColumn(ascii, 0), 0);
	assert.equal(cursorAtColumn(ascii, 1), 1);
	assert.equal(cursorAtColumn(ascii, 2), 2);
	assert.equal(cursorAtColumn(ascii, 99), 6);
	// 中文每个字两列
	const cjk = Array.from("会话名");
	assert.equal(cursorAtColumn(cjk, 1), 0);
	assert.equal(cursorAtColumn(cjk, 2), 1);
	assert.equal(cursorAtColumn(cjk, 4), 2);
	assert.equal(cursorAtColumn(cjk, 6), 3);
});

test("buildSessionInfoRows：下拉行插在字段行之后并带标记", () => {
	const model = { id: "m", provider: "p", reasoning: true };
	const view = {
		model,
		thought: "high",
		models: [model, { id: "n", provider: "p", reasoning: true }],
		modelIndex: 0,
		sessionName: "s",
		cwd: "/tmp",
		stats: { ...emptyStats(), cacheHitRate: undefined },
		entryCount: 0,
		resources: { skills: [], extensions: [], mcp: [] },
	};
	const rows = buildSessionInfoRows(view, plainTheme, 60, {
		dropdown: { after: "model", lines: ["DROP-1", "DROP-2"] },
	});
	const modelRow = rows.findIndex((row) => row.field === "model");
	assert.equal(rows[modelRow + 1]?.text, "DROP-1");
	assert.equal(rows[modelRow + 1]?.dropdown, true);
	assert.equal(rows[modelRow + 2]?.text, "DROP-2");
	assert.equal(rows[modelRow + 3]?.field, "thinking", "下拉之后应回到下一个字段行");

	// 箭头列：在值之后、行尾之前
	const arrows = rows[modelRow]?.arrowsCol;
	assert.ok(typeof arrows === "number" && arrows > 0, "模型行应有箭头列");
});

test("buildSessionInfoRows：只有一项可选时不画箭头", () => {
	const model = { id: "m", provider: "p", reasoning: false };
	const view = {
		model,
		thought: "off",
		models: [model],
		modelIndex: 0,
		sessionName: "s",
		cwd: "/tmp",
		stats: { ...emptyStats(), cacheHitRate: undefined },
		entryCount: 0,
		resources: { skills: [], extensions: [], mcp: [] },
	};
	const rows = buildSessionInfoRows(view, plainTheme, 60);
	for (const row of rows) {
		assert.equal(row.arrowsCol, undefined, "无可选项时不应有箭头");
	}
});

test("bash-exec 显示上限按 UTF-8 真实字节算，且切尾不切代理对", async () => {
	const { utf8Bytes, tailByBytes } = await import(
		"../extensions/ui-style.modules/bash-exec.ts"
	);
	// 早先用 line.length（UTF-16 code unit），CJK 会被当成 ASCII 的三分之一
	assert.equal(utf8Bytes("abc"), 3);
	assert.equal(utf8Bytes("中文"), 6);
	assert.equal(utf8Bytes("🐱"), 4);
	assert.equal(utf8Bytes("a🐱中"), 8);

	const line = `${"a".repeat(10)}🐱`;
	const tail = tailByBytes(line, 11);
	assert.ok(utf8Bytes(tail) <= 11, `字节数应 <= 11，实际 ${utf8Bytes(tail)}`);
	assert.ok(tail.endsWith("🐱"), `应保留完整的结尾 emoji：${JSON.stringify(tail)}`);
	assert.ok(!/\p{Cs}/u.test(tail), `不应留下孤立代理：${JSON.stringify(tail)}`);
	// 上限足够时不改动内容
	assert.equal(tailByBytes(line, 100), line);
	assert.equal(tailByBytes("中文中文", 7), "中文", "7 字节只装得下最后两个汉字");
});

test("edit-preview：与 pi edit 同语义（多编辑/fuzzy/唯一命中/重叠）", () => {
	assert.deepEqual(getPreviewInput({ path: "a", oldText: "x", newText: "y" }), {
		path: "a",
		edits: [{ oldText: "x", newText: "y" }],
	});
	assert.equal(getPreviewInput({ path: "a" }), undefined);

	const exact = applyPreviewEdits("a\nb\nc", [
		{ oldText: "a", newText: "A" },
		{ oldText: "c", newText: "C" },
	]);
	assert.ok(!("error" in exact));
	assert.equal(exact.content, "A\nb\nC");

	// 智能引号走 fuzzy 归一化
	const fuzzy = applyPreviewEdits("const s = “hello”;", [{ oldText: '"hello"', newText: '"bye"' }]);
	assert.ok(!("error" in fuzzy));
	assert.equal(fuzzy.content, 'const s = "bye";');
	assert.equal(normalizeForFuzzyMatch("“a”"), '"a"');

	const duplicate = applyPreviewEdits("aa", [{ oldText: "a", newText: "b" }]);
	assert.ok("error" in duplicate && duplicate.error.includes("不唯一"), JSON.stringify(duplicate));

	// 自重叠 needle 与 pi 的 split 计数一致（"aaa" 里的 "aa" 只算一次）
	const selfOverlap = applyPreviewEdits("aaa", [{ oldText: "aa", newText: "b" }]);
	assert.ok(!("error" in selfOverlap), JSON.stringify(selfOverlap));
	assert.equal(selfOverlap.content, "ba");

	const overlap = applyPreviewEdits("abcd", [
		{ oldText: "abc", newText: "x" },
		{ oldText: "bcd", newText: "y" },
	]);
	assert.ok("error" in overlap && overlap.error.includes("重叠"), JSON.stringify(overlap));

	const empty = applyPreviewEdits("abc", [{ oldText: "", newText: "x" }]);
	assert.ok("error" in empty && empty.error.includes("为空"), JSON.stringify(empty));

});

test("阅读辅助：回复首行在视口内时向下扫，高于视口时向上扫", () => {
	assert.equal(replyStartScrollDirection(30, 20), -1);
	assert.equal(replyStartScrollDirection(10, 20), 1);
	assert.equal(replyStartScrollDirection(20, 20), -1);
});

test("mapMouseToRaw：窄屏不换算 / 无布局按正文位移近似 / 有布局按 lineShift 与 rawLineOf", async () => {
	const { mapMouseToRaw } = await import("../extensions/ui-style.modules/assistant.ts");
	const ev = (x: number, y: number, width: number) => ({ x, y, width });

	// 窄屏（<= GUTTER + 2）走原生渲染，坐标不该再减缩进。
	assert.equal(mapMouseToRaw(ev(10, 2, GUTTER + 2), undefined), undefined, "窄屏必须原样转发");
	assert.equal(mapMouseToRaw(ev(10, 2, Number.NaN), undefined), undefined, "非法宽度必须原样转发");

	// 没有布局：按正文位移近似，且负坐标钳到 0。
	assert.deepEqual(mapMouseToRaw(ev(10, 2, 80), undefined), { x: 10 - GUTTER, y: 2, width: 80 - GUTTER });
	assert.deepEqual(
		mapMouseToRaw(ev(0, 2, 80), undefined),
		{ x: 0, y: 2, width: 80 - GUTTER },
		"点在图标左侧时不能把负坐标传给子组件",
	);

	// 有布局：y 找回原始行、x 用该行的位移换算，并把原始高度一起带上。
	const layout = { rawLineOf: [5, 6], lineShift: [2, GUTTER], rawHeight: 9 };
	assert.deepEqual(mapMouseToRaw(ev(4, 0, 80), layout), { x: 2, y: 5, width: 80 - GUTTER, height: 9 });
	assert.deepEqual(mapMouseToRaw(ev(4, 1, 80), layout), {
		x: 4 - GUTTER,
		y: 6,
		width: 80 - GUTTER,
		height: 9,
	});
	// 越界行（布局里没有）→ 退近似，且不能带 height。
	assert.deepEqual(mapMouseToRaw(ev(4, 7, 80), layout), { x: 4 - GUTTER, y: 7, width: 80 - GUTTER });
});

test("#5 stripBackgroundSgr：47 / 100 / 48;2 与非法 mode", () => {
	const cases = [
		// 普通背景色被剥掉，前景保留
		["\x1b[47mtext\x1b[49m", "\x1b[47m"],
		["\x1b[100mtext\x1b[49m", "\x1b[100m"],
		["\x1b[48;2;1;2;3mtext\x1b[49m", "\x1b[48;2;1;2;3m"],
	];
	for (const [input, stripped] of cases) {
		const out = stripBackgroundSgr(input);
		assert.ok(!out.includes(stripped), `应剥掉 ${JSON.stringify(stripped)}：${JSON.stringify(out)}`);
	}
	// 非法 mode：无法安全解析 → 整段原样保留（以前 48 会丢掉尾部、把前景参数吞掉）
	const illegal = stripBackgroundSgr("\x1b[48;9;31mred");
	assert.ok(illegal.includes("48;9;31"), `整段应保留：${JSON.stringify(illegal)}`);
	// 同一条 SGR 里前面已剥过背景、尾部是非法 mode 时，尾部参数也不能丢
	const mixed = stripBackgroundSgr("\x1b[41;48;9;31mred");
	assert.ok(mixed.includes("31"), `foreground 31 必须保留：${JSON.stringify(mixed)}`);
	assert.ok(!/\[41m|;41/.test(mixed), `背景 41 仍应剥掉：${JSON.stringify(mixed)}`);
});

test("patchPrototypeSlots / unpatchPrototypeSlots：打补丁替换方法，unpatch 恢复原方法", () => {
	const proto = { greet: () => "hi" };
	const original = proto.greet;
	const patched = () => "patched";
	patchPrototypeSlots(proto, "t", { greet: patched });
	assert.equal(proto.greet, patched);
	assert.equal(proto.greet(), "patched");
	unpatchPrototypeSlots(proto, "t", ["greet"]);
	assert.equal(proto.greet, original);
	assert.equal(proto.greet(), "hi");
});

test("patchPrototypeSlots：连续 patch 两次是 no-op，original 不被覆盖", () => {
	const originalA = () => 1;
	const originalB = () => 2;
	const proto = { a: originalA, b: originalB };
	const implA = () => 10;
	const implB = () => 20;
	patchPrototypeSlots(proto, "t", { a: implA, b: implB });
	patchPrototypeSlots(proto, "t", { a: implA, b: implB });
	assert.equal(proto.a, implA);
	assert.equal(proto.b, implB);
	// original 仍是最初的原方法（不能是我们自己打上去的补丁，否则 unpatch 恢复不回 pi）
	const record = proto as Record<string, unknown>;
	assert.equal(record["t:original:a"], originalA);
	assert.equal(record["t:original:b"], originalB);
	unpatchPrototypeSlots(proto, "t", ["a", "b"]);
	assert.equal(proto.a, originalA);
	assert.equal(proto.b, originalB);
});

test("patchPrototypeSlots：槽位被第三方改写后 unpatch 不动它，标志清干净", () => {
	const proto = { a: () => 1 } as Record<string, unknown>;
	patchPrototypeSlots(proto, "t", { a: () => 10 });
	const foreign = () => 99;
	proto.a = foreign;
	unpatchPrototypeSlots(proto, "t", ["a"]);
	assert.equal(proto.a, foreign, "第三方函数不能被覆盖回原方法");
	// 失权路径也必须清标志，否则 /reload 再次 patch 会读到残留的 original
	for (const key of ["t:a", "t:original:a", "t:patched:a"]) {
		assert.equal(key in proto, false, `失权路径必须清掉 ${key}`);
	}
	// 标志清干净之后再次 patch 正常工作（这次 original 记的是第三方函数）
	const impl2 = () => 20;
	patchPrototypeSlots(proto, "t", { a: impl2 });
	assert.equal(proto.a, impl2);
	unpatchPrototypeSlots(proto, "t", ["a"]);
	assert.equal(proto.a, foreign);
});

test("patchPrototypeSlots：patch 中途部分失权，unpatch 只恢复仍持有的槽位", () => {
	const originalA = () => 1;
	const originalB = () => 2;
	const proto = { a: originalA, b: originalB } as Record<string, unknown>;
	patchPrototypeSlots(proto, "t", { a: () => 10, b: () => 20 });
	const foreign = () => 99;
	proto.a = foreign;
	const restored = unpatchPrototypeSlots(proto, "t", ["a", "b"]);
	assert.equal(restored, true, "至少收回了 b");
	assert.equal(proto.a, foreign, "失权的 a 保持第三方函数");
	assert.equal(proto.b, originalB, "仍持有的 b 恢复原方法");
});

test("patchPrototypeSlots 用在共享对象上（命令菜单 selectedText）：接管不叠层，unpatch 回原函数", () => {
	const calls: string[] = [];
	const listTheme = {
		selectedText: (text: string): string => {
			calls.push(`pi:${text}`);
			return text;
		},
	};
	const original = listTheme.selectedText;
	// 每构造一个编辑器就打一次（同一主题实例下反复 /new、/resume 会反复构造）。
	const wrap = (): void => {
		const base = prototypeOriginal(listTheme, "ui-style:select-list", "selectedText");
		patchPrototypeSlots(listTheme, "ui-style:select-list", {
			selectedText: (text: string): string => {
				calls.push("ui");
				return base(text);
			},
		});
	};
	wrap();
	wrap();
	wrap();
	listTheme.selectedText("命令");
	assert.deepEqual(calls, ["ui", "pi:命令"], `只能包一层，实际调用序列：${calls.join(",")}`);
	unpatchPrototypeSlots(listTheme, "ui-style:select-list", ["selectedText"]);
	assert.equal(listTheme.selectedText, original, "unpatch 后必须回到 pi 的原函数");
	calls.length = 0;
	listTheme.selectedText("再命令");
	assert.deepEqual(calls, ["pi:再命令"], "unpatch 后不能再经过包装");
});

test("patchMapSlots：写入后可逆，原本没有的条目还原时删掉", () => {
	const map = new Map<string, string>([["userMessageText", "pi-fg"]]);
	patchMapSlots(map, { userMessageText: "ui-fg", userMessageBg: "ui-bg" });
	assert.equal(map.get("userMessageText"), "ui-fg");
	assert.equal(map.get("userMessageBg"), "ui-bg");
	assert.equal(unpatchMapSlots(map, ["userMessageText", "userMessageBg"]), true);
	assert.equal(map.get("userMessageText"), "pi-fg", "原有条目恢复原值");
	assert.equal(map.has("userMessageBg"), false, "原本没有的条目必须删除而不是留 undefined");
	// 记账不能落到被补的 Map 里（否则会被当成 token 读出来）。
	assert.deepEqual([...map.keys()], ["userMessageText"], "Map 里不能出现任何记账键");
});

test("patchMapSlots：重复写幂等，original 不会被自己的值覆盖；换值只更新 patched", () => {
	const map = new Map<string, string>([["t", "pi"]]);
	patchMapSlots(map, { t: "ui-1" });
	patchMapSlots(map, { t: "ui-1" });
	patchMapSlots(map, { t: "ui-2" });
	assert.equal(map.get("t"), "ui-2");
	unpatchMapSlots(map);
	assert.equal(map.get("t"), "pi", "original 必须始终是 pi 的原值");
});

test("patchMapSlots：失权（第三方改写）后 unpatch 不动它，清账后可重新接管", () => {
	const map = new Map<string, string>([["t", "pi"]]);
	patchMapSlots(map, { t: "ui" });
	map.set("t", "foreign");
	assert.equal(unpatchMapSlots(map, ["t"]), false, "失权的条目不算收回");
	assert.equal(map.get("t"), "foreign", "第三方值不能被覆盖");
	patchMapSlots(map, { t: "ui-again" });
	assert.equal(map.get("t"), "ui-again");
	unpatchMapSlots(map);
	assert.equal(map.get("t"), "foreign", "重新接管后的 original 是第三方值（像原型补丁一样）");
});

test("patchMapSlots：两张表各自记账，unpatch 互不影响", () => {
	const fg = new Map<string, string>([["t", "fg-pi"]]);
	const bg = new Map<string, string>([["t", "bg-pi"]]);
	patchMapSlots(fg, { t: "fg-ui" });
	patchMapSlots(bg, { t: "bg-ui" });
	unpatchMapSlots(fg);
	assert.equal(fg.get("t"), "fg-pi");
	assert.equal(bg.get("t"), "bg-ui", "另一张表的补丁必须还在");
	unpatchMapSlots(bg);
	assert.equal(bg.get("t"), "bg-pi");
});

test("computeSessionStats：缺 timestamp 的第二轮不从上一轮结束时间虚增 activeMs", () => {
	const entries = [
		{ type: "message", timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user" } },
		{ type: "message", timestamp: "2026-01-01T00:00:05.000Z", message: { role: "assistant" } },
		// 缺 timestamp 的用户消息：turnStart 必须归 0，而不是回退用上一轮的结束时间
		{ type: "message", message: { role: "user" } },
		{ type: "message", timestamp: "2026-01-01T00:00:10.000Z", message: { role: "assistant" } },
	];
	const stats = computeSessionStats(entries, Date.parse("2026-01-01T03:00:00.000Z"));
	assert.equal(stats.turnCount, 2);
	assert.equal(stats.activeMs, 5000, "只累计第一轮（5s），缺 timestamp 的第二轮不计");
	assert.equal(stats.wallMs, 10_000);
});

test("renderContextBar：填充格按「格子中点 <= percent」计（75% / 10 格 = 8 格）", () => {
	const filled = (bar: string) => (bar.match(/\u25A3/g) ?? []).length;
	// 10 格的中点是 5,15,...,95；<= 75 的有 8 格（边界 75 本身算填充）
	assert.equal(filled(renderContextBar(75, 10)), 8);
	assert.equal(filled(renderContextBar(0, 10)), 0);
	assert.equal(filled(renderContextBar(null, 10)), 0);
	assert.equal(filled(renderContextBar(undefined, 10)), 0);
	// 未知占用率也要画满 cells 个暗灰空心格
	assert.equal(visibleWidth(renderContextBar(null, 10)), 10);
});

test("chromeLine：CHROME_PAD + BOLD_ON + 内容 + BOLD_OFF", () => {
	assert.equal(chromeLine("内容"), `${CHROME_PAD}${BOLD_ON}内容${BOLD_OFF}`);
	assert.equal(chromeLine(""), `${CHROME_PAD}${BOLD_ON}${BOLD_OFF}`);
});

test("#1 ExtensionStatusText：插入序≠字母序时第二次调用命中缓存", () => {
	const cache = new ExtensionStatusText();
	const statuses = new Map([
		["zebra", "Z"],
		["alpha", "A"],
	]);
	assert.equal(cache.update(statuses), "A Z");
	assert.equal(cache.updates, 1);
	assert.equal(cache.update(statuses), "A Z");
	assert.equal(cache.updates, 1, "内容没变不应重算");

	// 值变了才重算
	statuses.set("zebra", "ZZ");
	assert.equal(cache.update(statuses), "A ZZ");
	assert.equal(cache.updates, 2);

	// 换一个新 Map（同内容、同插入序）也应命中
	const same = new Map([
		["zebra", "ZZ"],
		["alpha", "A"],
	]);
	assert.equal(cache.update(same), "A ZZ");
	assert.equal(cache.updates, 2, "换个 Map 但内容与插入序相同不应重算");

	// 插入序变了会重算一次（pi 的 getExtensionStatuses() 返回同一个 Map，
	// 插入序稳定；为省掉每帧排序，这里不做顺序无关比较）
	const reordered = new Map([
		["alpha", "A"],
		["zebra", "ZZ"],
	]);
	assert.equal(cache.update(reordered), "A ZZ");
	assert.equal(cache.updates, 3);
});

test("命中率与占用率的语义不能混：命中率不给红黄，占用率 ≥90 才红", () => {
	// 上下文占用（越高越糟）
	assert.equal(levelOf(12), "ok");
	assert.equal(levelOf(70), "warn");
	assert.equal(levelOf(99.2), "bad");
	assert.deepEqual(levelRgb(12), [58, 176, 140]);
	assert.deepEqual(levelRgb(75), [240, 148, 93]);
	assert.deepEqual(levelRgb(99.2), [240, 90, 70]);
	assert.deepEqual(levelRgb(99.2), LEVEL_COLORS.bad);

	// 命中率（越高越好，但只有"高"才高亮；低命中保持中性，不报警）
	assert.deepEqual(hitRateAccent(99.2), PALETTE_OK);
	assert.deepEqual(hitRateAccent(99.2), LEVEL_COLORS.ok);
	assert.equal(hitRateAccent(70), undefined);
	assert.equal(hitRateAccent(12), undefined);
});

test("stripHomePrefix：Linux 上大小写必须敏感（/HOME/x 不能被当成 home）",  () => {

	// 大小写敏感（Linux）：只有完全相同的前缀才算 home
	assert.equal(stripHomePrefix("/home/u/proj", "/home/u", false), "/proj");
	assert.equal(stripHomePrefix("/home/u", "/home/u", false), "");
	// 大小写不同 → 不是 home（这是原实现最坑的地方：/HOME/x 会被误缩成 ~/x）
	assert.equal(stripHomePrefix("/HOME/u/proj", "/home/u", false), undefined);
	assert.equal(stripHomePrefix("/Home/U/proj", "/home/u", false), undefined);

	// 大小写不敏感（Windows/macOS）：命中并且 rest 取原串（保留大小写）
	assert.equal(stripHomePrefix("/HOME/u/proj", "/home/u", true), "/proj");
	assert.equal(stripHomePrefix("/HOME/U/Proj", "/home/u", true), "/Proj");
});

test("stripHomePrefix：同前缀的兄弟目录不会被误缩",  () => {

	// /home/u2 不是 /home/u 的子路径
	assert.equal(stripHomePrefix("/home/u2/proj", "/home/u", false), undefined);
	// Windows 路径同理
	assert.equal(stripHomePrefix("C:\\Users\\x2\\a", "C:\\Users\\x", true), undefined);
	assert.equal(stripHomePrefix("C:\\Users\\x\\a", "C:\\Users\\x", true), "\\a");

	// shortenHome 走 HOME 常量：不在 home 下就原样返回
	assert.equal(shortenHome("/definitely/not/home/dir"), "/definitely/not/home/dir");
});

test("stripHomePrefix：home 末尾的分隔符不影响判断",  () => {

	assert.equal(stripHomePrefix("/home/u/a", "/home/u/", false), "/a");
	assert.equal(stripHomePrefix("/home/u", "/home/u/", false), "");
	// 根目录不能因为去尾分隔符变成空串
	assert.equal(stripHomePrefix("/etc/hosts", "/", false), "etc/hosts");
});

test("stripHomePrefix：toLowerCase 会改变长度时也不能错位",  () => {

	// "İ".toLowerCase() 是 2 个码点（i + 组合点），原实现用 toLowerCase().startsWith
	// 判断、再用 HOME.length 截原串，遇到这种字符下标就会错。
	const home = "/home/\u0130x";
	const path = "/home/\u0130x/proj";
	assert.equal(stripHomePrefix(path, home, false), "/proj");
	assert.equal(stripHomePrefix(path, home, true), "/proj");
	// 长度不足时直接不命中（不能越界切片）
	assert.equal(stripHomePrefix("/home/\u0130", home, false), undefined);
});

test("createSessionStatsComputer：只累加新增条目，结果与全量重算一致",  () => {

	const entry = (ts, role, input, output, cacheRead = 0) => ({
		type: "message",
		timestamp: ts,
		message: { role, usage: { input, output, cacheRead, cacheWrite: 0, cost: { total: 0.01 } } },
	});
	const entries = [
		entry("2026-11-15T10:00:00.000Z", "user", 0, 0),
		entry("2026-11-15T10:00:10.000Z", "assistant", 100, 20, 900),
		entry("2026-11-15T10:00:20.000Z", "user", 0, 0),
		entry("2026-11-15T10:00:40.000Z", "assistant", 200, 30, 1800),
	];
	const now = Date.parse("2026-11-15T10:00:45.000Z");

	const incremental = createSessionStatsComputer();
	// 逐步追加：每一步都必须与全量重算结果一致
	for (let n = 1; n <= entries.length; n++) {
		const slice = entries.slice(0, n);
		assert.deepEqual(
			incremental(slice, now),
			computeSessionStats(slice, now),
			`前 ${n} 条：增量结果应等于全量重算`,
		);
	}

	// 分支变短 / 前缀不一致（切分支）→ 必须回退成全量重算，不能带旧累积
	const switched = [entries[0], entry("2026-11-15T10:02:00.000Z", "assistant", 50, 5)];
	assert.deepEqual(
		incremental(switched, now),
		computeSessionStats(switched, now),
		"换成另一条分支后应等同全量重算",
	);

	// 返回的是副本：调用方修改不会污染缓存
	const a = incremental(entries, now);
	a.totalTokens = 0;
	assert.deepEqual(incremental(entries, now), computeSessionStats(entries, now), "缓存不应被上一次的返回值污染");
});

test("isEnabledByPatterns：精确模式按路径匹配，不按 basename（-commit 不误伤嵌套同名技能）",  () => {
	const base = "/base/skills";
	const flat = `${base}/commit/SKILL.md`;
	const nested = `${base}/nested/commit/SKILL.md`;

	// `-path` 是精确路径：`-commit` 只匹配 base 下的 commit 技能目录
	assert.equal(isEnabledByPatterns(["-commit"], flat, base), false);
	assert.equal(isEnabledByPatterns(["-commit"], nested, base), true);

	// `+path` 同理：嵌套目录要用相对路径。
	// `+` 未命中不会改变默认启用，所以先排除再用 `+` 验证能否恢复。
	assert.equal(isEnabledByPatterns(["!**/commit/**", "+nested/commit"], nested, base), true, "`+nested/commit` 命中嵌套路径，应恢复启用");
	assert.equal(isEnabledByPatterns(["!**/commit/**", "+nested/commit"], flat, base), false, "`+nested/commit` 不匹配 base/commit，应保持排除");
	assert.equal(isEnabledByPatterns(["+nested/commit"], flat, base), true, "只有 `+` 且未命中时仍默认启用");
	assert.equal(isEnabledByPatterns(["+commit"], flat, base), true);

	// `!glob` 仍按 glob 匹配（大小写敏感、支持 **）
	assert.equal(isEnabledByPatterns(["!**/commit/**"], nested, base), false);
	assert.equal(isEnabledByPatterns(["!**/COMMIT/**"], nested, base), true);
	assert.equal(isEnabledByPatterns(["!**/other/**"], nested, base), true);

	// 没有规则时默认启用
	assert.equal(isEnabledByPatterns([], nested, base), true);
});

test("createSessionStatsComputer：历史条目被就地改写后，周期性全量重算能纠正",  () => {

	const mk = (ts, input, output) => ({
		type: "message",
		timestamp: ts,
		message: { role: "assistant", usage: { input, output, cacheRead: 0, cacheWrite: 0, cost: { total: 0.01 } } },
	});
	const entries = [
		mk("2026-11-15T10:00:00.000Z", 100, 10),
		mk("2026-11-15T10:00:10.000Z", 200, 20),
	];
	const compute = createSessionStatsComputer();
	const first = compute(entries);
	assert.equal(first.totalTokens, 330);

	// 就地改写历史条目的 usage（模拟 compaction / 会话编辑）
	entries[0].message.usage.input = 1000;
	// 紧接一次前缀续算仍会按旧值（这是已知取舍：不做 O(n) 校验）
	const second = compute(entries);
	assert.equal(second.totalTokens, 330, "续算会跳过已累加的历史条目（先按旧值）");

	// 连续调用若干次后会触发全量重算，把改写纠正回来
	let last = second;
	for (let i = 0; i < 25; i++) last = compute(entries);
	assert.deepEqual(last, computeSessionStats(entries), "周期性全量重算后应与全量结果一致");
	assert.equal(last.totalTokens, 1230);
});

test("本轮性能/正确性修复的纯函数回归", async () => {
	const { shouldHideEarlyMs } = await import("../extensions/ui-style.modules/block-clock.ts");

	// ① 首帧阈值：未结束且 <16ms → 隐藏；已结束 → 显示真实毫秒
	assert.equal(shouldHideEarlyMs({ startedAt: Date.now() }, 0), true);
	assert.equal(shouldHideEarlyMs({ startedAt: Date.now() }, 15), true);
	assert.equal(shouldHideEarlyMs({ startedAt: Date.now() }, 16), false);
	assert.equal(shouldHideEarlyMs({ startedAt: Date.now(), endedAt: Date.now() }, 3), false);

	// ② 摘要 token 缓存：同一内容两次调用结果一致；内容变了会重算
	const a = summaryTokens("这是一段摘要内容");
	const b = summaryTokens("这是一段摘要内容");
	assert.equal(a, b);
	assert.ok((a ?? 0) > 0, "摘要 token 不该是 0（assistant 必须传 block 数组）");
	assert.notEqual(summaryTokens("完全不同的另一段更长一些的摘要内容"), a);
	assert.equal(summaryTokens("   "), undefined);

	// ③ shortenPathLine：从右侧保留末尾若干段，且不超预算
	const path = "/very/long/path/to/some/project/src/components/deep/file.ts";
	for (const budget of [10, 20, 30, 40, 60]) {
		const out = shortenPathLine(path, budget);
		assert.ok(visibleWidth(out) <= budget, `budget=${budget} 超宽：${out}`);
	}
	// 放得下时原样返回
	assert.equal(shortenPathLine("/a/b.ts", 40), "/a/b.ts");
	// 放不下时保住文件名
	assert.ok(shortenPathLine(path, 20).endsWith("file.ts"), shortenPathLine(path, 20));
});

test("sessionCreatedAt / stats.createdAt：header 解析容错、创建时间写入统计且 wallMs 独立", async () => {
	const { sessionCreatedAt, computeSessionStats, createSessionStatsComputer } = await import(
		"../extensions/ui-style.modules/session-stats.ts"
	);

	const created = Date.parse("2026-11-19T10:00:00.000Z");
	assert.equal(
		sessionCreatedAt({ getHeader: () => ({ timestamp: "2026-11-19T10:00:00.000Z" }) }),
		created,
	);
	// 拿不到 / 坏值 / 抛错 → undefined（不伪造）
	assert.equal(sessionCreatedAt(undefined), undefined);
	assert.equal(sessionCreatedAt({ getHeader: () => null }), undefined);
	assert.equal(sessionCreatedAt({ getHeader: () => ({ timestamp: "not-a-date" }) }), undefined);
	assert.equal(
		sessionCreatedAt({ getHeader: () => { throw new Error("boom"); } }),
		undefined,
	);

	const now = created + 90 * 60_000;
	assert.equal(computeSessionStats([], now, created).createdAt, created);
	for (const invalid of [undefined, 0, -5, Number.NaN, now + 60_000]) {
		const valid = invalid !== undefined && Number.isFinite(invalid) && invalid > 0;
		assert.equal(computeSessionStats([], now, invalid).createdAt, valid ? invalid : 0);
	}
	const compute = createSessionStatsComputer();
	assert.equal(compute([], now, created).createdAt, created);
	assert.equal(compute([], now, 0).createdAt, 0);

	const entries = [
		{ type: "message", timestamp: "2026-11-19T10:10:00.000Z", message: { role: "user" } },
		{ type: "message", timestamp: "2026-11-19T10:20:00.000Z", message: { role: "assistant" } },
	];
	const stats = computeSessionStats(entries, now, created);
	assert.equal(stats.wallMs, 10 * 60_000, "wallMs 仍是首条→最后一条");
	assert.equal(stats.createdAt, created);
});

test("formatDateOnly / formatTimeOnly：拆成日期与时刻两行，窄宽度也放得下",  () => {

	const ms = new Date(2026, 10, 19, 10, 0, 0).getTime();
	assert.equal(formatDateOnly(ms), "2026年11月19日");
	assert.equal(formatTimeOnly(ms), "10时00分00秒");
	// 补零
	const midnight = new Date(2026, 0, 5, 3, 7, 9).getTime();
	assert.equal(formatDateOnly(midnight), "2026年01月05日");
	assert.equal(formatTimeOnly(midnight), "03时07分09秒");
	// 无效值一律 --
	for (const bad of [undefined, 0, Number.NaN, -1]) {
		assert.equal(formatDateOnly(bad), "--");
		assert.equal(formatTimeOnly(bad), "--");
	}
});

test("用户消息：h3~h6 在代码块外改写成 ▸，代码块内保持原样", () => {
	// 代码块外：### 被替换成 ▸，且不会残留 "###"。
	const outside = stripAnsi(transformUserMarkdown("### 三级标题", true));
	assert.ok(outside.includes("▸ 三级标题"), outside);
	assert.ok(!outside.includes("### 三级标题"), outside);

	// ``` 块里的 ~~~ 不能关闭 fence：后面的 ### 仍属于代码块。
	const mixed = stripAnsi(transformUserMarkdown("```\n~~~\n### 代码里的标题\n```", true));
	assert.ok(mixed.includes("### 代码里的标题"), mixed);
	assert.ok(!mixed.includes("▸ 代码里的标题"), mixed);

	// 关闭 fence 必须同字符、长度不小于开头：4 个反引号里的 3 个反引号不是关闭。
	const longer = stripAnsi(transformUserMarkdown("````\n```\n### 仍是代码\n````", true));
	assert.ok(longer.includes("### 仍是代码"), longer);
	assert.ok(!longer.includes("▸ 仍是代码"), longer);
});

test("textVersion：同一文本恒为同号，任何位置的等长改写都换号（采样指纹做不到）", () => {
	const base = "0123456789".repeat(30); // 300 字符，超过任何采样窗口
	const head = `${base.slice(0, 13)}Y${base.slice(14)}`;
	const middle = `${base.slice(0, 142)}X${base.slice(143)}`;
	const tail = `${base.slice(0, 299)}Z`;
	assert.equal(base.length, head.length);
	assert.equal(base.length, middle.length);
	assert.equal(base.length, tail.length);
	assert.equal(textVersion(base), textVersion(base), "同一文本必须同号（否则每帧都失效）");
	assert.notEqual(textVersion(base), textVersion(head), "头部等长改写必须换号");
	assert.notEqual(textVersion(base), textVersion(middle), "中间等长改写必须换号（采样指纹会漏）");
	assert.notEqual(textVersion(base), textVersion(tail), "尾部等长改写必须换号");
	// 不同的字符串对象、内容相同 → 也是同号（调用方每帧可能重新 normalize 出新对象）。
	assert.equal(textVersion(`${base}`), textVersion(base));
});

test("textVersion：LRU 不抖动（同一文本反复查询恒同号）+ 大量文本不崩", () => {
	// 同一文本多次查询恒同号（LRU 命中挪队尾不影响结果）。
	const t = "content-version-lru-" + "x".repeat(200);
	const id = textVersion(t);
	for (let i = 0; i < 100; i++) assert.equal(textVersion(t), id);
	// 灌入远超 LRU 容量的不同文本，不崩且新文本仍能拿到号。
	for (let i = 0; i < 800; i++) assert.equal(typeof textVersion(`k${i}-${i}`), "number");
	assert.equal(typeof textVersion("fresh-after-churn"), "number");
});

test("弹窗内选区纯逻辑：列切片剥色、反向拖选、反相高亮零宽偏移、鼠标映射", async () => {
	const { extractSelectionText, highlightSelectionRow, mouseContentPoint, edgeScrollDirection } = await import(
		"../extensions/ui-style.modules/text-selection.ts"
	);
	const innerWidth = 20;
	const lines = ["\x1b[31mABCDEFGHIJ\x1b[39m", "KLMN OPQR", "1234567890   "];
	const reversed = { anchor: { row: 2, col: 4 }, focus: { row: 0, col: 3 } };
	assert.equal(extractSelectionText(lines, reversed, innerWidth), "DEFGHIJ\nKLMN OPQR\n1234");
	assert.equal(
		extractSelectionText(lines, { anchor: { row: 1, col: 5 }, focus: { row: 1, col: 2 } }, innerWidth),
		"MN",
	);

	for (let i = 0; i < lines.length; i += 1) {
		const hl = highlightSelectionRow(lines[i]!, i, reversed, innerWidth);
		assert.ok(hl.includes("\x1b[7m"), "选中列应有反相高亮");
		assert.equal(visibleWidth(hl), visibleWidth(lines[i]!), "反相高亮不能改变可见列宽");
	}
	assert.equal(highlightSelectionRow("no-select", 5, reversed, innerWidth), "no-select");

	assert.deepEqual(
		mouseContentPoint(7, 3, { top: 10, lineCount: 50, viewportRows: 8, innerWidth: 20, leftPrefix: 2 }),
		{ row: 12, col: 5 },
	);
	assert.deepEqual(
		mouseContentPoint(99, 99, { top: 10, lineCount: 50, viewportRows: 8, innerWidth: 20, leftPrefix: 2 }),
		{ row: 17, col: 20 },
	);
	assert.equal(edgeScrollDirection(0, 8), -1);
	assert.equal(edgeScrollDirection(9, 8), 1);
	assert.equal(edgeScrollDirection(4, 8), 0);
});

test("子代理：任务默认 2 行预览与暗黄、路径缩短、底行窄屏防挤压", async () => {
	const { taskLines } = await import("../extensions/ui-style.modules/subagent-block.ts");
	const task = Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 行任务说明`).join("\n");
	const collapsedTask = taskLines(task, 80, { expanded: false });
	const plainCollapsed = collapsedTask.map(stripAnsi);
	const hintLine = plainCollapsed.find((line) => line.includes("还有"));
	assert.ok(hintLine && /还有 \d+ 行/.test(hintLine), `2 行预览外应有隐藏行提示：${plainCollapsed.join("\n")}`);
	const bodyRows = collapsedTask.slice(0, collapsedTask.indexOf(collapsedTask.find((l) => l.includes("还有")) ?? collapsedTask.length));
	assert.equal(bodyRows.length, 2, "默认只显示 2 行任务内容");
	assert.ok(!plainCollapsed.some((line) => line.includes("第 10 行")), "折叠时不应渲染全部任务");
	assert.ok(collapsedTask[0]!.includes(sgr(TASK_TEXT_RGB)), "任务正文用暗黄 TASK_TEXT_RGB");
	if (hintLine) {
		const rawHint = collapsedTask[collapsedTask.indexOf(collapsedTask.find((l) => l.includes("还有"))!)];
		assert.ok(rawHint.includes(sgr(PALETTE_MUTED)), "隐藏提示用 muted 色");
	}

	const expandedTask = taskLines(task, 80, { expanded: true });
	assert.ok(expandedTask.some((line) => stripAnsi(line).includes("第 10 行")), "展开后应包含完整任务最后一行");
	assert.ok(!expandedTask.some((line) => stripAnsi(line).includes("还有")), "展开后不应有隐藏行提示");
	assert.equal(taskLines("短任务", 80, { expanded: false }).length, 1, "短任务不触发预览窗口");

	const homePrefix = homedir().endsWith("/") ? homedir() : `${homedir()}/`;
	const longPath = `${homePrefix}projects/deep/nested-directory/subagent-panel.ts`;
	const pathRow = progressRows({
		role: "researcher", status: "running", phase: "child",
		current: { tool: "read", target: longPath },
	}, 0, 36)[0]!;
	const pathText = stripAnsi(pathRow.text);
	assert.ok(pathText.includes("~") || pathText.includes("…"), `长路径应做 home 缩写或省略：${pathText}`);
	assert.ok(pathText.endsWith("subagent-panel.ts"), `窄宽时路径应保末尾文件名：${pathText}`);
	const pathLine = `${pathRow.mark} ${pathRow.text}`;
	assert.ok(visibleWidth(pathLine) <= 36, `目标部分不能超过给定内容预算 36：${visibleWidth(pathLine)}`);

	const usage = {
		input: 1200, output: 340, cacheRead: 800, cacheWrite: 0, totalTokens: 2340, cacheHitRate: 0.4,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.0022 },
	};
	const narrowFooter = stripAnsi(subagentFooterText(usage, "provider/extremely-long-model-name-2026-preview", "medium", false, 40));
	assert.ok(visibleWidth(narrowFooter) <= 40, `窄屏底行不应超宽：${visibleWidth(narrowFooter)}`);
	assert.ok(narrowFooter.includes("40.0%") && narrowFooter.includes("340"), `窄屏底行必须保住 token 与命中率：${narrowFooter}`);
});

test("子代理：底行逐级降级顺序、命令/模式右截断、极窄路径左省略保尾且不超预算", () => {
	const usage = {
		input: 1200, output: 340, cacheRead: 800, cacheWrite: 0, totalTokens: 2340, cacheHitRate: 0.4,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.0022 },
	};
	const model = "provider/extremely-long-model-name-preview";
	const thinking = "high";
	const full = subagentFooterText(usage, model, thinking, true, undefined);
	// 选一个宽度，使「完整放不下、只丢 extras 后放得下」
	const withoutExtrasOnly = stripAnsi(subagentFooterText(usage, model, thinking, true, undefined))
		.replace(/ · 总 [^ ]+ tok · 费用 \$[^ ]+$/, "");
	const wStep1 = visibleWidth(withoutExtrasOnly);
	assert.ok(visibleWidth(stripAnsi(full)) > wStep1, "夹具必须满足完整态超宽");
	const step1 = stripAnsi(subagentFooterText(usage, model, thinking, true, wStep1));
	assert.ok(step1.includes("high") && !step1.includes("费用") && !step1.includes("总 "), `第 2 步只能丢费用/总量，保留思考档：${step1}`);

	// 第 3 步（丢思考档）应发生在缩模型名之前
	const withoutThinkingOnly = step1.replace(/ · high/, "");
	const wStep2 = visibleWidth(withoutThinkingOnly);
	const step2 = stripAnsi(subagentFooterText(usage, model, thinking, true, wStep2));
	assert.ok(!step2.includes("high") && step2.includes("extremely-long-model-name-preview"), `第 3 步只丢思考档、保留全模型名：${step2}`);

	// 命令与模式即使以 ./、/、~ 开头也按文本右截断
	const bashRow = progressRows({
		role: "implementer", status: "running", phase: "child",
		current: { tool: "bash", target: "./scripts/deploy-production.sh --region us-east-1" },
	}, 0, 30)[0]!;
	const bashText = stripAnsi(bashRow.text);
	assert.ok(bashText.startsWith("当前：Bash · ./scripts/"), `bash 命令应保留开头右截断：${bashText}`);
	assert.ok(bashText.endsWith("…"), `bash 命令截断应带末尾省略号：${bashText}`);
	assert.ok(!bashText.includes("us-east-1"), `bash 命令不应走左省略保尾：${bashText}`);

	const grepRow = progressRows({
		role: "researcher", status: "running", phase: "child",
		current: { tool: "grep", target: "/foo/bar/baz-pattern-name" },
	}, 0, 28)[0]!;
	assert.ok(stripAnsi(grepRow.text).startsWith("当前：Grep · /foo/bar"), `grep 模式右截断：${grepRow.text}`);

	// 极窄内容预算下路径仍左省略保尾，且 mark + 空格 + text 不超预算
	const home = homedir().endsWith("/") ? homedir() : `${homedir()}/`;
	const longPath = `${home}projects/deep/directory/subagent-panel.ts`;
	for (const contentWidth of [10, 14, 18, 22, 30, 40]) {
		const row = progressRows({
			role: "researcher", status: "running", phase: "child",
			current: { tool: "read", target: longPath },
		}, 0, contentWidth)[0]!;
		const rowLine = `${row.mark} ${row.text}`;
		assert.ok(visibleWidth(rowLine) <= contentWidth, `contentWidth=${contentWidth} 超预算：${visibleWidth(rowLine)} > ${contentWidth}`);
		if (contentWidth >= 14) {
			const target = stripAnsi(row.text).split(" · ")[1] ?? "";
			assert.ok(!target.endsWith("…") || target.startsWith("…"), `窄路径应左省略而非右省略：${target}`);
			if (contentWidth >= 22) assert.ok(target.endsWith(".ts"), `contentWidth=${contentWidth} 应保文件名末尾：${target}`);
		}
	}
});

test("子代理：新版单代理 details 校验、状态行、底行与候选摘要",  () => {
	const strip = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");
	assert.equal(isSubagentDetails({ role: "scout", status: "queued", phase: "queued" }), true);
	assert.equal(isSubagentDetails({
		role: "scout", status: "running", phase: "child", model: "p/m", thinkingLevel: "medium",
		current: { tool: "read", target: "src" },
		usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3, cacheHitRate: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	}), true);
	assert.equal(isSubagentDetails({ mode: "parallel", results: [] }), false);
	assert.equal(isSubagentDetails({ role: "scout", status: "completed", usage: { input: "bad" } }), false);
	// status/phase 必须匹配；current/recent 只在 child 阶段出现。
	assert.equal(isSubagentDetails({ role: "scout", status: "queued", phase: "child" }), false);
	assert.equal(isSubagentDetails({ role: "scout", status: "queued", phase: "queued", current: { tool: "read" } }), false);
	assert.equal(isSubagentDetails({ role: "scout", status: "running", phase: "queued" }), false);
	assert.equal(isSubagentDetails({ role: "scout", status: "running", phase: "preparing", current: { tool: "read" } }), false);
	assert.equal(isSubagentDetails({ role: "scout", status: "running", phase: "preparing", recent: { tool: "read", status: "completed" } }), false);
	assert.equal(isSubagentDetails({ role: "scout", status: "running", phase: "child", current: { tool: "read" } }), true);
	assert.equal(roleFromArgs({}), "scout");
	assert.equal(roleFromArgs({ role: "reviewer" }), "reviewer");
	assert.equal(taskFromArgs({ task: " t " }), " t ");
	assert.equal(taskFromArgs({}), undefined);

	assert.deepEqual(progressRows({ role: "scout", status: "queued", phase: "queued" }, 0), [
		{ mark: spiralCometFrame(0), color: PALETTE_TOOL_REGISTERED, text: "排队中" },
	]);
	assert.deepEqual(
		progressRows({
			role: "reviewer", status: "running", phase: "child",
			current: { tool: "read", target: "src/index.ts" },
			recent: { tool: "grep", target: "src", status: "failed" },
		}, 0).map((row) => `${row.mark} ${row.text}`),
		["↺ 当前：Read · src/index.ts", "✘ 最近：Grep · src"],
	);
	assert.deepEqual(progressRows({ role: "reviewer", status: "running", phase: "child" }, 0).map((row) => row.text), ["等待子 Pi"]);

	const usage = {
		input: 1200, output: 340, cacheRead: 800, cacheWrite: 0, totalTokens: 2340, cacheHitRate: 0.4,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.0022 },
	};
	const footer = strip(subagentFooterText(usage, "provider/model", "medium"));
	assert.match(footer, /1\.2k.*340.*provider\/model.*medium.*40\.0%/);
	const expandedFooter = strip(subagentFooterText(usage, "provider/model", "medium", true));
	assert.match(expandedFooter, /总 2\.3k tok.*费用 \$0\.0022/);
	assert.equal(strip(subagentFooterText(undefined, undefined, undefined)), "");

	assert.equal(
		candidateLine({ commit: "a1b2c3d4e5f6", base: "9f8e7d6c5b4a", worktree: "/tmp/w" }),
		"候选提交 a1b2c3d4 · 基于 9f8e7d6c（未应用）",
	);
	assert.equal(
		candidateLine({ commit: "a1b2c3d4e5f6", base: "9f8e7d6c5b4a", worktree: "/tmp/w" }, true),
		"候选提交 a1b2c3d4e5f6 · 基于 9f8e7d6c5b4a（未应用）",
	);
	assert.equal(resultText({ role: "reviewer", status: "failed", reason: "原因" }), "原因");
	assert.equal(resultText({ role: "reviewer", status: "completed", output: "结论" }), "结论");
	assert.equal(resultText({ role: "reviewer", status: "failed" }), "(无输出)");
});

test("CachedView：同一节拍内复用缓存、跨节拍必重算（一帧只取一次钟）", async () => {
	const { CachedView } = await import("../extensions/ui-style.modules/tail.ts");
	const { ANIMATION_TICK_MS } = await import("../extensions/ui-style.modules/motion.ts");
	class Probe extends CachedView {
		calls = 0;
		protected override cacheKey(now: number): string {
			return String(this.tick(now));
		}
		protected override renderLines(): string[] {
			this.calls += 1;
			return [`第 ${this.calls} 次`];
		}
	}
	const view = new Probe();
	const realNow = Date.now;
	let clock = 10_000;
	Date.now = () => clock;
	try {
		const first = view.render(20);
		const same = view.render(20);
		assert.equal(view.calls, 1, "同一节拍内必须命中缓存（否则每帧全量重排）");
		assert.equal(first, same, "命中必须返回同一个数组实例（pi 1.6 的只读复用约定）");
		clock += ANIMATION_TICK_MS;
		const next = view.render(20);
		assert.equal(view.calls, 2, "跨节拍必须重算（否则扫光/耗时冻在缓存里）");
		assert.notEqual(first, next, "跨节拍必须换新数组，不能原地改旧快照");
	} finally {
		Date.now = realNow;
	}
});

test("takeTail：字符/字节两种口径 + line/sgr 对齐，切点不落代理对中间", () => {
	// 未超限：原样返回，不做任何对齐。
	assert.equal(takeTail("abc", { limit: 10 }), "abc");
	assert.equal(takeTail("abc", { limit: 0 }), "");
	// 字符模式 + 换行对齐：丢掉半截首行。
	assert.equal(takeTail("old\nline1\nline2", { limit: 12, align: "line" }), "line1\nline2");
	// 字符模式切点落在代理对低位 → 少取一个，保成对。
	const pair = "ab\u{1F600}cd";
	const tail = takeTail(pair, { limit: 3, unit: "chars" });
	assert.ok(!/[\uDC00-\uDFFF]/.test(tail.slice(0, 1)), `不能以孤立低位代理开头：${JSON.stringify(tail)}`);
	// 字节模式：CJK 3 字节、emoji 4 字节，上限按真实 UTF-8 字节算。
	assert.equal(takeTail("中文字", { limit: 4, unit: "bytes" }), "字");
	assert.equal(takeTail("ab\u{1F600}", { limit: 4, unit: "bytes" }), "\u{1F600}");
	// sgr 对齐：切点落在未结束的 SGR 里 → 回退到 ESC 起点，不留半截参数。
	const sgr = `\u001b[38;2;1;2;3mCOLORED\u001b[39m tail`;
	const cut = takeTail(sgr, { limit: 12, align: "sgr" });
	assert.ok(!cut.includes("[38;2;"), `不该留下半截 SGR 参数：${JSON.stringify(cut)}`);
});

test("countTextLines：与 split(\"\\n\").length 同口径，但空串为 0", () => {
	assert.equal(countTextLines(""), 0);
	assert.equal(countTextLines("a"), 1);
	assert.equal(countTextLines("a\nb"), 2);
	assert.equal(countTextLines("a\nb\n"), 3);
	assert.equal(countTextLines("a\nb\n"), "a\nb\n".split("\n").length);
});

test("A1 回归：第二个模块实例 patch 同一槽位时，original 必须是 pi 的原方法（不能是上一个补丁）", () => {
	const calls: string[] = [];
	const proto = {
		updateDisplay(this: unknown): void {
			calls.push("pi");
		},
	};
	type Proto = typeof proto;
	const makePatched = (tag: string) => {
		// editor.ts 的 Loader 补丁就是这么写的：必须走 prototypeOriginal。
		const original = prototypeOriginal(proto, "ui-style:test", "updateDisplay");
		return function (this: Proto): void {
			calls.push(tag);
			(original as () => void).call(this);
		};
	};
	patchPrototypeSlots(proto as never, "ui-style:test", { updateDisplay: makePatched("m1") } as never);
	patchPrototypeSlots(proto as never, "ui-style:test", { updateDisplay: makePatched("m2") } as never);
	patchPrototypeSlots(proto as never, "ui-style:test", { updateDisplay: makePatched("m3") } as never);
	proto.updateDisplay();
	// 直读 proto.updateDisplay 的旧写法会得到 ["m3","m2","m1","pi"]（逐层叠加）。
	assert.deepEqual(calls, ["m3", "pi"]);
	unpatchPrototypeSlots(proto as never, "ui-style:test", ["updateDisplay"]);
	calls.length = 0;
	proto.updateDisplay();
	assert.deepEqual(calls, ["pi"], "unpatch 后必须回到 pi 的原方法");
});

test("advertisedSkillNames：只取系统提示技能段、去重并解码名称", () => {
	const skill = (name: string) => `<skill><name>${name}</name><description>demo</description><location>/x</location></skill>`;
	assert.deepEqual(
		advertisedSkillNames(`${skill("outside")}<available_skills>${skill("a&amp;b")}${skill("a&amp;b")}${skill("c")}</available_skills>`),
		new Set(["a&b", "c"]),
	);
	assert.deepEqual(advertisedSkillNames("没有技能"), new Set());
	assert.equal(advertisedSkillNames(undefined), undefined);
});

test("formatSkillCounts：Skill(已载/启用)，已载绿、未知 -、真零隐藏，不抬高启用", () => {
	const GREEN = "\x1b[38;2;58;176;140m";
	assert.equal(formatSkillCounts({ loaded: 2, enabled: 1 }), `Skill(${GREEN}2\x1b[39m/1)`);
	assert.equal(formatSkillCounts({ loaded: 0, enabled: 3 }), "Skill(0/3)");
	assert.equal(formatSkillCounts({ loaded: 2, enabled: 0 }), `Skill(${GREEN}2\x1b[39m/0)`);
	assert.equal(formatSkillCounts({ loaded: 2, enabled: undefined }), `Skill(${GREEN}2\x1b[39m/-)`);
	assert.equal(formatSkillCounts({ loaded: 0, enabled: undefined }), "Skill(0/-)");
	assert.equal(formatSkillCounts({ loaded: 0, enabled: 0 }), "");
});

test("enabledUnloadedSkills：已载优先，切分支时仍可复用原技能清单", () => {
	const names = new Set(["a", "b"]);
	assert.deepEqual(enabledUnloadedSkills(names, new Set(["a", "manual"])), ["b"]);
	assert.deepEqual(enabledUnloadedSkills(names, new Set()), ["a", "b"]);
	assert.equal(enabledUnloadedSkills(undefined, new Set(["a"])), undefined);
});

test("loadedSkillName：只从当前分支用户消息的 Pi 正文块认出技能", () => {
	const block = '<skill name="pdf-processing" location="/x/SKILL.md">\nReferences are relative to /x.\n\n正文\n</skill>';
	const entry = (content: unknown, role = "user") => ({ type: "message", message: { role, content } });
	assert.equal(loadedSkillName(entry(block)), "pdf-processing");
	assert.equal(loadedSkillName(entry([{ type: "text", text: block }, { type: "image", data: "..." }])), "pdf-processing");
	assert.equal(loadedSkillName(entry(`${block}\n\n请用这个技能`)), "pdf-processing");
	assert.equal(loadedSkillName(entry(`示例：\n${block}`)), undefined);
	assert.equal(loadedSkillName(entry(block, "assistant")), undefined);
	assert.equal(loadedSkillName({ type: "compaction", summary: block }), undefined);
});

test("collectUsageByKind：只汇总 type:usage、按 kind 分组并按费用排序", () => {
	const entries = [
		{ type: "usage", kind: "subagent", usage: { input: 1000, output: 200, cacheRead: 500, cost: { total: 0.02 } } },
		{ type: "usage", kind: "cache_warm", usage: { input: 300, output: 0, cost: { total: 0.001 } } },
		// 消息自带 usage 不属于外部用量，不能重复归属
		{ type: "message", message: { role: "assistant", usage: { input: 100, output: 50, cost: { total: 5 } } } },
		{ type: "usage", kind: "subagent", usage: { input: 500, output: 100, cost: { total: 0.01 } } },
	];
	const kinds = collectUsageByKind(entries);
	assert.equal(kinds.length, 2);
	// subagent 费用更高 → 排第一，并把两条累加
	assert.equal(kinds[0].kind, "subagent");
	assert.equal(kinds[0].count, 2);
	assert.equal(kinds[0].totalTokens, 1000 + 200 + 500 + 500 + 100);
	assert.ok(Math.abs(kinds[0].cost - 0.03) < 1e-9, `${kinds[0].cost}`);
	assert.equal(kinds[1].kind, "cache_warm");
	assert.equal(kinds[1].count, 1);
});

test("createUsageByKindComputer：增量累加 + 末条被就地改写立即生效（N5）", async () => {
	const { createUsageByKindComputer, collectUsageByKind: full } = await import(
		"../extensions/ui-style.modules/session-stats.ts"
	);
	const compute = createUsageByKindComputer();
	const entries = [
		{ type: "usage", kind: "subagent", usage: { input: 10, output: 5, cost: { total: 0.01 } } },
		{ type: "usage", kind: "cache_warm", usage: { input: 3, output: 0, cost: { total: 0.001 } } },
	];
	assert.deepEqual(compute(entries), full(entries));
	// 追加一条：只处理尾巴，结果与全量一致。
	entries.push({ type: "usage", kind: "subagent", usage: { input: 7, output: 1, cost: { total: 0.02 } } });
	assert.deepEqual(compute(entries), full(entries));
	// 末条被**就地改写**（同一个对象、同一个数组）：必须立即生效，不能等 20 次全量重算。
	entries[2].usage.cost.total = 0.5;
	const after = compute(entries);
	assert.deepEqual(after, full(entries), "末条成本被就地改写后必须立即反映");
	assert.ok(Math.abs((after[0]?.cost ?? 0) - 0.51) < 1e-9, `${after[0]?.cost}`);
	// kind 被就地改写也一样。
	entries[2].kind = "cache_warm";
	assert.deepEqual(compute(entries), full(entries));
});

test("resultOutput：同一 content 数组原地追加或等长改写都必须失效", () => {
	const content: Array<{ type: string; text?: string }> = [{ type: "text", text: "A" }];
	const result = { content };
	assert.equal(resultOutput(result), "A");
	content.push({ type: "text", text: "B" }); // 原地追加、数组引用不变
	assert.equal(resultOutput(result), "A\nB", "追加后必须重算，不能命中旧缓存");
	content[0]!.text = "Z"; // 长度不变的原地改写也不能命中旧缓存
	assert.equal(resultOutput(result), "Z\nB", "等长改写后必须重算，不能显示旧文本");
});

test("lruGet / lruSet：有界 LRU 淘汰最旧、命中挪队尾", () => {
	const m = new Map<string, number>();
	lruSet(m, "a", 1, 2);
	lruSet(m, "b", 2, 2);
	lruGet(m, "a"); // 命中把 a 挪到队尾
	lruSet(m, "c", 3, 2); // 应淘汰 b（此时最旧）
	assert.deepEqual([...m.keys()], ["a", "c"]);
	assert.equal(m.get("b"), undefined);
});

test("contentWidthOf：宽 - 缩进/连接符 - hang/extra（统一口径）", () => {
	const base = contentWidthOf(100);
	assert.equal(contentWidthOf(100, { nest: "  " }), base - 2);
	assert.equal(contentWidthOf(100, { hang: 3 }), base - 3);
	assert.equal(contentWidthOf(100, { extra: 2 }), base - 2);
	assert.equal(contentWidthOf(100, { nest: "  ", hang: 3, extra: 2 }), base - 7);
	assert.equal(contentWidthOf(1, { extra: 99 }), 1, "最小为 1");
});

test("资源面板：技能列出启用与已载并集，手动已载项也标绿",  () => {
	const skill = (name: string) => `<skill name="${name}" location="/skills/${name}/SKILL.md">\n正文\n</skill>`;
	const user = (content: unknown) => ({ type: "message", message: { role: "user", content } });
	const model = buildResourcesPanelModel({
		entries: [
			user(skill("manual-only")),
			user([{ type: "text", text: skill("grilling") }]),
			user(`示例代码\n${skill("not-injected")}`),
			{ type: "compaction", summary: skill("not-injected") },
		],
		systemPrompt: ["<available_skills>", ...["grilling", "not-injected", "tdd"].map((name) =>
			`<skill><name>${name}</name><description>Demo skill</description><location>/p</location></skill>`), "</available_skills>"].join("\n"),
		extensions: [],
	});
	const raw = renderResourcesPanelLines(model, 74, plainTheme);
	const row = raw.find((line) => /grilling\s+manual-only\s+not-injected/.test(stripAnsi(line)))!;
	const tddLine = raw.find((line) => /\btdd\b/.test(stripAnsi(line)))!;
	assert.ok(row && tddLine, "已载和未载在同一份三列清单中");
	assert.ok(row.includes(`${sgr(PALETTE_OK)}grilling`));
	assert.ok(row.includes(`${sgr(PALETTE_OK)}manual-only`), "手动调用、未启用但已载的技能也要列出并标绿");
	assert.equal(row.split(sgr(PALETTE_OK)).length - 1, 2, "只有实际注入正文的技能取绿");
	assert.doesNotMatch(row.slice(row.indexOf("not-injected")), /\x1b\[/);
	assert.doesNotMatch(tddLine, /\x1b\[/);
	assert.match(raw.join("\n"), /^  技能 4\s*$/m);
	assert.doesNotMatch(raw.join("\n"), /已载|启用|\btok\b/);
});

test("资源面板：有结果的调用按分支统计，Codemode 子调用去重，MCP 不重复归工具",  () => {
	const result = (toolName: string, toolCallId: string, extra = {}) => ({
		type: "message", message: { role: "toolResult", toolName, toolCallId, ...extra },
	});
	const model = buildResourcesPanelModel({
		entries: [
			result("read", "r", { isError: true }),
			{ type: "compaction" },
			{ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "w", name: "write" }] } },
			result("codemode", "c", {
				nestedCalls: { calls: [
					{ id: "c/1", name: "read", status: "ok" },
					{ id: "c/2", name: "mcp__docs__lookup", status: "error" },
					{ id: "c/3", name: "grep", status: "unfinished" },
				], complete: false },
				details: { calls: [
					{ id: "c/1", name: "read", status: "ok" },
					{ id: "c/2", name: "mcp__docs__lookup", status: "error" },
					{ id: "c/4", name: "mcp__docs__lookup", status: "cancelled" },
					{ id: "c/?", name: "invented", status: "error" },
					{ id: "c/models.classify/1", name: "models.classify", status: "ok" },
				] },
			}),
			result("subagent", "s", { details: { calls: [{ id: "s/1", name: "bash", status: "ok" }] } }),
			result("mcp__docs__lookup", "m"),
			result("mcp__docs__ordinary", "u", { details: { server: "docs", tool: "ordinary" } }),
			result("mcp__old_docs__find", "h", { details: { server: "old-docs", tool: "find" } }),
			result("mcp__fake__search", "f", { details: { server: "docs", tool: "lookup" } }),
		],
		systemPrompt: "",
		extensions: ["subagent"],
		mcpSources: new Map([["mcp__docs__lookup", { server: "docs", member: "lookup" }], ["mcp__docs__ordinary", null]]),
	});
	const text = renderResourcesPanelLines(model, 120, plainTheme).join("\n");
	const [tools, rest] = text.split("技能");
	assert.match(tools!, /read\s+×2/);
	assert.match(tools!, /codemode\s+×1/);
	assert.match(tools!, /subagent\s+×1/);
	assert.match(tools!, /mcp__docs__ordinary\s+×1/);
	assert.match(tools!, /mcp__fake__search\s+×1/);
	assert.doesNotMatch(tools!, /lookup|mcp__old_docs__find/);
	assert.match(rest!, /扩展[\s\S]*完整名单未知[\s\S]*subagent[\s\S]*MCP 2[\s\S]*docs[\s\S]*lookup\s+×3[\s\S]*old-docs[\s\S]*find\s+×1/);
	assert.doesNotMatch(text, /write|grep|invented|models\.classify|bash/);
});

test("资源面板：明细按列定宽，名称与次数一个空格，列间固定两空格，窄宽降列",  () => {
	const calls = (toolName: string, count: number, details?: unknown) => Array.from({ length: count }, (_, index) => ({
		type: "message", message: { role: "toolResult", toolName, toolCallId: `${toolName}-${index}`, details },
	}));
	const model = buildResourcesPanelModel({
		entries: [
			...calls("bash", 12),
			...calls("read", 8),
			...calls("write", 4),
			...calls("codemode", 3),
			...calls("ls", 2),
			...calls("mcp__docs__first", 1, { server: "docs", tool: "first" }),
			...calls("mcp__docs__second", 1, { server: "docs", tool: "second" }),
			...calls("mcp__docs__third", 1, { server: "docs", tool: "third" }),
			...calls("mcp__other__single", 1, { server: "other", tool: "single" }),
		],
		systemPrompt: `<available_skills>${["one", "two", "zero"].map((name) =>
			`<skill><name>${name}</name><description>demo</description><location>/p</location></skill>`).join("")}</available_skills>`,
		extensions: ["扩展一", "扩展二", "扩展三"],
	});
	const at = (width: number) => {
		const lines = renderResourcesPanelLines(model, width, plainTheme).map(stripAnsi);
		for (const line of lines) {
			assert.ok(visibleWidth(line) <= width);
			const heading = line.trim();
			if (!heading) continue;
			if (/^(工具 5|技能 3|扩展|MCP 2)$/.test(heading)) {
				assert.ok(line.startsWith(`  ${heading}`), `${heading} 靠左`);
				continue;
			}
			if (/^(docs|other|完整名单未知)/.test(heading)) {
				assert.ok(line.startsWith(`    ${heading}`), `${heading} 靠左缩进两列`);
				continue;
			}
			const left = visibleWidth(line) - visibleWidth(line.trimStart());
			assert.ok(left === 4 || left === 6, `width=${width}：子项左起点：${line}`);
		}
		return lines.map((line) => line.trimEnd());
	};
	const wide = at(88);
	const find = (lines: string[], text: string) => lines.find((line) => line.includes(text))!;
	assert.equal(find(wide, "bash ×12"), "    bash ×12     read ×8  write ×4");
	assert.equal(find(wide, "codemode ×3"), "    codemode ×3  ls ×2");
	assert.equal(find(wide, "one"), "    one  two  zero");
	assert.match(find(wide, "扩展一"), /^    扩展.  扩展.  扩展.$/);
	assert.equal(find(wide, "first ×1"), "      first ×1  second ×1  third ×1");
	assert.equal(find(wide, "single ×1"), "      single ×1");
	const twoCols = at(48);
	assert.equal(find(twoCols, "bash ×12"), "    bash ×12  read ×8");
	assert.equal(find(twoCols, "write ×4"), "    write ×4  codemode ×3");
	assert.equal(find(twoCols, "ls ×2"), "    ls ×2");
	const narrow = at(30);
	assert.equal(find(narrow, "bash ×12"), "    bash ×12");
	assert.equal(find(narrow, "codemode ×3"), "    codemode ×3");
});

test("资源面板：窄宽保留调用次数，缺证据不冒充空清单",  () => {
	const unknown = buildResourcesPanelModel({ entries: undefined, systemPrompt: undefined, extensions: [] });
	const text = renderResourcesPanelLines(unknown, 40, plainTheme).join("\n");
	assert.match(text, /工具\s+--/);
	assert.match(text, /技能\s+--/);
	assert.match(text, /扩展\s+未知/);
	assert.match(text, /MCP\s+--/);
	const model = buildResourcesPanelModel({
		entries: [{ type: "message", message: { role: "toolResult", toolCallId: "r", toolName: `mcp__docs__${"超长工具".repeat(30)}` } }],
		systemPrompt: "",
		extensions: ["超长扩展".repeat(30)],
	});
	for (const width of [1, 18, 40, 74]) {
		const lines = renderResourcesPanelLines(model, width, plainTheme);
		assert.ok(lines.every((line) => visibleWidth(line) <= width));
		if (width > 1) assert.match(stripAnsi(lines.join("\n")), /…\s+×1/);
	}
});

test("context snapshot：Magpie 字符口径、快照分类、实报校准与 upstream",  () => {
	assert.equal(tokensOf("abcdefgh"), 2);
	assert.equal(tokensOf("你好abc"), 3);
	const system = [
		"<preamble>preamble</preamble>",
		"<tools>\n- read: Read file contents\n- bash: Execute bash commands\n</tools>",
		"<rules>\n- Use read to examine files instead of cat or sed.\n- Be concise in your responses\n</rules>",
		"<project_context>\n<project_instructions path=\"/home/u/.pi/agent/AGENTS.md\">\nUSER-BODY\n</project_instructions>\n<project_instructions path=\"/work/proj/AGENTS.md\">\nPROJECT-BODY\n</project_instructions>\n</project_context>",
		"<skills>\n<available_skills>\n  <skill>\n    <name>review</name>\n    <description>Review the diff</description>\n    <location>/work/proj/.agents/skills/review/SKILL.md</location>\n  </skill>\n</available_skills>\n</skills>",
		"<extra_prompt>EXT-BODY</extra_prompt>",
	].join("\n");
	const payload = {
		messages: [
			{ role: "system", content: system },
			{ role: "user", content: "hello" },
			{ role: "assistant", content: "answer", reasoning_content: "thought", tool_calls: [
				{ id: "call-1", type: "function", function: { name: "read", arguments: "{\"path\":\"/work/proj/README.md\"}" } },
			] },
			{ role: "tool", tool_call_id: "call-1", content: "FILE-BODY" },
			{ role: "user", content: [{ type: "text", text: "The following is a summary of a branch that this conversation came back from:\n\n<summary>\nBRANCH-SUMMARY\n</summary>" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } }] },
			{ role: "custom", content: "CUSTOM-ROLE-TEXT" },
		],
		tools: [
			{ type: "function", function: { name: "read", description: "Read file contents", parameters: { type: "object" } } },
			{ type: "function", function: { name: "bash", description: "Execute bash commands", parameters: { type: "object" } } },
		],
	};
	const snapshot = parseRequestSnapshot(payload, {
		api: "openai-completions", model: "gpt-6-luna", cwd: "/work/proj",
		toolSnippets: { read: "Read file contents", bash: "Execute bash commands" },
		toolGuidelines: { read: ["Use read to examine files instead of cat or sed."] },
		extensionSections: ["extra_prompt"],
	});
	assert.ok(snapshot);
	const byKey = new Map(snapshot.categories.map((category) => [category.key, category]));
	assert.match(JSON.stringify(byKey.get("system")), /Pi 内置系统提示词/);
	assert.match(JSON.stringify(byKey.get("system")), /用户级 AGENTS\.md/);
	assert.match(JSON.stringify(byKey.get("system")), /项目级 AGENTS\.md/);
	assert.match(JSON.stringify(byKey.get("system")), /扩展 · extra_prompt/);
	assert.match(JSON.stringify(byKey.get("skills")), /review/);
	assert.match(JSON.stringify(byKey.get("tools")), /read/);
	assert.match(JSON.stringify(byKey.get("tools")), /bash/);
	assert.match(JSON.stringify(byKey.get("files")), /README\.md/);
	assert.match(JSON.stringify(byKey.get("files")), /图片 ×1/);
	assert.match(JSON.stringify(byKey.get("messages")), /思考内容/);
	assert.match(JSON.stringify(byKey.get("messages")), /助手回复/);
	assert.match(JSON.stringify(byKey.get("toolResults")), /read 调用/);
	assert.match(JSON.stringify(byKey.get("other")), /分支摘要/);
	assert.match(JSON.stringify(byKey.get("other")), /其他消息/);
	assert.doesNotMatch(JSON.stringify(snapshot), /powershell/);
	assert.equal(parseRequestSnapshot(payload, { api: "google-generative-ai" }), undefined);
	assert.equal(parseRequestSnapshot({ input: [] }, { api: "google-generative-ai" }), undefined);
	const scaled = calibrateSnapshot(snapshot, 1_000);
	assert.equal(scaled.calibrated, true);
	assert.equal(scaled.countedInput, 1_000);
	assert.equal(scaled.categories.reduce((sum, category) => sum + category.tokens, 0), 1_000);
	const zero = calibrateSnapshot(snapshot, 0);
	assert.equal(zero.calibrated, true);
	assert.equal(zero.categories.reduce((sum, category) => sum + category.tokens, 0), 0);
	const estimated = snapshot.estimatedTokens;
	const upstream = calibrateSnapshot(snapshot, estimated * 2 + 1_024);
	const upstreamCategory = upstream.categories.find((category) => category.key === "upstream");
	assert.equal(upstreamCategory?.tokens, estimated + 1_024);
	assert.equal(upstream.categories.find((category) => category.key === "system")?.tokens, byKey.get("system")?.tokens);
	const partial = parseRequestSnapshot({ input: [], previous_response_id: "resp-old" }, { api: "openai-responses" });
	assert.equal(partial?.partial, true);
	assert.equal(calibrateSnapshot(partial!, 5_000).calibrated, false);
	const anthropic = parseRequestSnapshot({
		system: [{ type: "text", text: "SYS" }],
		messages: [
			{ role: "user", content: [{ type: "text", text: "hi" }, { type: "image", source: { type: "base64", data: "AAA" } }] },
			{ role: "assistant", content: [{ type: "tool_use", id: "u", name: "read", input: { path: "/p/X" } }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "u", content: "FILE" }] },
		],
		tools: [{ name: "read", description: "d", input_schema: { type: "object" } }],
	}, { api: "anthropic-messages", model: "claude" });
	assert.ok(anthropic);
	assert.match(JSON.stringify(anthropic.categories.find((category) => category.key === "files")), /\/p\/X/);
	assert.match(JSON.stringify(anthropic.categories.find((category) => category.key === "files")), /图片 ×1/);
	assert.match(JSON.stringify(anthropic.categories.find((category) => category.key === "tools")), /read/);
});

test("context snapshot：Responses 顶层和增量工具声明都计入，同名合并而不丢重复占用", () => {
	const parameters = { type: "object" };
	const snapshot = parseRequestSnapshot({
		tools: [{ type: "function", name: "read", description: "aaaa", parameters }],
		input: [
			{ type: "additional_tools", role: "developer", tools: [
				{ type: "function", name: "read", description: "bbbbbbbb", parameters },
				{ type: "custom", name: "codemode", description: "Run code", format: { type: "text" } },
			] },
			{ type: "tool_search_output", call_id: "load-1", execution: "client", status: "completed", tools: [
				{ type: "function", name: "mcp_lookup", description: "Look up", parameters, defer_loading: true },
			] },
			{ type: "unrecognized", tools: [{ type: "function", name: "powershell", parameters }] },
			{ role: "developer", content: "<tools>\n- mcp_lookup: Find data\n</tools>\nUse it once" },
			{ type: "custom_tool_call", call_id: "call-1", name: "codemode", input: "return 0" },
			{ type: "custom_tool_call_output", call_id: "call-1", output: "done" },
		],
	}, {
		api: "openai-responses",
		toolSnippets: { powershell: "Use it once" },
		toolGuidelines: { mcp_lookup: ["Use it once"] },
	});
	assert.ok(snapshot);
	const tools = snapshot.categories.find((category) => category.key === "tools");
	assert.deepEqual(Object.fromEntries(tools!.items.map(({ label, tokens }) => [label, tokens])), {
		read: 15,
		codemode: 8,
		mcp_lookup: 16,
	});
	assert.equal(tools?.tokens, 39);
	const results = snapshot.categories.find((category) => category.key === "toolResults");
	assert.deepEqual(results?.items.map(({ label, tokens }) => [label, tokens]), [["codemode 调用", 4], ["codemode 结果", 1]]);
});

test("context snapshot：未知模型图片与加密推理标未知，不伪装为零", () => {
	const snapshot = parseRequestSnapshot({
		input: [
			{ role: "user", content: [{ type: "input_image", image_url: "data:image/png;base64,AAA" }] },
			{ type: "reasoning", encrypted_content: "OPAQUE" },
		],
		tools: [],
	}, { api: "openai-responses", model: "unknown-model" });
	assert.ok(snapshot);
	const files = snapshot.categories.find((category) => category.key === "files");
	const messages = snapshot.categories.find((category) => category.key === "messages");
	assert.equal(files?.unknown, true);
	assert.equal(files?.tokens, 0);
	assert.equal(messages?.unknown, true);
	assert.equal(messages?.items.some((item) => item.unknown && item.tokens === 0), true);
});

test("context panel：独立估算不摊总量，未核实空间既不着色也不是剩余", async () => {
	const { buildContextPanelModel, largestRemainder } = await import(
		"../extensions/ui-style.modules/context-panel-view.ts"
	);
	assert.deepEqual(largestRemainder([1, 1, 1], 10), [4, 3, 3]);
	// 非零类至少占 1 格：预算不够也各给一格（允许略超真实占比）。
	const tiny = buildContextPanelModel({
		categories: [
			{ key: "system" as const, label: "系统提示词", chars: 400, items: [] },
			{ key: "files" as const, label: "文件", chars: 300, items: [] },
			{ key: "skills" as const, label: "技能提示词", chars: 200, items: [] },
		],
		windowTokens: 1_000_000,
		usedTokens: 10,
		reserveTokens: null,
	});
	assert.deepEqual(tiny.categories.map((c) => c.cells), [1, 1, 1], "每类至少 1 格");

	const categories = [
		{ key: "messages" as const, label: "对话消息", chars: 4000, items: [{ label: "助手回复", chars: 2500 }, { label: "用户消息", chars: 1500 }] },
		{ key: "tools" as const, label: "工具定义", chars: 2000, items: [{ label: "bash", chars: 2000 }] },
		{ key: "system" as const, label: "系统提示词", chars: 1000, items: [{ label: "规则", chars: 1000 }] },
		{ key: "files" as const, label: "文件", chars: 800, items: [{ label: "README.md", chars: 800 }] },
		{ key: "skills" as const, label: "技能提示词", chars: 200, items: [{ label: "tdd", chars: 200 }] },
	];
	const model = buildContextPanelModel({ categories, windowTokens: 100_000, usedTokens: 5000, reserveTokens: 16_000 });
	assert.equal(model.baseTokens, 5000);
	assert.equal(model.categories[0]?.tokens, 1000, "4000 字符单独估算，不从 5000 摊分");
	assert.equal(Math.round(model.percent * 10) / 10, 5, "已用占窗口 5%");
	// 网格 16×9 = 144 格：16% → 23 格预留；5% → 7 格已用；其余 114 空格。
	assert.equal(model.reserveCells, 23);
	assert.equal(model.freeCells, 144 - 7 - 23);
	assert.equal(model.grid.filter((cell) => cell >= 0).length, 5, "只给已核实的分类着色");
	assert.equal(model.grid.filter((cell) => cell === -1).length, 23, "预留格 23");
	assert.equal(model.grid.filter((cell) => cell === -3).length, 2, "已用区未被分配的格子留白");
	assert.equal(model.categories.reduce((acc, c) => acc + c.percent, 0), 2, "分类占窗口不等于 Pi 已用占比");
});

test("context panel：明细 Top 8 + 其余合计，渲染含三种字形且不超宽", async () => {
	const { buildContextPanelModel, renderContextPanelLines } = await import(
		"../extensions/ui-style.modules/context-panel-view.ts"
	);
	const items = Array.from({ length: 10 }, (_, i) => ({ label: `file-${i}`, chars: 100 * (10 - i) }));
	const model = buildContextPanelModel({
		categories: [
			{ key: "files" as const, label: "文件", chars: items.reduce((a, b) => a + b.chars, 0), items },
		],
		windowTokens: 100_000,
		usedTokens: 10_000,
		reserveTokens: null,
	});
	const labels = model.categories[0]!.items.map((item) => item.label);
	assert.equal(labels.length, 10, "上下文文件全列，不套 Top 8");
	// 技能与工具才套 Top 8：10 个技能 → 8 + 其余合计。
	const skillModel = buildContextPanelModel({
		categories: [{ key: "skills" as const, label: "技能提示词", chars: 1000, items: Array.from({ length: 10 }, (_, i) => ({ label: `s-${i}`, chars: 100 - i })) }],
		windowTokens: 100_000,
		usedTokens: 10_000,
		reserveTokens: null,
	});
	const skillLabels = skillModel.categories[0]!.items.map((item) => item.label);
	assert.equal(skillLabels.length, 9);
	assert.equal(skillLabels[8], "其余 2 个合计");
	const text = renderContextPanelLines(model, 74, plainTheme);
	assert.ok(text.some((line) => line.includes("⛁")));
	assert.ok(text.some((line) => line.includes("⛶")));
	assert.ok(text.some((line) => line.includes("压缩预留")));
	assert.ok(text.some((line) => line.includes("剩余")));
	// 排版：首行前 1 行、顶部汇总行与网格之间 1 行，网格/汇总各行之间不空行，明细区仍每行空一行。
	const headerAt = text.findIndex((line) => line.includes("上下文窗口"));
	assert.equal(headerAt, 1, "面板首行前留 1 行");
	assert.equal(text[headerAt + 1], "", "顶部汇总行后留 1 行");
	const firstGrid = headerAt + 2;
	const detailAt = text.findIndex((line) => line.includes("明细"));
	assert.ok(detailAt > firstGrid, "明细标题应在网格之后");
	for (let i = firstGrid; i < detailAt - 1; i += 1) {
		assert.notEqual(text[i], "", `上半部分第 ${i} 行不该是空行`);
	}
	assert.equal(text[detailAt - 1], "", "明细前留 1 行");
	assert.equal(text[detailAt + 1], "", "明细区仍每行空一行");
	for (const width of [40, 74]) {
		for (const line of renderContextPanelLines(model, width, plainTheme)) {
			assert.ok(visibleWidth(line) <= width, `超宽 ${visibleWidth(line)} > ${width}: ${line}`);
		}
	}
});

test("context panel：未知总量不由明细补齐；明细按类降序、类内降序", async () => {
	const { buildContextPanelModel, renderContextPanelLines } = await import(
		"../extensions/ui-style.modules/context-panel-view.ts"
	);
	const model = buildContextPanelModel({
		categories: [
			{ key: "system" as const, label: "系统提示词", chars: 400, items: [{ label: "规则", chars: 100 }, { label: "基础说明", chars: 300 }] },
			{ key: "messages" as const, label: "对话消息", chars: 800, items: [] },
		],
		windowTokens: 100_000,
		usedTokens: null,
		reserveTokens: null,
	});
	assert.equal(model.baseTokens, null);
	const header = renderContextPanelLines(model, 74, plainTheme)[1] ?? "";
	assert.match(header, /Pi 估算已用 未知/);
	assert.deepEqual(model.categories.map((c) => c.key), ["messages", "system"], "类按大小降序");
	assert.deepEqual(model.categories[1]!.items.map((i) => i.label), ["基础说明", "规则"], "类内按大小降序");
});

test("context panel：图表十二色取自主题层，值与原来一致", async () => {
	const { buildContextPanelModel, renderContextPanelLines } = await import(
		"../extensions/ui-style.modules/context-panel-view.ts"
	);
	const model = buildContextPanelModel({
		categories: [
			{ key: "system" as const, label: "系统提示词", chars: 400, items: [] },
			{ key: "files" as const, label: "文件", chars: 400, items: [] },
		],
		windowTokens: 100_000,
		usedTokens: 5000,
		reserveTokens: null,
	});
	const raw = renderContextPanelLines(model, 74, plainTheme).join("\n");
	// 图表格/汇总色直接取 `theme.ts` 的 `CONTEXT_CHART_COLORS`（不再各写私有常量）。
	assert.ok(raw.includes(sgr(CONTEXT_CHART_COLORS.system)), "system 类应用主题层图表色");
	assert.ok(raw.includes(sgr(CONTEXT_CHART_COLORS.project)), "文件类应用原项目上下文的主题图表色");
	// 值保持不变（回归）：system 原色 #8181CF、project 原色 #A8CF81。
	assert.equal(CONTEXT_CHART_COLORS.system.join(";"), "129;129;207");
	assert.equal(CONTEXT_CHART_COLORS.project.join(";"), "168;207;129");
});

test("startup：logo 取主题层装饰色，值不变", async () => {
	const { renderStartup } = await import("../extensions/ui-style.modules/startup-view.ts");
	const raw = renderStartup(undefined, 60, plainTheme).join("\n");
	// logo 与边框暖金均从 `theme.ts` 的装饰色区取；值与原实现一致。
	assert.ok(raw.includes(sgr(STARTUP_GOLD_RGB)), "启动页暖金来自主题层");
	assert.ok(raw.includes(sgr(STARTUP_LOGO_BLUE_RGB)), "logo 蓝来自主题层");
	assert.equal(STARTUP_LOGO_BLUE_RGB.join(";"), "79;142;179");

	// 空资源清单的占位只用术语「已载」，不写「已加载」。
	const empty = renderStartup({ context: [], skills: [], extensions: [] }, 60, plainTheme).join("\n");
	assert.ok(empty.includes("（未发现已载的资源）"), "空资源清单应使用「已载」");
	assert.equal(empty.includes("已加载"), false, "术语统一为「已载」");
});

// ---- 历史问答视图（history-view） -------------------------------------------

/** 一段典型分支：两轮问答（含思考/工具/工具结果）+ 一次压缩，中间掺着该忽略的条目。 */
function historyBranch(): unknown[] {
	const user = (id: string, text: unknown, iso: string) => ({
		type: "message",
		id,
		parentId: null,
		timestamp: iso,
		message: { role: "user", content: text, timestamp: 1 },
	});
	const assistant = (id: string, content: unknown[], iso: string) => ({
		type: "message",
		id,
		parentId: null,
		timestamp: iso,
		message: { role: "assistant", content, timestamp: 2 },
	});
	return [
		{ type: "message", id: "sys", timestamp: "2025-12-31T00:00:00.000Z", message: { role: "system", content: "" } },
		user("u1", "先把构建跑一遍", "2026-01-02T03:04:05.000Z"),
		{ type: "thinking_level_change", id: "tl", timestamp: "2026-01-02T03:04:06.000Z", thinkingLevel: "high" },
		assistant(
			"a1",
			[
				{ type: "thinking", thinking: "THINKING-SHOULD-NOT-APPEAR" },
				{ type: "text", text: "我先看看 **构建脚本**。" },
				{ type: "toolCall", name: "bash", arguments: "{}" },
				{ type: "text", text: "跑完了，绿的。" },
			],
			"2026-01-02T03:04:07.000Z",
		),
		{
			type: "message",
			id: "t1",
			timestamp: "2026-01-02T03:04:08.000Z",
			message: { role: "toolResult", toolName: "bash", content: [{ type: "text", text: "TOOL-OUTPUT-SHOULD-NOT-APPEAR" }] },
		},
		// 问题以块数组给出，图片块要丢掉
		user("u2", [{ type: "text", text: "再看一下编辑器" }, { type: "image", data: "x" }], "2026-01-02T03:10:00.000Z"),
		assistant("a2", [{ type: "text", text: "编辑器没问题。" }], "2026-01-02T03:10:05.000Z"),
		{
			type: "compaction",
			id: "c1",
			timestamp: "2026-01-02T03:20:00.000Z",
			summary: "早前讨论了构建与编辑器。",
			tokensBefore: 50_000,
			firstKeptEntryId: "u2",
		},
		{ type: "branch_summary", id: "b1", timestamp: "2026-01-02T03:21:00.000Z", summary: "BRANCH-SUMMARY" },
		{ type: "custom_message", id: "cm", timestamp: "2026-01-02T03:22:00.000Z", customType: "x", content: "CUSTOM-MESSAGE" },
		{ type: "usage", id: "us", timestamp: "2026-01-02T03:23:00.000Z", kind: "cache_warm", usage: {} },
	];
}

test("history view：按 user 消息切轮、assistant 正文分段按序、思考与工具只计数",  () => {
	const history = buildHistoryItems(historyBranch());
	assert.deepEqual(
		history.items.map((item) => item.kind),
		["turn", "turn", "compaction"],
		"两轮问答 + 一条压缩；system/分支摘要/自定义消息/用量条目一律不进列表",
	);
	const first = history.items[0]!;
	assert.equal(first.kind, "turn");
	if (first.kind !== "turn") return;
	assert.equal(first.no, 1);
	assert.equal(first.question, "先把构建跑一遍");
	assert.deepEqual(first.segments, ["我先看看 **构建脚本**。", "跑完了，绿的。"], "同一轮内多段正文按顺序保留");
	assert.equal(first.toolCalls, 1);
	assert.equal(first.thoughtRuns, 1);
	assert.equal(history.turns, 2);
	assert.equal(history.turns, computeSessionStats(historyBranch()).turnCount, "历史轮数应与 session-stats 的 user 轮数同口径");
});

test("history view：用户消息是块数组时只取 text 块（图片块不进列表）",  () => {
	const second = buildHistoryItems(historyBranch()).items[1]!;
	assert.equal(second.kind, "turn");
	if (second.kind !== "turn") return;
	assert.equal(second.question, "再看一下编辑器");
	assert.equal(second.no, 2);
});

test("history view：压缩摘要单独成条，带压缩前 token 数",  () => {
	const item = buildHistoryItems(historyBranch()).items[2]!;
	assert.equal(item.kind, "compaction");
	if (item.kind !== "compaction") return;
	assert.equal(item.summary, "早前讨论了构建与编辑器。");
	assert.equal(item.tokensBefore, 50_000);
});

test("history view：渲染含轮次头、问题、过程统计与正文，不泄露思考/工具输出；turnStarts 指向每轮头",  () => {
	const history = buildHistoryItems(historyBranch());
	const view = renderHistoryItems(history.items, {
		width: 80,
		theme: plainTheme,
		turns: history.turns,
		now: new Date(2026, 0, 2, 12, 0, 0).getTime(),
	});
	const text = view.lines.join("\n");
	const plain = text.replace(/\x1b\][^\x07]*\x07/g, "").replace(/\x1b\[[0-9;]*m/g, "");

	assert.match(plain, /(?:第 1 轮|1\/2)/, "第一轮的轮次头");
	assert.match(plain, /(?:第 2 轮|2\/2)/, "第二轮的轮次头");
	assert.ok(plain.includes("先把构建跑一遍"), "问题原文要在");
	assert.ok(plain.includes("我先看看"), "第一段正文要在");
	assert.ok(plain.includes("跑完了，绿的。"), "第二段正文要在");
	assert.ok(plain.includes("1 次工具调用"), "分区线应显示工具调用次数");
	assert.ok(plain.includes("1 段思考"), "分区线应显示思考段数");
	assert.ok(plain.includes("压缩摘要"), "压缩摘要要有分隔条目");
	assert.ok(plain.includes("50k tok"), "压缩前的 token 数要带单位");
	assert.ok(!plain.includes("THINKING-SHOULD-NOT-APPEAR"), "思考正文不进问答视图");
	assert.ok(!plain.includes("TOOL-OUTPUT-SHOULD-NOT-APPEAR"), "工具输出不进问答视图");
	assert.ok(!plain.includes("BRANCH-SUMMARY"), "分支摘要不进问答视图");
	assert.equal(view.turnStarts.length, 2);
	assert.equal(view.turnStarts[0], 0, "首轮头就在第一行");
	const firstLine = plain.split("\n")[0]!;
	assert.match(firstLine, /^━{3} (?:第 1 轮|1\/2)/, `轮次头是粗线分隔（整宽）：${firstLine}`);
	assert.ok(firstLine.trimEnd().endsWith("━"), "粗线填满整宽");
	assert.equal(plain.split("\n")[1], "", "分隔线下方留一个空行");
	assert.equal(plain.split("\n")[view.turnStarts[1]! - 1], "", "分隔线上方留一个空行");
	assert.ok(plain.includes("┄"), "压缩摘要用虚线区分（不是一轮）");
	assert.ok(!plain.split("\n").some((line) => /^[━]{3} (?:第 2 轮|2\/2)/.test(line) && line.includes("┄")), "轮次头不该用虚线");
	assert.match(plain.split("\n")[view.turnStarts[1]!]!, /(?:第 2 轮|2\/2)/, "turnStarts 指向下一轮的轮次头行");
	for (const line of view.lines) {
		assert.ok(visibleWidth(line) <= 80, `超宽 ${visibleWidth(line)} > 80`);
	}
});

test("history view：过程统计按数量省略——只有工具调用 / 两者都没有时不显示",  () => {
	const entries = [
		{ type: "message", id: "u", timestamp: "2026-01-02T03:04:05.000Z", message: { role: "user", content: "只跑了一次工具" } },
		{
			type: "message",
			id: "a",
			timestamp: "2026-01-02T03:04:06.000Z",
			message: { role: "assistant", content: [{ type: "toolCall", name: "bash" }, { type: "text", text: "好的" }] },
		},
		{ type: "message", id: "u2", timestamp: "2026-01-02T03:05:00.000Z", message: { role: "user", content: "纯问答" } },
		{
			type: "message",
			id: "a2",
			timestamp: "2026-01-02T03:05:01.000Z",
			message: { role: "assistant", content: [{ type: "text", text: "嗯" }] },
		},
	];
	const history = buildHistoryItems(entries);
	const view = renderHistoryItems(history.items, { width: 100, theme: plainTheme, turns: history.turns });
	const plain = view.lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");
	assert.ok(plain.includes("1 次工具调用"));
	assert.ok(!plain.includes("0 段思考") && !plain.includes("段思考"), "思考为 0 时整段省略");
	const secondTurn = plain.split("\n").slice(view.turnStarts[1]!);
	assert.ok(!secondTurn.some((line) => line.includes("次工具调用")), "两者都为 0 时不显示过程统计");
});

test("history view：轮数上限只保留最近的轮，并如实报丢掉的轮数",  () => {
	const history = buildHistoryItems(historyBranch());
	const capped = capHistoryItems(history.items, 1);
	assert.deepEqual(
		capped.items.map((item) => item.kind),
		["turn", "compaction"],
		"只保留最近一轮；它之后的压缩分隔条目跟着保留，被丢掉区间里的条目一起走",
	);
	assert.equal(capped.droppedTurns, 1);
	assert.equal((capped.items[0] as { no: number }).no, 2, "留下的是最近那一轮");
	assert.equal(capHistoryItems(history.items, 60).droppedTurns, 0, "轮数没超上限时原样返回");
});

test("history view：内宽跟终端走，但不超过 110（读代码需要的宽度上限）",  () => {
	assert.equal(historyInnerWidth(200), 110);
	assert.equal(historyInnerWidth(118), 110);
	assert.equal(historyInnerWidth(80), 72);
	assert.equal(historyInnerWidth(40), 32);
});

test("history view：边界——空历史、cap<=0、无/非法时间戳、极窄内宽都不炸", async () => {
	const { buildHistoryItems, capHistoryItems, historyInnerWidth, renderHistoryItems } = await import(
		"../extensions/ui-style.modules/history-view.ts"
	);
	const empty = renderHistoryItems([], { width: 80, theme: plainTheme, turns: 0 });
	assert.deepEqual(empty.lines, [], "空历史渲染为空内容（占位文案由面板负责）");
	assert.deepEqual(empty.turnStarts, []);
	assert.deepEqual(capHistoryItems([], 60), { items: [], droppedTurns: 0 });
	assert.deepEqual(capHistoryItems([], 0), { items: [], droppedTurns: 0 }, "空列表 cap<=0 也不该报丢掉轮数");

	const oneTurn = buildHistoryItems([
		{ type: "message", id: "u", timestamp: "not-a-date", message: { role: "user", content: "没有合法时间戳" } },
		{ type: "message", id: "a", message: { role: "assistant", content: [{ type: "text", text: "回复" }] } },
	]);
	assert.deepEqual(capHistoryItems(oneTurn.items, 0), { items: [], droppedTurns: 1 }, "cap<=0 时保留 0 轮、如实报丢掉 1 轮");
	const noClock = renderHistoryItems(oneTurn.items, { width: 40, theme: plainTheme, turns: 1 }).lines.join("\n");
	assert.doesNotMatch(noClock, /\d{2}:\d{2}/, "时间戳非法时不显示时钟");
	assert.match(noClock, /(?:第 1 轮|1\/1)/);

	assert.equal(historyInnerWidth(4), 1, "极窄终端至少给 1 列（不返回 0/负数）");
	const narrow = renderHistoryItems(oneTurn.items, { width: 1, theme: plainTheme, turns: 1 });
	assert.ok(narrow.lines.length > 0, "内宽钳到下限后仍能出内容");
});

test("history view：孤立 assistant 早于 user 时保留为未配对消息，不占轮号/锚点且保留原文/时间/用量",  () => {
	// 时间戳按本地时间构造（formatTurnStamp 用本地 getHours/getMinutes）；
	// 直接写带 Z 的 UTC 字面量在东八区会解析成 11:00，不是 03:00。
	const assistantAt = new Date(2026, 0, 2, 3, 0, 0).toISOString();
	const entries = [
		{
			type: "message",
			id: "a",
			timestamp: assistantAt,
			message: {
				role: "assistant",
				usage: { input: 1000, output: 20 },
				content: [{ type: "text", text: "开场的应答" }],
			},
		},
		{ type: "message", id: "u", timestamp: new Date(2026, 0, 2, 3, 1, 0).toISOString(), message: { role: "user", content: "然后呢" } },
	];
	const history = buildHistoryItems(entries);
	assert.equal(history.turns, 1, "孤立 assistant 不算轮次");
	assert.equal(history.turns, computeSessionStats(entries).turnCount, "历史轮数与 session-stats 一致（仅数 user）");

	const first = history.items[0]!;
	assert.equal(first.kind, "unpaired");
	if (first.kind !== "unpaired") return;
	assert.equal("no" in first, false, "未配对消息没有轮号");
	assert.equal(first.at, assistantAt, "保留孤立 assistant 的时间");
	assert.equal(first.inputTokens, 1000, "保留输入 token 用量");
	assert.equal(first.outputTokens, 20, "保留输出 token 用量");
	assert.deepEqual(first.segments, ["开场的应答"], "正文不丢");

	const second = history.items[1]!;
	assert.equal(second.kind, "turn");
	if (second.kind !== "turn") return;
	assert.equal(second.no, 1, "user 消息仍从第 1 轮开始");
	assert.equal(second.question, "然后呢");

	const view = renderHistoryItems(history.items, {
		width: 80,
		theme: plainTheme,
		turns: history.turns,
		now: new Date(2026, 0, 2, 12, 0, 0).getTime(),
	});
	const lines = view.lines.map((line) => line.replace(/\x1b\][^\x07]*\x07/g, "").replace(/\x1b\[[0-9;]*m/g, ""));
	const text = lines.join("\n");
	const unpairedHeader = lines.find((line) => line.includes("未配对的助手消息"));
	assert.ok(unpairedHeader, "应显示为未配对的助手消息");
	assert.ok(!/第\s*[01]\s*轮/.test(unpairedHeader!), `未配对消息不显示第 0/1 轮：${unpairedHeader}`);
	assert.ok(text.includes("开场的应答"));
	assert.ok(text.includes("然后呢"));
	assert.ok(text.includes("今天 03:00"), "保留时间展示");
	assert.ok(text.includes("↑1k ↓20 tok"), "保留用量展示");
	assert.ok(!text.includes("第 0 轮"), "不出现第 0 轮");
	assert.equal(view.turnStarts.length, 1, "只有 user 轮有跳轮锚点");
	assert.match(lines[view.turnStarts[0]!]!, /第 1 轮/, "锚点指向 user 轮次头");
	assert.equal(lines[view.turnStarts[0]! - 1], "", "未配对内容与 user 轮之间有留白");
});

test("history view：轮数只数 user——缺时间戳仍计轮，未配对不占最近 60 轮上限与锚点",  () => {
	const orphan = {
		type: "message",
		id: "a0",
		timestamp: "2026-01-02T02:59:00.000Z",
		message: { role: "assistant", content: [{ type: "text", text: "孤立应答" }] },
	};
	const entries = [
		orphan,
		{ type: "message", id: "u0", message: { role: "user", content: "缺时间戳的问题" } },
		{ type: "message", id: "a1", timestamp: "2026-01-02T03:01:00.000Z", message: { role: "assistant", content: [{ type: "text", text: "回复" }] } },
	];
	const history = buildHistoryItems(entries);
	assert.equal(history.turns, 1, "缺时间戳的 user 仍计轮");
	assert.equal(history.turns, computeSessionStats(entries).turnCount, "与 session-stats 的 turnCount 一致");
	const turns = history.items.filter((item) => item.kind === "turn");
	assert.deepEqual(turns.map((item) => (item as { no: number }).no), [1]);
	assert.equal(history.items[0]!.kind, "unpaired");

	const user = (index: number) => ({
		type: "message",
		id: `u${index}`,
		timestamp: "2026-01-02T03:00:00.000Z",
		message: { role: "user", content: `问题 ${index}` },
	});
	const atCap = buildHistoryItems([orphan, ...Array.from({ length: 60 }, (_, index) => user(index + 1))]);
	assert.equal(atCap.turns, 60);
	assert.equal(capHistoryItems(atCap.items, 60).droppedTurns, 0, "未配对条目不占最近 60 轮名额");
	assert.equal(capHistoryItems(atCap.items, 60).items.length, atCap.items.length, "恰好 60 轮时原样保留");

	const overCap = buildHistoryItems([orphan, ...Array.from({ length: 61 }, (_, index) => user(index + 1))]);
	assert.equal(overCap.turns, 61);
	const capped = capHistoryItems(overCap.items, 60);
	assert.equal(capped.droppedTurns, 1, "只丢掉最早的一轮 user");
	assert.equal(capped.items.filter((item) => item.kind === "turn").length, 60);
	const cappedView = renderHistoryItems(capped.items, { width: 80, theme: plainTheme, turns: overCap.turns });
	assert.equal(cappedView.turnStarts.length, 60, "跳轮锚点只对应保留的 60 轮");
	assert.ok(!cappedView.lines.join("\n").includes("未配对的助手消息"), "被截掉的早期未配对条目不占锚点/位置");
});

test("history view：问题照搬用户消息样式（图标 + 加粗 + 悬挂缩进），回复带助手图标",  () => {
	const history = buildHistoryItems([
		{
			type: "message",
			id: "u",
			timestamp: "2026-01-02T03:00:00.000Z",
			message: { role: "user", content: "第一行问题\n第二行问题\n\n```ts\nconst a = 1;\n```" },
		},
		{
			type: "message",
			id: "a",
			timestamp: "2026-01-02T03:01:00.000Z",
			message: { role: "assistant", content: [{ type: "text", text: "回复第一行\n\n```ts\nconst b = 2;\n```" }] },
		},
	]);
	const lines = renderHistoryItems(history.items, { width: 60, theme: plainTheme, turns: 1 }).lines;
	const strip = (text: string) => text.replace(/\x1b\][^\x07]*\x07/g, "").replace(/\x1b\[[0-9;]*m/g, "");

	// 问题：图标在第 0 列、正文加粗、续行悬挂到第 2 列
	const questionIndex = lines.findIndex((line) => strip(line).includes("第一行问题"));
	assert.ok(questionIndex >= 0, "问题行应在");
	assert.ok(lines[questionIndex]!.includes("\uE370"), "问题首行带用户消息图标 U+E370");
	assert.ok(lines[questionIndex]!.includes("\x1b[1m"), "问题正文加粗");
	const second = strip(lines[questionIndex + 1]!);
	assert.ok(second.startsWith("  第二行问题"), `问题续行应悬挂到第 2 列：${JSON.stringify(second)}`);

	// 代码块内容不加粗（与主视图一致）
	const fenceLines = lines.filter((line) => strip(line).includes("const a = 1;"));
	assert.ok(fenceLines.length > 0);
	for (const line of fenceLines) assert.ok(!line.includes("\x1b[1m"), "代码块内容不加粗");

	// 回复：首行带助手图标 U+E22C，正文不加粗
	const replyIndex = lines.findIndex((line) => strip(line).includes("回复第一行"));
	assert.ok(replyIndex >= 0, "回复行应在");
	assert.ok(lines[replyIndex]!.includes("\uE22C"), "回复首行带助手图标 U+E22C");
	assert.ok(!lines[replyIndex]!.includes("\x1b[1m"), "回复正文不加粗");

	for (const line of lines) assert.ok(visibleWidth(line) <= 60, `超宽 ${visibleWidth(line)} > 60`);
});

test("history view：耗时与 token 的短格式（12.3s / 3m12s / 1h02m；↑↓ 只报非零）",  () => {
	assert.equal(formatSpanShort(12_300), "12.3s");
	assert.equal(formatSpanShort(192_000), "3m12s");
	assert.equal(formatSpanShort(3_720_000), "1h02m");
	assert.equal(formatSpanShort(0), "0.0s");
	assert.equal(formatSpanShort(undefined), undefined);
	assert.equal(formatSpanShort(-1), undefined);
	assert.equal(turnTokenText(1200, 350), "↑1.2k ↓350 tok");
	assert.equal(turnTokenText(undefined, 0), "");
	assert.equal(turnTokenText(0, 5), "↓5 tok");
});

test("history view：分隔线是两组信息（轮次+时间 / 耗时+token+工具），窄终端按时间优先退化",  () => {
	const at = (h: number, m: number, s = 0, ms = 0) => new Date(new Date(2026, 0, 2, h, m, s).getTime() + ms).toISOString();
	const history = buildHistoryItems([
		{ type: "message", id: "u", timestamp: at(3, 0), message: { role: "user", content: "问一句" } },
		{
			type: "message",
			id: "a",
			timestamp: at(3, 0, 12, 300),
			message: {
				role: "assistant",
				usage: { input: 12_300, output: 350 },
				content: [{ type: "text", text: "答一句" }, { type: "toolCall", name: "bash" }],
			},
		},
	]);
	const now = new Date(2026, 0, 2, 12, 0, 0).getTime();
	const strip = (text: string) => text.replace(/\x1b\][^\x07]*\x07/g, "").replace(/\x1b\[[0-9;]*m/g, "");

	const wide = renderHistoryItems(history.items, { width: 100, theme: plainTheme, turns: 1, now }).lines.map(strip);
	const head = wide[0]!;
	assert.match(head, /^━{3} 第 1 轮 · 共 1 轮 · 今天 03:00 /, `左组应同时有轮次与时间：${head}`);
	assert.equal(wide[1], "", "分隔线下方留一个空行");
	assert.ok(head.includes("12.3s"), `右组应带耗时：${head}`);
	assert.ok(head.includes("↑12k ↓350 tok"), `右组应带输入/输出 token：${head}`);
	assert.ok(head.includes("1 次工具调用"), `右组应带工具次数：${head}`);

	// 窄终端：先丢工具、再丢 token、最后只留时间；轮次缩成 1/1
	const narrow = renderHistoryItems(history.items, { width: 34, theme: plainTheme, turns: 1, now }).lines.map(strip);
	const narrowHead = narrow[0]!;
	assert.ok(narrowHead.includes("1/1"), `窄终端轮次应缩成 1/1：${narrowHead}`);
	assert.ok(narrowHead.includes("03:00"), "时间优先保留（退化到 1/1 时仍带时刻）");
	assert.ok(!narrowHead.includes("次工具调用"), `窄终端应先丢工具次数：${narrowHead}`);
	for (const line of narrow) assert.ok(visibleWidth(line) <= 34, `超宽 ${visibleWidth(line)} > 34`);
});

test("history view：分区线只有一种颜色——胭脂红（旧版混 token 会花掉）",  () => {
	const plainWithAppearance = { appearance: "dark" } as never;
	const at = new Date(2026, 0, 2, 17, 53, 0).toISOString();
	const history = buildHistoryItems([
		{ type: "message", id: "u", timestamp: at, message: { role: "user", content: "问" } },
		{
			type: "message",
			id: "a",
			timestamp: new Date(2026, 0, 2, 17, 53, 23).toISOString(),
			message: { role: "assistant", usage: { input: 291_000, output: 1700 }, content: [{ type: "text", text: "答" }, { type: "toolCall" }] },
		},
	]);
	const head = renderHistoryItems(history.items, { width: 110, theme: plainWithAppearance, turns: 19, now: Date.now() }).lines[0]!;
	const colors = [...head.matchAll(/\x1b\[38;2;(\d+;\d+;\d+)m/gu)].map((m) => m[1]);
	assert.ok(colors.length > 0, "分区线要有颜色");
	assert.equal(new Set(colors).size, 1, `整条线只能有一种颜色，实际：${[...new Set(colors)].join(" / ")}`);
	assert.equal(colors[0], CARMINE_ON_DARK_RGB.join(";"), "深色主题用胭脂红 #E23E57");
});


test("overlay 定位区域 = 终端顶部 ~ 输入框上边框（扫不到时按 8 行估算）",  () => {
	const screen = Array.from({ length: 24 }, (_, i) => `line ${i}`);
	screen[17] = "\x1b[38;2;1;2;3m╭────────╮\x1b[39m"; // 输入框上边框带 ANSI
	assert.deepEqual(overlayRegion(screen, 24), { top: 1, bottom: 17 }, "区域到输入框上边框为止");

	// 圆角编辑器关掉 / 拿不到屏幕：底部按 dock 估算 8 行
	assert.deepEqual(overlayRegion([], 24), { top: 1, bottom: 16 });

	// 极矮终端：区域不越界
	assert.deepEqual(overlayRegion([], 10), { top: 1, bottom: 4 });
	assert.deepEqual(overlayRegion([], 4), { top: 1, bottom: 4 });
	assert.deepEqual(overlayRegion([], 2), { top: 1, bottom: 2 }, "rows=2 时底边不超过终端");

	// 输入框在最上面时也不会反过来（区域至少 3 行）
	assert.deepEqual(overlayRegion(["╭─╮"], 24), { top: 1, bottom: 4 });
});

test("命令菜单本地化：命中换中文并保留参数提示，未命中原样返回", async () => {
	const { localizeCommandItems } = await import("../extensions/ui-style.modules/command-labels.ts");
	const items = [
		{ value: "model", label: "model", description: "<provider/model> — Select model (opens selector UI)" },
		{ value: "session", label: "session", description: "Show session info and stats" },
		{ value: "skill:tdd", label: "skill:tdd", description: "Test-driven development" },
	];
	const out = localizeCommandItems(items);
	assert.equal(out[0]!.description, "<provider/model> — 选择模型（打开选择器）", "参数提示保留、描述换中文");
	assert.equal(out[1]!.description, "查看会话信息与统计");
	assert.deepEqual(out[2], items[2], "未收录的命令原样返回");
	assert.deepEqual(localizeCommandItems([]), []);
	assert.equal(items[0]!.description, "<provider/model> — Select model (opens selector UI)", "不修改入参");
});

// ---------------------------------------------------------------------------
// ticket 03：共享块标题的「目标」（工具标题：路径 / 命令首行 / pattern）
// ---------------------------------------------------------------------------

test("toolTarget：路径 / 命令首行 / pattern / 未知工具首个字符串参数", () => {
	// 读写编辑列目录：路径
	assert.deepEqual(toolTarget("read", { file_path: "/home/u/a/b.ts" }), { kind: "path", text: "/home/u/a/b.ts" });
	assert.deepEqual(toolTarget("write", { file_path: "/tmp/x.txt", content: "a\nb" }), { kind: "path", text: "/tmp/x.txt" });
	assert.deepEqual(toolTarget("edit", { path: "/tmp/x.txt", edits: [] }), { kind: "path", text: "/tmp/x.txt" });
	assert.deepEqual(toolTarget("ls", { path: "/tmp" }), { kind: "path", text: "/tmp" });

	// 执行类：命令首行（多行只留第一行）
	assert.deepEqual(toolTarget("bash", { command: "npm test\nrm -rf /tmp/x\n" }), { kind: "text", text: "npm test" });
	assert.deepEqual(toolTarget("powershell", { command: "Get-ChildItem -Recurse" }), { kind: "text", text: "Get-ChildItem -Recurse" });
	assert.deepEqual(toolTarget("codemode", { code: "const x = 1;\nconsole.log(x);" }), { kind: "text", text: "const x = 1;" });

	// 搜索类：pattern
	assert.deepEqual(toolTarget("grep", { pattern: "foo\\s+bar", path: "/tmp" }), { kind: "text", text: "foo\\s+bar" });
	assert.deepEqual(toolTarget("find", { pattern: "*.ts", path: "/tmp" }), { kind: "text", text: "*.ts" });

	// 未知工具（MCP / 其它扩展）：首个非空字符串参数（空串跳过）
	assert.deepEqual(toolTarget("mcp__fs__read", { query: "", path: "/srv/app/main.rs" }), { kind: "path", text: "/srv/app/main.rs" });
	assert.deepEqual(toolTarget("mcp__foo__bar", { q: 1, name: "alpha" }), { kind: "text", text: "alpha" });

	// 没有可用参数：不显示目标
	assert.equal(toolTarget("mcp__foo__bar", { q: 1, n: 2 }), undefined);
	assert.equal(toolTarget("mcp__foo__bar", undefined), undefined);
	assert.equal(toolTarget("read", { file_path: "   " }), undefined);

	// web 的 query/URL 不进标题，由面板统一并入内容窗口
	assert.equal(toolTarget("web_search", { query: "site:example.com lang:zh" }), undefined);
	assert.equal(toolTarget("web_fetch", { url: "https://example.com/a/b" }), undefined);
});

test("targetText：路径 home 缩写 + 左省略保末尾；命令折叠空白 + 右截断", () => {
	const home = homedir().replace(/\\/gu, "/");
	const path = `${home}/work/app/src/a-really-long-file-name.ts`;

	assert.equal(targetText({ kind: "path", text: path }, 100), "~/work/app/src/a-really-long-file-name.ts");

	// 预算够放文件名时从左侧省略目录、保住末尾
	const narrow = targetText({ kind: "path", text: path }, 30)!;
	assert.ok(visibleWidth(narrow) <= 30, `路径目标要收在预算内：${narrow}`);
	assert.ok(narrow.startsWith("…/"), `长路径从左侧省略：${narrow}`);
	assert.ok(narrow.endsWith("a-really-long-file-name.ts"), `保住文件名：${narrow}`);

	assert.equal(targetText({ kind: "text", text: "  npm   run\n  build  " }, 40), "npm run build", "折叠空白 + 只留首行");
	assert.equal(targetText({ kind: "text", text: "npm test -- --watch=false --coverage" }, 12), "npm test --…", "长命令从右侧截断，保住动词");
	assert.equal(targetText({ kind: "text", text: "echo hi" }, 0), undefined, "没有预算就不显示目标");
});

test("toolAccent / isCoreTool：内置工具族与注册工具族，且都有专用面板规格", () => {
	const coreNames = ["bash", "powershell", "read", "write", "edit", "grep", "find", "ls"];
	for (const name of coreNames) {
		assert.equal(isCoreTool(name), true, `${name} 是内置工具`);
		assert.equal(toolAccent(name), PALETTE_TOOL_CORE, `${name} 用内置工具色`);
		assert.equal(hasPanelSpec(name), true, `${name} 必须有专用面板规格（表键派生 toolName）`);
	}
	for (const name of ["codemode", "web_search", "web_fetch", "mcp__foo__bar", "subagent"]) {
		assert.equal(isCoreTool(name), false, `${name} 是注册工具`);
		assert.equal(toolAccent(name), PALETTE_TOOL_REGISTERED, `${name} 用注册工具色`);
		assert.equal(hasPanelSpec(name), name === "codemode" || name === "web_search" || name === "web_fetch", `${name} 的面板规格表键应准确`);
	}
});

test("layoutBlockHeader：按行数 → 耗时 → 身份降级，1~200 列都不超宽", () => {
	const spec = { icon: "\uF489", label: "Bash", accent: PALETTE_TOOL_CORE };
	const parts = { clock: "1.2s", lines: "20 行" };
	for (let width = 7; width <= 200; width++) {
		const layout = layoutBlockHeader(width, spec, parts);
		const line = stripAnsi(blockHeaderLine(spec, layout, { running: false }));
		assert.ok(visibleWidth(UI_INDENT + line) <= width, `width=${width} 超宽：${line}`);
		if (width >= 30) {
			assert.equal(layout.lines, "20 行");
			assert.equal(layout.clock, "1.2s");
		}
	}
	assert.deepEqual(layoutBlockHeader(1, spec, parts), {});
});

test("blockHeaderLine：错误只追加 ✘，标题色不变（类别色）", () => {
	const spec = { icon: "\uF489", label: "Bash", accent: PALETTE_TOOL_CORE };
	const plain = blockHeaderLine(spec, layoutBlockHeader(80, spec, {}), { running: false });
	const failed = blockHeaderLine(spec, layoutBlockHeader(80, spec, {}, { error: true }), { running: false });
	assert.ok(stripAnsi(failed).includes("Bash ✘"), `错误标记紧跟工具名：${stripAnsi(failed)}`);
	assert.equal(stripAnsi(plain).includes("✘"), false);
	const fg = (line: string) => line.match(/\x1b\[38;2;(\d+;\d+;\d+)m/u)?.[1];
	assert.equal(fg(failed), fg(plain), "错误不改标题色");
	assert.equal(fg(failed), PALETTE_TOOL_CORE.join(";"));
	assert.ok(failed.includes(sgr(PALETTE_BAD) + " ✘"), "错误标记用错误红");
});

test("layoutBlockHeader：错误态的 ` ✘` 计入宽度预算，窄宽也不超宽", () => {
	const spec = { icon: "\uF489", label: "Bash", accent: PALETTE_TOOL_CORE };
	const parts = { clock: "1.2s", lines: "20 行" };
	for (let width = visibleWidth(UI_INDENT) + visibleWidth("\uF489 Bash ✘"); width <= 200; width++) {
		const layout = layoutBlockHeader(width, spec, parts, { error: true });
		const line = stripAnsi(blockHeaderLine(spec, layout, { running: false }));
		assert.ok(visibleWidth(UI_INDENT + line) <= width, `width=${width} 错误态超宽：${line}`);
	}
});

test("结构化失败摘要和红叉共用同一份标题布局判定", () => {
	const width = 18;
	const spec = { label: "Search", accent: PALETTE_TOOL_REGISTERED };
	const options = { running: false, error: true };
	const layout = layoutBlockHeader(width, spec, { summary: { text: "搜索失败" } }, options);
	const line = stripAnsi(UI_INDENT + blockHeaderLine(spec, layout, options));
	assert.equal(line, " Search · 搜索失败");
	assert.ok(visibleWidth(line) <= width);
});

// ---------------------------------------------------------------------------
// 技能横幅：标题标签 / frontmatter 描述 / 折叠头窗
// ---------------------------------------------------------------------------

test("skillTitleLabel：标题只报技能名与正文 token，不再显示「已载」", () => {
	assert.equal(skillTitleLabel("tdd", 1234), "tdd · 1.2k tok");
	assert.equal(skillTitleLabel("", 0), "技能 · 0 tok", "没有技能名也不编造状态词");
	assert.equal(skillTitleLabel("tdd", 1234).includes("已载"), false);
});

test("compressionPercent：50k→32k 为 36%，before<=0 不算百分比",  () => {
	assert.equal(compressionPercent(50_000, 32_000), 36);
	assert.equal(compressionPercent(0, 32_000), undefined);
	assert.equal(compressionPercent(-1, 0), undefined);
	const title = compactionTitle({ tokensBefore: 50_000 }, { elapsedMs: 1000, tokensAfter: 32_000 })
		.replace(/\\x1b\\[[0-9;]*m/gu, "");
	assert.match(title, /50k → 32k tok（减少 36%）/);
	const noBefore = compactionTitle({ tokensBefore: 0 }, { elapsedMs: 1000, tokensAfter: 32_000 });
	assert.doesNotMatch(noBefore, /减少/);
});

test("parseSkillDescription：单行与块标量（| / >）都读得出；缺失或读不到返回空", () => {
	const oneLine = "---\nname: demo\ndescription: 用来写测试的技能\n---\n\n# demo\n";
	assert.equal(parseSkillDescription(oneLine), "用来写测试的技能");

	// `|` 字面块：缩进的后续行都并进描述（压成一行显示）
	const literal = "---\nname: demo\ndescription: |\n  第一行\n  第二行\n---\n正文\n";
	assert.equal(parseSkillDescription(literal), "第一行 第二行");

	// `>` 折叠块：出现在别的键之前也要读完
	const folded = "---\ndescription: >-\n  一行\n  两行\nname: demo\n---\n正文";
	assert.equal(parseSkillDescription(folded), "一行 两行");

	// 引号包起来的值去掉引号
	assert.equal(parseSkillDescription('---\ndescription: "带引号的描述"\n---\n'), "带引号的描述");

	// 没有 description / 值为空 / 压根没有 frontmatter
	assert.equal(parseSkillDescription("---\nname: demo\n---\n正文"), "");
	assert.equal(parseSkillDescription("---\ndescription:\n---\n正文"), "");
	assert.equal(parseSkillDescription("没有 frontmatter 的正文"), "");
});

test("技能横幅生产折叠窗：提示在顶部 + 前 3 行头窗，短内容无提示", async () => {
	const { SkillInvocationMessageComponent } = await import("@earendil-works/pi-coding-agent");
	const { patchSkillBanner, unpatchSkillBanner, resetSkillDescriptionCache } = await import(
		"../extensions/ui-style.modules/skill-banner.ts"
	);
	patchSkillBanner();
	try {
		const body = Array.from({ length: 6 }, (_, i) => `第 ${i + 1} 行`).join("\n");
		const banner = new SkillInvocationMessageComponent({ name: "demo", content: body });
		const lines = banner.render(80).map((line) => stripAnsi(line));
		const contentRows = lines.filter((line) => /第 \d+ 行/u.test(line));
		assert.equal(contentRows.length, 3, `只显示正文前 3 行：${lines.join("\n")}`);
		const text = lines.join("\n");
		assert.ok(text.includes("第 1 行") && text.includes("第 3 行"));
		assert.ok(!text.includes("第 4 行"), "第 4 行起不进头窗");
		const hintRow = lines.findIndex((line) => line.includes("… 还有 3 行"));
		assert.ok(hintRow >= 0, `超过 3 行要显示隐藏提示：${text}`);
		assert.ok(hintRow < lines.findIndex((line) => line.includes("第 1 行")), "提示在头窗顶部");

		const short = new SkillInvocationMessageComponent({
			name: "short",
			content: "第 1 行\n第 2 行\n第 3 行",
		});
		const shortText = short.render(80).map((line) => stripAnsi(line)).join("\n");
		assert.ok(!shortText.includes("还有"), "恰好 3 行时不显示提示");
		assert.ok(shortText.includes("第 1 行") && shortText.includes("第 3 行"));

		const empty = new SkillInvocationMessageComponent({ name: "empty", content: "" });
		assert.ok(!empty.render(80).map((line) => stripAnsi(line)).join("\n").includes("还有"), "空正文不占行");
	} finally {
		unpatchSkillBanner();
		resetSkillDescriptionCache();
	}
});

// ---- ticket 10：其余块换色（摘要 / 子代理 / 历史 / diff） -------------------

test("摘要块：压缩标题用压缩色 PALETTE_COMPACTION，分支摘要仍用摘要色 PALETTE_SUMMARY",  () => {

	const compaction = compactionTitle({ tokensBefore: 12345 }, { elapsedMs: 1800, tokensAfter: 4000 });
	assert.ok(compaction.includes(sgr(PALETTE_COMPACTION)), `压缩摘要标题应用压缩色：${JSON.stringify(compaction)}`);
	assert.ok(!compaction.includes(sgr(PALETTE_SUMMARY)), `压缩摘要标题不该再用摘要色：${JSON.stringify(compaction)}`);
	assert.ok(!compaction.includes("177;142;250"), "不再用旧的紫色 ACCENT_VIOLET");

	const branch = branchTitle({ fromId: "a1b2c3d4e5f6", summary: "分支摘要内容" });
	assert.ok(branch.includes(sgr(PALETTE_SUMMARY)), `分支摘要标题应用摘要色：${JSON.stringify(branch)}`);
	assert.ok(!branch.includes(sgr(PALETTE_COMPACTION)), `分支摘要不该用压缩色：${JSON.stringify(branch)}`);
	assert.ok(!branch.includes("177;142;250"), "不再用旧的紫色 ACCENT_VIOLET");
});

test("子代理：标题用注册工具色、任务行用暗黄、成功/失败状态用成功绿/错误红",  () => {
	const title = layoutSubagentTitle(subagentTitleData("scout", { kind: "ok" }, { startedAt: 1_000, endedAt: 1_500 }, false), { width: 100 }).line;
	assert.deepEqual(ACCENT_SUBAGENT, PALETTE_TOOL_REGISTERED, "子代理标题色 = 注册工具色");
	assert.ok(title.includes(sgr(PALETTE_TOOL_REGISTERED)), `标题应用注册工具色：${JSON.stringify(title)}`);
	assert.notDeepEqual(TASK_TEXT_RGB, PALETTE_WARN, "任务行暗黄应与当前操作亮黄箭头区分开");
	assert.ok(TASK_TEXT_RGB.every((ch, i) => ch < PALETTE_WARN[i]!), `任务色应向黑压暗：${JSON.stringify(TASK_TEXT_RGB)}`);
	const dim = (rgb: typeof PALETTE_OK) => mixRgb(rgb, [0, 0, 0], 0.25);
	assert.ok(statusMarkText({ kind: "ok" }).includes(sgr(PALETTE_OK) + "✔"));
	assert.ok(statusMarkText({ kind: "fail" }).includes(sgr(PALETTE_BAD) + "✘"));
	assert.ok(statusMarkText({ kind: "running" }, 0, 0).includes(sgr(dim(PALETTE_WARN)) + spiralCometFrame(0, 0)));
	assert.ok(!statusMarkText({ kind: "running" }, 0, 0).includes(sgr(dim(PALETTE_TOOL_REGISTERED))));
	// 标题内的耗时与状态彗星使用同一个入参 now，不另读 Date.now()。
	assert.ok(stripAnsi(layoutSubagentTitle(subagentTitleData("scout", { kind: "running" }, { startedAt: 1_000 }, true, 2_500), { width: 100 }).line).includes("1.5s"));
});

test("历史问答视图：助手图标用主色，用户消息仍为用户色，不再用旧天蓝",  () => {

	// 主题替身：把 userMessageText 映射到用户色，其余原样。
	const themed = {
		appearance: "dark",
		fg: (token: string, text: string): string =>
			token === "userMessageText" ? `${sgr(PALETTE_USER_DARK)}${text}\x1b[39m` : text,
	};
	const history = buildHistoryItems(historyBranch());
	const view = renderHistoryItems(history.items, {
		width: 80,
		theme: themed as never,
		turns: history.turns,
		now: new Date(2026, 0, 2, 12, 0, 0).getTime(),
	});
	const text = view.lines.join("\n");

	assert.ok(
		text.includes(`${sgr(PALETTE_ACCENT)}${ICON_ASSISTANT_MESSAGE}`),
		"助手图标应用主色 PALETTE_ACCENT",
	);
	assert.ok(
		text.includes(`${sgr(PALETTE_USER_DARK)}${ICON_USER_MESSAGE}`),
		"用户图标仍为用户色 PALETTE_USER_DARK（深色外观）",
	);
	assert.ok(!text.includes("\x1b[38;2;125;211;252m"), "不再用旧天蓝 SKY_BLUE");
});

test("diff 预览：增加行用成功色、删除行用错误色",  () => {
	assert.ok(colorizeDiffLine("+ 新增一行").includes(sgr(PALETTE_OK)), "增加行应用 PALETTE_OK");
	assert.ok(colorizeDiffLine("- 删除一行").includes(sgr(PALETTE_BAD)), "删除行应用 PALETTE_BAD");
	assert.ok(!colorizeDiffLine("+ 新增一行").includes("63;185;80"), "不再用旧 OK_GREEN");
	assert.ok(!colorizeDiffLine("- 删除一行").includes("248;81;73"), "不再用旧 BAD_RED");
});

// ---- ticket 11：契约收缩（删除旧色常量） -----------------------------------

test("主题契约：旧色常量不再导出，唯一颜色来源只剩色板 / 装饰色", async () => {
	const theme = await import("../extensions/ui-style.modules/theme.ts");
	const removed = [
		"ACCENT_BLUE",
		"ACCENT_CYAN",
		"ACCENT_GREEN",
		"ACCENT_VIOLET",
		"OK_GREEN",
		"WARN_YELLOW",
		"BAD_RED",
		"MUTED",
		"DIM_GRAY",
		"DIM_GRAY_RGB",
		"SKY_BLUE",
		"SKY_BLUE_RGB",
		"CORAL",
		"CARMINE_DARK",
		"CARMINE_LIGHT",
		"THINKING_YELLOW_RGB",
	];
	for (const name of removed) {
		assert.ok(!(name in theme), `旧常量 ${name} 不应再导出`);
	}
	// 历史胭脂红改以 Rgb + sgr 保留深/浅两值，值不得丢。
	assert.deepEqual(theme.CARMINE_ON_DARK_RGB, [226, 62, 87], "深色主题胭脂红 #E23E57");
	assert.deepEqual(theme.CARMINE_ON_LIGHT_RGB, [166, 38, 57], "浅色主题胭脂红 #A62639");
});

test("GitStatusPoller：缓存 TTL、失败退避与换 cwd 重置", async () => {
	const { GitStatusPoller, GIT_STATUS_TTL_MS, GIT_STATUS_ERROR_TTL_MS } = await import(
		"../extensions/ui-style.modules/git-status-poller.ts"
	);
	const calls: Array<{ cwd: string; cb: (error: unknown, stdout: string) => void }> = [];
	const updates: Array<{ changed: number; ahead: number; behind: number } | null> = [];
	let now = 1000;
	const poller = new GitStatusPoller({
		exec: (cwd, cb) => { calls.push({ cwd, cb }); },
		now: () => now,
		onUpdate: (status) => updates.push(status),
	});
	const output = "## main...origin/main [ahead 2, behind 1]\n M a\n?? b\n";
	const expected = { changed: 2, ahead: 2, behind: 1 };
	assert.equal(poller.read("/repo"), undefined);
	assert.equal(calls.length, 1);
	assert.equal(calls[0]!.cwd, "/repo");
	assert.equal(poller.read("/repo"), undefined, "飞行中再次 read 不重复 fork");
	assert.equal(calls.length, 1);
	calls[0]!.cb(null, output);
	assert.deepEqual(updates, [expected]);
	assert.deepEqual(poller.read("/repo"), expected);
	now += GIT_STATUS_TTL_MS - 1;
	poller.read("/repo");
	assert.equal(calls.length, 1, "TTL 未到不刷新");
	now += 1;
	poller.read("/repo");
	assert.equal(calls.length, 2, "TTL 到点刷新");
	calls[1]!.cb(new Error("git failed"), "");
	assert.deepEqual(updates, [expected, null]);
	assert.equal(poller.read("/repo"), null);
	now += GIT_STATUS_TTL_MS;
	poller.read("/repo");
	assert.equal(calls.length, 2, "失败后按更长的退避等待");
	now += GIT_STATUS_ERROR_TTL_MS - GIT_STATUS_TTL_MS;
	poller.read("/repo");
	assert.equal(calls.length, 3, "退避到点后重试");
	poller.read("/other");
	assert.equal(calls.length, 4, "换 cwd 立即刷新，不继承旧退避");
	assert.equal(calls[3]!.cwd, "/other");
});

test("GitStatusPoller：旧 cwd 迟到回调不覆盖新 cwd，dispose 后不再回调",  () => {
	const calls: Array<{ cwd: string; cb: (error: unknown, stdout: string) => void }> = [];
	const updates: unknown[] = [];
	const poller = new GitStatusPoller({
		exec: (cwd, cb) => { calls.push({ cwd, cb }); },
		now: () => 1000,
		onUpdate: (status) => updates.push(status),
	});
	poller.read("/a");
	poller.read("/b");
	assert.equal(calls.length, 2);
	calls[0]!.cb(null, "## main\n M stale\n");
	assert.deepEqual(updates, [], "旧 cwd 回调丢弃且不重绘");
	assert.equal(poller.read("/b"), undefined, "新 cwd 仍处于飞行中，不被旧回调清掉 pending");
	assert.equal(calls.length, 2);
	calls[1]!.cb(null, "## main\n?? fresh\n");
	assert.deepEqual(updates, [{ changed: 1, ahead: 0, behind: 0 }]);
	assert.deepEqual(poller.read("/b"), { changed: 1, ahead: 0, behind: 0 });

	const disposedCalls: Array<{ cb: (error: unknown, stdout: string) => void }> = [];
	const disposedUpdates: unknown[] = [];
	const disposedPoller = new GitStatusPoller({
		exec: (_cwd, cb) => { disposedCalls.push({ cb }); },
		now: () => 1000,
		onUpdate: (status) => disposedUpdates.push(status),
	});
	disposedPoller.read("/c");
	disposedPoller.dispose();
	disposedPoller.read("/d");
	assert.equal(disposedCalls.length, 1, "dispose 后不再启动新请求");
	disposedCalls[0]!.cb(null, "## main\n?? ignored\n");
	assert.deepEqual(disposedUpdates, [], "dispose 后迟到回调不再更新");
});

test("ContextCapture：请求/原始 usage/消息校准，失败重置与旧会话隔离", async () => {
	const { ContextCapture } = await import("../extensions/ui-style.modules/context-capture.ts");
	const capture = new ContextCapture();
	const options = { api: "openai-completions", model: "gpt-6-luna", cwd: "/p" };
	const payload = {
		messages: [
			{ role: "system", content: "<preamble>SYS</preamble>" },
			{ role: "user", content: "hello" },
		],
		tools: [],
	};
	const model = { provider: "p", api: "openai-completions", id: "gpt-6-luna" };
	const request = { sessionId: "s1", payload, options, model };
	const assistant = {
		role: "assistant", provider: "p", api: "openai-completions", model: "gpt-6-luna",
		responseId: "r1", stopReason: "stop", usage: { input: 900 },
	};

	capture.beginRequest(request);
	assert.equal(capture.view("s1").snapshot?.calibrated, false);
	assert.equal(capture.view("s2").snapshot, undefined, "旧会话看不到当前请求");
	capture.observeStreamUsage({
		provider: "p", api: "openai-completions", model: "gpt-6-luna",
		data: { id: "r1", usage: { prompt_tokens: 1000 } },
	}, model);
	capture.completeMessage({ sessionId: "s1", message: assistant, currentModel: model });
	const view = capture.view("s1");
	assert.equal(view.reportedInput, 1000, "原始流 usage 优先于消息 usage");
	assert.equal(view.snapshot?.calibrated, true);
	assert.equal(view.snapshot?.countedInput, 1000);
	assert.equal(view.snapshot?.categories.reduce((sum, category) => sum + category.tokens, 0), 1000);

	capture.beginRequest(request);
	capture.completeMessage({
		sessionId: "s1",
		message: { ...assistant, stopReason: "error" },
		currentModel: model,
	});
	assert.equal(capture.view("s1").snapshot, undefined, "失败消息清掉快照");
	assert.equal(capture.view("s1").reportedInput, undefined, "失败消息清掉实报");

	capture.beginRequest({ sessionId: "s1", payload: { input: [], previous_response_id: "resp-old" }, options: { api: "openai-responses" } });
	capture.completeMessage({
		sessionId: "s1",
		message: { ...assistant, api: "openai-responses", usage: { input: 12_345 } },
		currentModel: { provider: "p", api: "openai-responses", id: "gpt-6-luna" },
	});
	assert.equal(capture.view("s1").snapshot, undefined, "partial 快照不展示明细");
	assert.equal(capture.view("s1").reportedInput, 12_345, "partial 仍保留实报输入");

	capture.beginRequest(request);
	capture.observeStreamUsage({
		provider: "other", api: "openai-completions", model: "gpt-6-luna",
		data: { id: "r1", usage: { prompt_tokens: 9999 } },
	}, model);
	capture.completeMessage({ sessionId: "s1", message: { ...assistant, usage: { input: 500 } }, currentModel: model });
	assert.equal(capture.view("s1").reportedInput, 500, "模型不匹配时丢弃原始流 usage，回退消息 usage");

	capture.reset();
	assert.equal(capture.view("s1").snapshot, undefined);
	assert.equal(capture.view("s1").reportedInput, undefined);
});

test("resources-evidence：核实 MCP/扩展来源，宿主异常时保留未知", async () => {
	const { collectResourceEvidence } = await import("../extensions/ui-style.modules/resources-evidence.ts");
	const entries = [{ type: "message" }];
	const evidence = collectResourceEvidence({
		getAllTools: () => [
			{ name: "mcp__docs__lookup", sourceInfo: { path: "builtin:mcp" }, namespace: { name: "mcp__docs", aliases: ["docs"] } },
			{ name: "mcp__docs__local", sourceInfo: { path: "/tmp/ext/index.ts" }, namespace: { name: "mcp__docs", aliases: ["docs"] } },
			{ name: "read", sourceInfo: { path: "builtin:read" } },
			{ name: "subagent", sourceInfo: { path: "/tmp/subagent/index.ts" } },
		],
		getCommands: () => [
			{ source: "extension", sourceInfo: { path: "/tmp/command-only/index.ts" } },
			{ source: "skill", sourceInfo: { path: "/tmp/skill/SKILL.md" } },
		],
	}, {
		sessionManager: { getBranch: () => entries },
		getSystemPrompt: () => "PROMPT",
	});
	assert.equal(evidence.entries, entries);
	assert.equal(evidence.systemPrompt, "PROMPT");
	assert.deepEqual([...evidence.extensions].sort(), ["command-only", "ext", "subagent"]);
	assert.deepEqual(evidence.mcpSources.get("mcp__docs__lookup"), { server: "docs", member: "lookup" });
	assert.equal(evidence.mcpSources.get("mcp__docs__local"), null);
	assert.equal(evidence.mcpSources.has("read"), false);

	const fallback = collectResourceEvidence({
		getAllTools: () => { throw new Error("no tools"); },
		getCommands: () => { throw new Error("no commands"); },
	}, {
		sessionManager: { getBranch: () => { throw new Error("no branch"); } },
		getSystemPrompt: () => { throw new Error("no prompt"); },
	});
	assert.equal(fallback.entries, undefined);
	assert.equal(fallback.systemPrompt, undefined);
	assert.deepEqual(fallback.extensions, []);
	assert.equal(fallback.mcpSources.size, 0);
});

test("createSessionInfoCollector：每个 collector 独立收集分支统计与 usage", async () => {
	const { createSessionInfoCollector } = await import("../extensions/ui-style.modules/info-panel-view.ts");
	const message = (ts: string, role: string, input: number, output: number) => ({
		type: "message", timestamp: ts,
		message: { role, usage: { input, output, cacheRead: 0, cacheWrite: 0, cost: { total: 0.01 } } },
	});
	const usage = (kind: string, input: number) => ({
		type: "usage", kind, usage: { input, output: 0, cost: { total: 0.01 } },
	});
	const branchA = [
		message("2026-01-01T00:00:00.000Z", "user", 0, 0),
		message("2026-01-01T00:00:10.000Z", "assistant", 100, 20),
		usage("subagent", 10),
	];
	const branchB = [
		message("2026-01-01T01:00:00.000Z", "user", 0, 0),
		message("2026-01-01T01:00:10.000Z", "assistant", 200, 30),
		usage("cache_warm", 3),
	];
	const ctx = (branch: unknown[], cwd: string) => ({
		model: { id: "m", provider: "p", contextWindow: 1000 },
		cwd,
		sessionManager: {
			getBranch: () => branch,
			getSessionName: () => cwd,
			getCwd: () => cwd,
			getHeader: () => null,
		},
	});
	const now = Date.parse("2026-01-01T02:00:00.000Z");
	const a = createSessionInfoCollector();
	const b = createSessionInfoCollector();
	const viewA = a.collect(ctx(branchA, "/a"), "high", "main", now);
	const viewB = b.collect(ctx(branchB, "/b"), "low", "other", now);
	assert.deepEqual(viewA.stats, computeSessionStats(branchA, now));
	assert.deepEqual(viewB.stats, computeSessionStats(branchB, now));
	assert.deepEqual(viewA.usageByKind, collectUsageByKind(branchA));
	assert.deepEqual(viewB.usageByKind, collectUsageByKind(branchB));
	assert.equal(viewA.sessionName, "/a");
	assert.equal(viewB.sessionName, "/b");
	branchA.push(message("2026-01-01T00:00:20.000Z", "assistant", 50, 5));
	assert.deepEqual(a.collect(ctx(branchA, "/a"), "high", "main", now).stats, computeSessionStats(branchA, now));
	assert.deepEqual(b.collect(ctx(branchB, "/b"), "low", "other", now).stats, computeSessionStats(branchB, now));
});

test("pathKey：按平台归一大小写并解析路径，作为去重键",  () => {
	assert.equal(pathKey("/tmp/x/../dir"), "/tmp/dir");
	if (CASE_INSENSITIVE_FS) {
		assert.equal(pathKey("/Tmp/Dir"), pathKey("/tmp/dir"));
	} else {
		assert.notEqual(pathKey("/Tmp/Dir"), pathKey("/tmp/dir"));
	}
});

test("context snapshot：祖先目录的项目 AGENTS.md 归项目级，自定义 agent dir 归用户级", () => {
	const payload = {
		messages: [{
			role: "system",
			content: [
				"<project_context>",
				'<project_instructions path="/repo/AGENTS.md">',
				"ANCESTOR-BODY",
				"</project_instructions>",
				'<project_instructions path="/custom/agent/AGENTS.md">',
				"USER-BODY",
				"</project_instructions>",
				"</project_context>",
			].join("\n"),
		}],
		tools: [],
	};
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = "/custom/agent";
	try {
		const snapshot = parseRequestSnapshot(payload, { api: "openai-completions", cwd: "/repo/sub" });
		const labels = snapshot?.categories.find((category) => category.key === "system")?.items.map((item) => item.label) ?? [];
		assert.ok(labels.includes("项目级 AGENTS.md"), labels.join(","));
		assert.ok(labels.includes("用户级 AGENTS.md"), labels.join(","));
	} finally {
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
	}
});

test("context panel：upstream 单列、剩余按窗口减已用、长名称明细不丢后续列", async () => {
	const { buildContextPanelModel, renderContextPanelLines } = await import(
		"../extensions/ui-style.modules/context-panel-view.ts"
	);
	const { CONTEXT_CATEGORY_COLORS } = await import("../extensions/ui-style.modules/context-contract.ts");
	assert.equal("upstream" in CONTEXT_CATEGORY_COLORS, false, "upstream 不占七类颜色");
	const model = buildContextPanelModel({
		categories: [
			{ key: "tools" as const, label: "工具", chars: 1000, items: [
				{ label: "very-long-tool-name-".repeat(5), chars: 500 },
				{ label: "second-tool", chars: 300 },
				{ label: "third-tool", chars: 200 },
			] },
			{ key: "upstream" as const, label: "上游额外", tokens: 2000, items: [{ label: "服务商/中间层额外输入", tokens: 2000 }] },
		],
		windowTokens: 100_000,
		usedTokens: 5000,
		reserveTokens: 16_000,
		detailNote: "明细",
	});
	assert.equal(model.categories.some((category) => category.key === "upstream"), false);
	assert.equal(model.upstream?.tokens, 2000);
	assert.equal(model.freeTokens, 95_000, "剩余 = 窗口 − 已用，不扣压缩预留");
	const lines = renderContextPanelLines(model, 74, plainTheme);
	for (const line of lines) assert.ok(visibleWidth(line) <= 74, `超宽：${line}`);
	const joined = lines.join("\n");
	assert.match(joined, /very-long-tool-name-/);
	assert.match(joined, /…/);
	assert.match(joined, /≈125/);
	assert.match(joined, /≈75/);
	assert.match(joined, /≈50/);
	assert.equal((joined.match(/≈0\.1%/g) ?? []).length, 3, "三个位置列的大小/百分比都保留");
	assert.match(joined, /上游额外/);
});

test("GitStatusPoller：A→B→A 时旧 A 回调不覆盖新请求",  () => {
	const calls: Array<{ cb: (error: unknown, stdout: string) => void }> = [];
	const updates: unknown[] = [];
	const poller = new GitStatusPoller({
		exec: (_cwd, cb) => { calls.push({ cb }); },
		now: () => 1000,
		onUpdate: (status) => updates.push(status),
	});
	poller.read("/a");
	poller.read("/b");
	poller.read("/a");
	assert.equal(calls.length, 3);
	calls[0]!.cb(null, "## main\n M stale\n");
	assert.deepEqual(updates, [], "旧 A 回调必须丢弃");
	assert.equal(poller.read("/a"), undefined, "新 A 请求仍在飞行中");
	assert.equal(calls.length, 3, "旧回调不能清掉新 pending");
	calls[2]!.cb(null, "## main\n?? fresh\n");
	assert.deepEqual(updates, [{ changed: 1, ahead: 0, behind: 0 }]);
});

test("输入框选区纯函数：跨行切片不带框线与补齐、删除/替换拼接、按键分类与软折行语义", async () => {
	const {
		orderedEditorSelection, sliceLogicalSelection, spliceLogicalSelection, classifyEditorSelectionInput,
	} = await import("../extensions/ui-style.modules/editor.ts");

	const lines = ["alpha beta", "gamma delta", "epsilon zeta"];
	assert.deepEqual(orderedEditorSelection({ line: 2, col: 4 }, { line: 0, col: 2 }), {
		start: { line: 0, col: 2 }, end: { line: 2, col: 4 },
	});
	// 反向拖选（从后往前）与正向得到完全一致的纯文本；不含 │/❯/行尾补齐。
	assert.equal(sliceLogicalSelection(lines, { line: 2, col: 7 }, { line: 0, col: 0 }), "alpha beta\ngamma delta\nepsilon");
	assert.equal(sliceLogicalSelection(lines, { line: 0, col: 1 }, { line: 0, col: 5 }), "lpha");

	// 跨行删除：把首尾逻辑行拼接，光标落在拼接点；未触碰的行保留。
	const del = spliceLogicalSelection(lines, { line: 0, col: 5 }, { line: 2, col: 7 }, "");
	assert.deepEqual(del, { lines: ["alpha zeta"], cursorLine: 0, cursorCol: 5 });
	// 多行文本替换选区：光标落在插入文本末尾。
	const rep = spliceLogicalSelection(["ab", "cd"], { line: 0, col: 1 }, { line: 1, col: 1 }, "X\nY\nZ");
	assert.deepEqual(rep, { lines: ["aX", "Y", "Zd"], cursorLine: 2, cursorCol: 1 });
	// 越界点钳制不抛错。
	assert.doesNotThrow(() => spliceLogicalSelection(["a"], { line: 99, col: 99 }, { line: -5, col: -2 }, ""));

	assert.equal(classifyEditorSelectionInput("\x1b"), "escape");
	assert.equal(classifyEditorSelectionInput("\x7f"), "delete");
	assert.equal(classifyEditorSelectionInput("\x1b[3~"), "delete");
	assert.equal(classifyEditorSelectionInput("\r"), "clear", "Enter 提交应清选区后走原生而非换行");
	assert.equal(classifyEditorSelectionInput("\x1b[A"), "clear");
	assert.equal(classifyEditorSelectionInput("\x03"), "clear");
	assert.equal(classifyEditorSelectionInput("中"), "replace");
	assert.equal(classifyEditorSelectionInput("\x1b[200~pasted\x1b[201~"), "replace");
});

test("文件选择弹窗纯函数：目录优先排序、过滤、路径引号、布局宽度与精确命中测试", async () => {
	const {
		sortDirEntries, filterDirEntries, formatFileInsertText, buildPickerLayout, hitTestPicker,
	} = await import("../extensions/ui-style.modules/file-picker.ts");

	const items = [
		{ name: "z.ts", path: "/w/z.ts", kind: "file" as const },
		{ name: "b-dir", path: "/w/b-dir", kind: "dir" as const },
		{ name: "a-dir", path: "/w/a-dir", kind: "dir" as const },
		{ name: "Alpha.ts", path: "/w/Alpha.ts", kind: "file" as const },
	];
	const sorted = sortDirEntries(items);
	assert.deepEqual(sorted.map((i) => i.name), ["a-dir", "b-dir", "Alpha.ts", "z.ts"]);
	assert.deepEqual(filterDirEntries(sorted, "ALPHA").map((i) => i.name), ["Alpha.ts"]);
	assert.equal(filterDirEntries(sorted, "  ").length, 4);

	assert.equal(formatFileInsertText("/w/src/a.ts", "/w"), "src/a.ts ");
	assert.equal(formatFileInsertText("/w/my file.ts", "/w"), '"my file.ts" ');
	assert.equal(formatFileInsertText("/w/a\"b.ts", "/w"), '"a\\"b.ts" ');

	const border = (t: string) => t;
	for (const width of [20, 34, 60]) {
		const layout = buildPickerLayout({
			width, viewportRows: 5, currentDir: "/work", query: "", items: sorted,
			activeIndex: 0, scrollOffset: 0, busy: false, border,
		});
		assert.equal(layout.lines.length, 11, "总行数 = viewportRows + 6");
		for (const line of layout.lines) assert.equal(visibleWidth(line), width, `每行精确占满宽度 ${width}`);
		// 列表第一行 index 0；按钮行 index 4 + viewportRows。
		assert.deepEqual(hitTestPicker(5, 3, layout.geometry), { kind: "entry", index: 0 });
		assert.deepEqual(hitTestPicker(5, 3 + 5 + 1, layout.geometry), { kind: "button", action: "close" }, "底栏左侧为 关闭(ESC)");
		assert.deepEqual(hitTestPicker(width - 4, 3 + 5 + 1, layout.geometry), { kind: "button", action: "insert" }, "底栏右端为 插入所选(ENTER)");
		assert.ok(layout.lines[3 + 5]!.replace(/\x1b\[[0-9;]*m/g, "").includes("共 "), "状态行保留计数且无旧提示");
		assert.ok(!layout.lines[3 + 5]!.includes("单击选中"), "默认操作说明提示已删除");
		assert.ok(!layout.geometry.buttonRanges.some((b) => b.action === "up" || b.action === "drives"), "底栏已移除 [上一级] 与 [盘符] 按钮");
		assert.ok(layout.lines[1]!.replace(/\x1b\[[0-9;]*m/g, "").includes("当前[位置]："), "路径行显示 当前[位置]：路径");
		assert.deepEqual(hitTestPicker(layout.geometry.positionRange.start + 1, 1, layout.geometry), { kind: "button", action: "drives" }, "点击行内 [位置] 触发盘符视图");
		assert.deepEqual(hitTestPicker(1, 1, layout.geometry), { kind: "none" }, "点击「当前」普通字不触发");
		const insertBtn = layout.geometry.buttonRanges.find((b) => b.action === "insert")!;
		assert.deepEqual(hitTestPicker(insertBtn.start, 3 + 5 + 1, layout.geometry), { kind: "button", action: "insert" });
		assert.deepEqual(hitTestPicker(0, 0, layout.geometry), { kind: "none" });
	}
});

test("editorLayoutMetrics 与折行长文本选区坐标：layoutWidth 扣 padding，折行后不偏列", () => {
	// 纯几何校验（与 pi Editor.render 公式一致：58 内宽 - 2*2 padding = 54 折行宽）。
	return import("../extensions/ui-style.modules/editor.ts").then(({ editorLayoutMetrics, sliceLogicalSelection }) => {
		const m = editorLayoutMetrics(60);
		assert.deepEqual(m, { innerWidth: 58, paddingX: 2, layoutWidth: 54, textStartOuter: 3 });
		// 模拟 3 个视觉行（54/54/余数）的逻辑区间与选区拼接，首行选区终点与末行起点独立计算不错位。
		const text = "sadfasd" + "f".repeat(120) + "ggg";
		const lines = [text];
		const slice = sliceLogicalSelection(lines, { line: 0, col: 6 }, { line: 0, col: 54 + 20 });
		assert.equal(slice, text.slice(6, 74));
		assert.equal(slice.length, 68);
	});
});

test("模型弹窗纯函数：动态布局上弹紧贴状态栏上一行、列对齐与屏幕夹限、合并去重与命中", async () => {
	const { buildModelPickerLayout, hitTestModelPicker } = await import("../extensions/ui-style.modules/model-picker.ts");
	const { mergePickerModels } = await import("../extensions/ui-style.modules/model-selection.ts");
	const { createPickerLayout } = await import("../extensions/ui-style.modules/picker-layout.ts");

	const size = { cols: 100, rows: 40 };
	const anchor = { row: 30, col: 4 };
	const p1 = createPickerLayout({
		kind: "model",
		size: () => size,
		anchor,
		itemCount: 30,
		preferredWidth: 40,
	});
	assert.equal(p1.layout.row, "100%");
	assert.equal(size.rows - p1.layout.margin.bottom, anchor.row, "弹窗下边框紧贴状态栏第 1 行（row=30）的上一行 29");
	assert.equal(p1.layout.col, 4, "列与模型名左边缘对齐");
	assert.equal(p1.availableHeight(), p1.viewportRows() + 4);

	const pSmall = createPickerLayout({
		kind: "model",
		size: () => size,
		anchor: { row: 30, col: 95 },
		itemCount: 3,
		preferredWidth: 40,
	});
	assert.equal(pSmall.viewportRows(), 3);
	assert.equal(pSmall.availableHeight(), 7);
	assert.ok(pSmall.layout.col + pSmall.layout.width <= 100, "靠右模型名弹出时也不超出终端右边缘");

	const merged = mergePickerModels(
		[{ model: { id: "a", provider: "p1" } }, { model: { id: "b", provider: "p2" } }],
		[{ id: "a", provider: "p1" }, { id: "c", provider: "p3" }, { bad: true }],
	);
	assert.deepEqual(merged.map((m) => `${m.provider}/${m.id}`), ["p1/a", "p2/b", "p3/c"], "scoped 在前并按 provider/id 去重");

	const models = ["m0", "m1", "m2", "m3"].map((id) => ({ id, provider: "prov" }));
	const layout = buildModelPickerLayout({
		width: 36, viewportRows: 3, query: "", models, currentKey: "prov/m1",
		activeIndex: 1, scrollOffset: 0, busy: false, border: (t) => t,
	});
	assert.equal(layout.lines.length, 7);
	for (const line of layout.lines) assert.equal(visibleWidth(line), 36);
	assert.deepEqual(hitTestModelPicker(5, 1, layout.geometry), { kind: "none" }, "顶部搜索行不当模型项");
	assert.deepEqual(hitTestModelPicker(5, 2, layout.geometry), { kind: "model", index: 0 });
	assert.deepEqual(hitTestModelPicker(5, 4, layout.geometry), { kind: "model", index: 2 });
	assert.deepEqual(hitTestModelPicker(5, 5, layout.geometry), { kind: "none" }, "底部状态行左侧不当作模型项或关闭按钮");
});

test("会话名原地编辑纯函数：过滤控制字符与 ANSI、码点安全光标与插删、提交/取消、光标窗口", async () => {
	const { windowSessionDraft } = await import("../extensions/ui-style.modules/statusline.ts");
	const { filterSessionNameInput, stepSessionDraft } = await import("../extensions/ui-style.modules/session-name.ts");

	assert.equal(filterSessionNameInput("a\x1b[31m红\x1b[0m\nb\tc\r"), "a红 b c ");
	for (const [data, expected] of [["\r", "commit"], ["\x1b", "cancel"], ["\x03", "cancel"]] as const) {
		const r = stepSessionDraft("abc", 3, data);
		assert.equal(r.draft, "abc");
		assert.equal(r.cursor, 3);
		assert.equal(r.action, expected);
	}
	// emoji 代理对不被退格拆半（👋 为 2 个码元）：删掉 👋 后剩 "a"，光标在末尾。
	const emoji = stepSessionDraft("a👋", 3, "\x7f");
	assert.equal(emoji.draft, "a");
	assert.equal(emoji.cursor, 1);
	// 插入中文 + 左移 + 中间插入。
	const ins = stepSessionDraft("ab", 2, "新");
	const mid = stepSessionDraft(ins.draft, ins.cursor, "\x1b[D");
	assert.equal(mid.draft, "ab新");
	const inserted = stepSessionDraft(mid.draft, mid.cursor, "X");
	assert.equal(inserted.draft, "abX新");
	// 粘贴多行文本压成单行并剥色。
	const pasted = stepSessionDraft("", 0, "\x1b[200~第一行\n第二\x1b[31m行\x1b[0m\x1b[201~");
	assert.equal(pasted.draft, "第一行 第二行");
	// Home / End 移动。
	assert.equal(stepSessionDraft("abcd", 2, "\x01").cursor, 0);
	assert.equal(stepSessionDraft("abcd", 2, "\x05").cursor, 4);

	// 超长草稿的光标窗口：起点 + 片段长度精确覆盖原位置。
	const long = "abcdefgh".repeat(20);
	const win = windowSessionDraft(long, 80, 20);
	const beforeLen = win.before.length;
	assert.ok(win.startU16 >= 0 && win.startU16 + beforeLen === 80, "before 末尾恰为光标位置");
	assert.ok(win.startU16 > 0, "长草稿光标处窗口左端前移");
});

test("formatFileInsertText：目录路径末尾补斜杠并正确加引号", async () => {
	const { formatFileInsertText } = await import("../extensions/ui-style.modules/file-picker.ts");
	assert.equal(formatFileInsertText("/w/src", "/w", true), "src/ ");
	assert.equal(formatFileInsertText("/w/src/", "/w", true), "src/ ");
	assert.equal(formatFileInsertText("/w/my dir", "/w", true), '"my dir/" ');
	assert.equal(formatFileInsertText("/w/a.ts", "/w", false), "a.ts ");
});

test("driveRootCandidates：Windows 生成 A:\\ 到 Z:\\ 共 26 个盘根，非 Windows 兜底为 /", async () => {
	const { driveRootCandidates } = await import("../extensions/ui-style.modules/file-picker.ts");
	const win = driveRootCandidates("win32");
	assert.equal(win.length, 26);
	assert.equal(win[0], "A:\\");
	assert.equal(win[2], "C:\\");
	assert.equal(win[25], "Z:\\");
	assert.deepEqual([...driveRootCandidates("linux")], ["/"]);
	assert.deepEqual([...driveRootCandidates("darwin")], ["/"]);
});

test("文件选择：Windows 盘根与跨 UNC 共享、POSIX 反斜杠及 macOS 分解形式", async () => {
	const { posix, win32 } = await import("node:path");
	const { formatFileInsertText, filterDirEntries, buildPickerLayout } = await import("../extensions/ui-style.modules/file-picker.ts");
	assert.equal(formatFileInsertText("C:\\", "C:\\", true, win32), "./ ");
	assert.equal(formatFileInsertText("C:\\Work\\文 档", "c:\\work", true, win32), '"文 档/" ');
	assert.equal(formatFileInsertText("D:\\", "C:\\work", true, win32), "D:/ ");
	assert.equal(formatFileInsertText("\\\\host\\share2\\a", "\\\\host\\share1\\b", false, win32), "//host/share2/a ");
	assert.equal(formatFileInsertText("/w/test\\a", "/w", false, posix), "test\\a ");
	const name = "Re\u0301sume\u0301.txt";
	const items = [{ name, path: "/w/" + name, kind: "file" as const }];
	assert.equal(filterDirEntries(items, "RÉSUMÉ")[0]?.name, name);
	assert.equal(formatFileInsertText(items[0]!.path, "/w", false, posix), name + " ");
	const dirty = "a\n\x1b[31m";
	const { lines } = buildPickerLayout({width: 50, viewportRows: 2, currentDir: dirty, query: "", activeIndex: 0, scrollOffset: 0, busy: false,
		items: [{kind: "dir", name: "C:\\", path: "C:\\"}, {kind: "file", name: dirty, path: dirty}], selectedName: dirty, border: s => s });
	assert.ok(!lines.some(line => line.includes("\n") || line.includes("\x1b[31m") || line.includes("C:\\/")));
	assert.ok(lines[4]!.includes("\\x0a\\x1b"));
});

test("终端键盘协议：CSI-u / modifyOtherKeys 输入和快捷键按 Pi 原生口径处理", async () => {
	const { classifyEditorSelectionInput } = await import("../extensions/ui-style.modules/editor.ts");
	const { stepSessionDraft } = await import("../extensions/ui-style.modules/session-name.ts");
	for (const key of ["\x1b[65u", "\x1b[27;2;65~"]) {
		assert.equal(classifyEditorSelectionInput(key), "replace");
		assert.equal(stepSessionDraft("", 0, key).draft, "A");
	}
	assert.equal(stepSessionDraft("draft", 5, "\x1b[99;5u").action, "cancel");
	assert.equal(stepSessionDraft("draft", 5, "\x1b[97;5u").cursor, 0);
	assert.equal(stepSessionDraft("draft", 0, "\x1b[101;5u").cursor, 5);
});

test("模型搜索过滤：多关键词与空格分词命中 id/provider；思考弹窗无搜索头开销为 3", async () => {
	const { filterPickerModels } = await import("../extensions/ui-style.modules/model-picker.ts");
	const { createPickerLayout } = await import("../extensions/ui-style.modules/picker-layout.ts");
	const ms = [
		{ id: "claude-opus-5", provider: "anthropic" },
		{ id: "gpt-5.2", provider: "openai" },
		{ id: "kimi-3", provider: "magpie" },
	] as never[];
	assert.equal(filterPickerModels(ms, "  ").length, 3);
	assert.equal(filterPickerModels(ms, "OPUS anthropic").length, 1);
	assert.equal(filterPickerModels(ms, "anthropic gpt").length, 0, "多关键词需同时满足");
	assert.deepEqual(filterPickerModels(ms, "magpie").map((m: { id: string }) => m.id), ["kimi-3"]);
	const size = { cols: 100, rows: 40 };
	const anchor = { row: 30, col: 4 };
	const p = createPickerLayout({
		kind: "thinking",
		size: () => size,
		anchor,
		itemCount: 4,
		preferredWidth: 30,
	});
	assert.equal(p.viewportRows(), 4);
	assert.equal(p.availableHeight(), 7, "无搜索框时总高 = 4 + 3 开销");
	assert.equal(size.rows - p.layout.margin.bottom, anchor.row);
});
