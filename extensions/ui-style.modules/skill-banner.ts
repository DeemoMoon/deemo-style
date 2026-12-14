/**
 * 六、技能调用横幅（原型补丁：无背景 + 共享块标题 + 技能描述预览）
 *
 * 形状与其它块一致——「块标题 + 正文」，折叠与展开共用同一个标题：
 *
 *   \uE947 demo · 1.2k tok
 *     ⎿  把界面写整齐（frontmatter 的 description，统一内容窗口）
 *
 * 折叠正文优先显示技能 description：从 `skillBlock.location` 指向的 SKILL.md
 * **frontmatter** 里读（单行与 `|` / `>` 块标量都支持）；读不到或为空时回退到
 * 技能正文前 3 行。描述按 location 缓存，渲染帧里不读文件；折叠窗口复用共享 visual-row 口径。
 *
 * 展开正文用自有 Markdown 渲染技能全文：不再出现 pi 的 `[skill]` 标签与重复的
 * `**名称**` 头（那两样是 pi 为了“看得出是什么”加的，标题已经说清楚了）。
 */

import { readFileSync } from "node:fs";
import {
	Markdown,
	MouseRegion,
	truncateToWidth,
	wrapTextWithAnsi,
	type Component,
	type MarkdownTheme,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
// 消息块（原型补丁）没有 ToolRenderContext 的 keyHint：提示句式走 pi-shapes 的
// hiddenLinesHint（内部退回包里的实现，vendored 部署下与 pi 同实例）。
import { estimateTokens, SkillInvocationMessageComponent } from "@earendil-works/pi-coding-agent";
import {
	ICON_SKILL,
	PALETTE_MUTED,
	PALETTE_SUMMARY,
	RESET_FG,
	SKILL_PREVIEW_LINES,
	UI_INDENT,
	UI_INDENT_WIDTH,
	contentWidthOf,
	sgr,
} from "./theme.ts";
import { BlockHeaderView } from "./block-header.ts";
import { connectorLines } from "./connector-text.ts";
import { contentWindowRows } from "./content-window.ts";
import { hiddenLinesHint } from "./pi-shapes.ts";
import { textVersion } from "./content-version.ts";
import {
	normalizeNewlines,
} from "./text-preview.ts";
import { formatTokens, lruGet, lruSet } from "./text.ts";
import {
	patchPrototypeSlots,
	prototypeOriginal,
	unpatchPrototypeSlots,
} from "./prototype-patch.ts";

/** 技能横幅折叠正文里描述的折行上限（超出在末行加 `…`）。 */
export const SKILL_DESCRIPTION_LINES = 3;

/** 标题标签：`技能名 · N tok`（折叠与展开共用同一份）。 */
export function skillTitleLabel(name: string, tokens?: number): string {
	const trimmed = name.trim();
	const label = trimmed === "" ? "技能" : trimmed;
	return tokens === undefined ? label : `${label} · ${formatTokens(tokens)} tok`;
}

interface SkillBlockLike {
	name?: string;
	location?: string;
	content?: string;
}

/** frontmatter 块（`---` 之间的那段）；没有就返回 undefined。 */
const FRONTMATTER_RE = /^\s*---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const DESCRIPTION_KEY_RE = /^description\s*:/i;

/** 去掉一层引号（YAML 的单/双引号）。 */
function unquote(value: string): string {
	if (
		(value.startsWith('"') && value.endsWith('"')) ||
		(value.startsWith("'") && value.endsWith("'"))
	) {
		return value.slice(1, -1);
	}
	return value;
}

/** 把任意空白（含块标量里的换行）压成单空格：描述一律单行显示。 */
function collapseSpaces(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/**
 * 读 SKILL.md frontmatter 里的 `description`（纯函数）。
 *
 * 两种写法都支持：单行 `description: 一句话`，块标量 `description: |` / `>`
 * （后续缩进行并入描述）。没有 frontmatter、没有 description、值为空都返回 ""。
 */
export function parseSkillDescription(markdown: string): string {
	const block = FRONTMATTER_RE.exec(normalizeNewlines(markdown))?.[1];
	if (block === undefined) return "";

	const lines = block.split("\n");
	const start = lines.findIndex((line) => DESCRIPTION_KEY_RE.test(line));
	if (start === -1) return "";

	const inline = unquote((lines[start] ?? "").replace(DESCRIPTION_KEY_RE, "").trim());
	// 不是块标量（`|` / `>`，可带 `-` / `+` 收尾修饰）就是单行值。
	if (!/^[|>][+-]?$/.test(inline)) return collapseSpaces(inline);

	const collected: string[] = [];
	for (let i = start + 1; i < lines.length; i += 1) {
		const line = lines[i] ?? "";
		if (line.trim() === "") {
			collected.push("");
			continue;
		}
		// 缩进结束 = 块标量结束（下一行是下一个键）。
		if (!/^\s/.test(line)) break;
		collected.push(line.trim());
	}
	return collapseSpaces(collected.join("\n"));
}

/** 描述缓存（按 location；最多 128 条，LRU 淘汰）。 */
const DESCRIPTION_CACHE = new Map<string, string>();
const DESCRIPTION_CACHE_MAX = 128;

/**
 * 读技能 location 文件里的描述（按 location 缓存）。
 *
 * 读失败（默认读文件或调用方注入的 `read`）统一由这里的 try/catch 处理：读不到
 * 或没有描述都缓存空串，否则每帧重试 fs 就是长会话里的白跑。
 * `read` 参数只是为了能测“只读一次”（默认读文件）。
 */
export function readSkillDescription(
	location: string,
	read: (file: string) => string | undefined = (file) => readFileSync(file, "utf8"),
): string {
	if (location === "") return "";
	const cached = lruGet(DESCRIPTION_CACHE, location);
	if (cached !== undefined) return cached;

	let description = "";
	try {
		const content = read(location);
		description = content === undefined ? "" : parseSkillDescription(content);
	} catch {
		description = "";
	}
	lruSet(DESCRIPTION_CACHE, location, description, DESCRIPTION_CACHE_MAX);
	return description;
}

/** 清空描述缓存（会话结束 / 重扫技能时用）。 */
export function resetSkillDescriptionCache(): void {
	DESCRIPTION_CACHE.clear();
}

/**
 * 描述折行：最多 `maxLines` 行，超出时**末行加 `…`**（不是静默截断）。
 *
 * 宽度进来的是正文可用宽度（已扣掉缩进与连接符），这里不再自己算。
 */
export function wrapSkillDescription(
	text: string,
	width: number,
	maxLines: number = SKILL_DESCRIPTION_LINES,
): string[] {
	const plain = collapseSpaces(text);
	if (plain === "" || maxLines <= 0) return [];

	const limit = Math.max(1, width);
	const segments = wrapTextWithAnsi(plain, limit);
	if (segments.length <= maxLines) return segments;

	const kept = segments.slice(0, maxLines);
	const lastIndex = kept.length - 1;
	const last = kept[lastIndex] ?? "";
	// 末行先收进 1 列给省略号，再补 `…`：来源行可能正好占满整个宽度。
	const budget = Math.max(0, limit - 1);
	kept[lastIndex] = `${budget === 0 ? "" : truncateToWidth(last, budget, "")}…`;
	return kept;
}

/** 去掉 pi 固定加在技能内容开头的样板话，避免预览里 2 行是废话。 */
function stripSkillBoilerplate(body: string): string {
	const lines = body.split("\n");
	if (lines[0]?.startsWith("References are relative to ") && (lines[1] ?? "").trim() === "") {
		return lines.slice(2).join("\n");
	}
	return body;
}

/** 展开态没有 Markdown 主题时的兜底：按宽度折行的纯文本。 */
function plainLines(text: string, width: number): string[] {
	const limit = Math.max(1, width);
	return normalizeNewlines(text)
		.split("\n")
		.flatMap((line) => wrapTextWithAnsi(line, limit));
}

interface SkillBannerViewOptions {
	name: string;
	/** 已去掉 pi 样板话的技能正文。 */
	body: string;
	/** frontmatter 里读到的描述；"" 表示没有（回退正文预览）。 */
	description: string;
	expanded: boolean;
	/** pi 的实例自带一份 MarkdownTheme（拿不到时退回纯文本）。 */
	markdownTheme?: MarkdownTheme;
}

/**
 * 技能横幅视图：块标题（`图标 技能名 · N tok`，摘要色）+ 正文。
 *
 * 折叠正文 = 描述优先，统一窗口最多 3 个正文 visual rows；没有描述时 = 正文前 3 行；
 * 展开正文 = 技能全文（Markdown）。标题在两种状态下是同一个（走 `BlockHeaderView`）。
 */
export class SkillBannerView extends BlockHeaderView {
	private readonly body: string;
	private readonly description: string;
	private readonly expanded: boolean;
	private readonly markdownTheme: MarkdownTheme | undefined;
	/** 内容版本号：构造时算一次（缓存的 cacheKey 每帧都会被调用）。 */
	private readonly version: number;

	constructor(options: SkillBannerViewOptions) {
		const tokens = estimateTokens({
			role: "assistant",
			content: [{ type: "text", text: options.body }],
		} as never);
		super(
			{ icon: ICON_SKILL, label: skillTitleLabel(options.name, tokens), accent: PALETTE_SUMMARY },
			() => ({}),
			{ running: false },
		);
		this.body = options.body;
		this.description = options.description;
		this.expanded = options.expanded;
		this.markdownTheme = options.markdownTheme;
		this.version = textVersion(options.body);
	}

	protected override extraCacheKey(): string {
		return [this.expanded ? "1" : "0", this.description, String(this.version)].join("\u0000");
	}

	protected override extraLines(width: number): string[] {
		return this.expanded ? this.expandedBody(width) : this.collapsedBody(width);
	}

	/** 折叠正文：优先描述；没有描述时取技能正文前 3 行。提示固定在顶部。 */
	private collapsedBody(width: number): string[] {
		const previewText = this.description !== "" ? this.description : this.body;
		const contentWidth = contentWidthOf(width);
		const window = contentWindowRows(previewText, contentWidth, {
			running: false,
			maxRows: SKILL_PREVIEW_LINES + 1,
			previewRows: SKILL_PREVIEW_LINES,
			direction: "head",
			hint: (hidden) => hiddenLinesHint(hidden),
		});
		const style = (line: string) => `${sgr(PALETTE_MUTED)}${line}${RESET_FG}`;
		const lines: string[] = [];
		if (window.hint !== undefined) {
			lines.push(...connectorLines(style(window.hint), {
				width,
				wrap: false,
				style: (line) => line,
			}));
			lines.push(...connectorLines(window.rows.map(style), {
				width,
				wrap: false,
				useFirst: false,
				style: (line) => line,
			}));
		} else {
			lines.push(...connectorLines(window.rows.map(style), {
				width,
				wrap: false,
				style: (line) => line,
			}));
		}
		return lines;
	}

	/** 展开正文：自有 Markdown 渲染技能全文（不再叠 pi 的 `[skill]` / `**名称**`）。 */
	private expandedBody(width: number): string[] {
		if (this.body.trim() === "") return [];
		// 先扣掉块缩进再渲染：Markdown 拿到的是正文的**真实**可用宽度。
		const inner = Math.max(1, width - UI_INDENT_WIDTH);
		const rendered = this.markdownTheme
			? new Markdown(this.body, 0, 0, this.markdownTheme).render(inner)
			: plainLines(this.body, inner);
		return rendered.map((line) => `${UI_INDENT}${line}`);
	}
}

interface SkillBannerPrototype {
	expanded: boolean;
	skillBlock: SkillBlockLike;
	markdownTheme?: MarkdownTheme;
	clear(): void;
	addChild(component: Component): void;
	setBgFn(bgFn?: (text: string) => string): void;
	setPaddingX(padding: number): void;
	setExpanded(expanded: boolean): void;
	updateDisplay(): void;
	[key: `ui-style:${string}`]: unknown;
}

export function patchSkillBanner(): void {
	const proto = SkillInvocationMessageComponent.prototype as unknown as SkillBannerPrototype;
	// 从 original 槽位取 pi 的实现（避免 /reload 时把旧补丁当成 original）。
	const originalUpdateDisplay = prototypeOriginal(proto, "ui-style:skill", "updateDisplay");
	const originalSetPaddingX = prototypeOriginal(proto, "ui-style:skill", "setPaddingX");

	// 缩进由视图统一给（块族 UI_INDENT，与摘要块同口径）：内边距恒为 0，
	// 否则标题会缩进两次；pi 创建组件后不一定调用 setPaddingX，所以补丁里也要压。
	const patchedSetPaddingX = function (this: SkillBannerPrototype, _padding: number): void {
		originalSetPaddingX.call(this, 0);
	};

	const patchedUpdateDisplay = function (this: SkillBannerPrototype): void {
		try {
			this.setPaddingX(0);
			// 去掉整条背景（折叠/展开都一样）。
			this.setBgFn(undefined);

			const block = this.skillBlock ?? {};
			const name = typeof block.name === "string" ? block.name : "";
			const location = typeof block.location === "string" ? block.location : "";
			const body = stripSkillBoilerplate(
				typeof block.content === "string" ? block.content : "",
			);
			const expanded = this.expanded === true;
			// 描述只在折叠态用；按 location 缓存，渲染帧里不读文件。
			const description = expanded ? "" : readSkillDescription(location);

			this.clear();
			this.addChild(
				new MouseRegion(
					new SkillBannerView({
						name,
						body,
						description,
						expanded,
						markdownTheme: this.markdownTheme,
					}) as unknown as Component,
					(event: TuiMouseEvent): TuiMouseEventResult | undefined => {
						if (event.type !== "click" || event.button !== "left") return undefined;
						try {
							this.setExpanded(!this.expanded);
						} catch {
							// pi 改内部结构时不要让鼠标回调打断输入循环
						}
						return { handled: true };
					},
				),
			);
		} catch {
			// 自建视图失败：退回 pi 自己的渲染，至少不会空白。
			try {
				originalUpdateDisplay.call(this);
			} catch {
				// 原生渲染也失败：保持空块，不把异常抛给渲染循环。
			}
		}
	};
	patchPrototypeSlots(proto, "ui-style:skill", {
		updateDisplay: patchedUpdateDisplay,
		setPaddingX: patchedSetPaddingX,
	});
}

/** 恢复 pi 原来的渲染方法；删除扩展或重启时使用。 */
export function unpatchSkillBanner(): void {
	const proto = SkillInvocationMessageComponent.prototype as unknown as SkillBannerPrototype;
	unpatchPrototypeSlots(proto, "ui-style:skill", ["updateDisplay", "setPaddingX"]);
}
