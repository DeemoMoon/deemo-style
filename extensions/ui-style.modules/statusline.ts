/**
 * 十一、输入框下方状态栏（模型(供应商) / 思考强度 / 缓存命中率 + ▣❑ 上下文色条）
 *
 * 统计口径 = 当前分支（getBranch）；每帧渲染只读缓存，重算只发生在
 * message_end / turn_end / session_* 等事件上。
 */

import {
	truncateToWidth,
	visibleWidth,
	type Component,
	type TUI,
} from "@earendil-works/pi-tui";
import type {
	ExtensionAPI,
	ExtensionContext,
	ReadonlyFooterDataProvider,
	Theme,
} from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import {
	CHROME_LEFT_PAD,
	chromeLine,
	FEATURES,
	fg24,
} from "./theme.ts";
import {
	contextUsageCached,
	fitToWidth,
	truncateBold,
	formatTokens,
	ExtensionStatusText,
} from "./text.ts";
import type {
	ContextUsageLike,
} from "./pi-shapes.ts";
import { WidthKeyCache } from "./tail.ts";
import {
	formatCwd,
	shortenPathLine,
} from "./path-text.ts";
import {
	createSessionStatsComputer,
	emptyStats,
	sessionCreatedAt,
	type SessionStats,
	type StatEntryLike,
} from "./session-stats.ts";
import { collectSkillEntries } from "./resource-cache.ts";
import {
	buildSkillStatuses,
	countSkillStates,
	extractLoadedSkillNames,
	formatSkillCounts,
	type SkillCounts,
} from "./skill-status.ts";
// 注意：缓存命中率是"越高越好"，用 hitRateText（levelOf 是"越高越糟"，别混）
import { contextPercentRgb, hitRateText, renderContextBar } from "./context-bar.ts";

/** 色条最少显示 25 格；极窄终端仍允许按现有文案降级。 */
const MIN_BAR_CELLS = 25;

/**
 * 状态栏右侧留白：内容整体再向右缩进一列，让右边缘落在输入框右边框内侧（
 * 左有 CHROME_LEFT_PAD=1、右有这 1 列，两边各留一列）；最后一列空白由终端 2K 清掉。
 */
const STATUS_RIGHT_PAD = 1;

/**
 * git 状态的缓存时长：避免每帧都 fork 一个 git 进程。
 * 状态栏的渲染节拍来自统一 tick / spinner（80~100ms），4s 意味着任务期间
 * 每 4 秒 fork 一个 git；分支/改动本来就是给人看的低频信息，4s 足够实时。
 */
const GIT_STATUS_TTL_MS = 4000;
/** git status 失败/超时后的重试间隔（避免大仓库持续 fork+kill 循环）。 */
const GIT_STATUS_ERROR_TTL_MS = 15_000;

interface GitStatus {
	changed: number;
	ahead: number;
	behind: number;
}

function parseGitStatus(output: string): GitStatus {
	const lines = output.split(/\r?\n/);
	const header = lines[0]?.startsWith("## ") ? lines[0].slice(3) : "";
	const changed = lines.slice(1).filter((line) => line.trim() !== "").length;
	const ahead = Number(/ahead (\d+)/.exec(header)?.[1] ?? 0);
	const behind = Number(/behind (\d+)/.exec(header)?.[1] ?? 0);
	return { changed, ahead, behind };
}

/**
 * 组装 “Ctx 文案 + ▣▣❑❑ 连排色条”，宽度恰好填满 zone 列（右边缘严格对齐）。
 * 百分比数字按占用档位着色（与 Cache 一致）。文案放不下逐级丢信息，
 * 色条格子数按剩余宽度动态算（至少 MIN_BAR_CELLS 格），零头并进间隙。
 */
function ctxSegment(
	theme: Theme,
	percent: number | null | undefined,
	percentText: string,
	usedText: string,
	windowText: string,
	zone: number,
): string | undefined {
	// ▣ / ❑ 都是单列宽（当前字体实测；换字体时留意歧义宽度/墨迹大小）。
	// 百分比已知时按档位上色（降饱和柔色）；未知（"?"）保持普通文字色。
	const known = typeof percent === "number" && Number.isFinite(percent);
	// 百分比文字的颜色：按占用档位取统一色板（成功绿/警告橙/错误红，见 contextPercentRgb）
	const pctText = known
		? fg24(contextPercentRgb(Math.max(0, Math.min(100, percent))), percentText)
		: percentText;
	const candidates = [
		`Ctx ${usedText}/${windowText} (${pctText})`,
		`${usedText}/${windowText} (${pctText})`,
		pctText,
	];

	for (const label of candidates) {
		// 色条右边缘与第一行严格对齐（未占用格子用默认前景色，不需要再留空白）。
		const cells = zone - visibleWidth(label) - 1;
		if (cells < MIN_BAR_CELLS) continue;
		// 单列宽时右边缘对齐靠 zone 预算本身，gap 恒为 1。
		const gap = 1;
		return `${label}${" ".repeat(gap)}${renderContextBar(percent, cells, "box")}`;
	}

	// 连“最短文案 + 最少格子”都放不下：从短到长挑一个能放下的文案。
	for (const label of [...candidates].reverse()) {
		if (zone >= visibleWidth(label)) return label;
	}
	if (zone <= 0) return undefined;
	return truncateToWidth(pctText, zone, "...");
}


class StatusLineFooter implements Component {
	private stats: SessionStats = emptyStats();
	/** 统计到的分支锚点（leaf id）：变了才重算，见 refresh()。 */
	private statsLeafId = "";
	/**
	 * 增量统计器：分支 append-only，所以只累加新增条目（Date.parse 也按对象缓存）。
	 * 一个 turn 内 leaf 会变好几次，全量扫整条分支在长会话下很贵。
	 */
	private readonly computeStats = createSessionStatsComputer();

	/**
	 * 每帧都要用的两个 O(会话规模) 查询。pi 的 getContextUsage() 每次都会重建
	 * 整个会话投影，getSessionName() 会反向遍历所有条目，因此只在 refresh()
	 * 里取，render() 只读缓存。
	 */
	private contextUsage: ContextUsageLike = undefined;
	private sessionName = "";

	/**
	 * cwd 的显示文本缓存（`formatCwd`）。
	 *
	 * `formatCwd` 每帧都要用，但 cwd 在一次会话里基本不变（`/cd` 才会变），
	 * 所以在 refresh() 里算一次，render 只读缓存。
	 */
	private cwdText: { raw: string; short: string } = { raw: "", short: "" };

	/**
	 * 技能清单（异步从 resource-cache.ts 的按 cwd 扫描缓存取；undefined = 还没拿到）。
	 * 是否「完全加载」是会话级信息，另由 `loadedSkills` 维护。
	 */
	private skillEntries: ReadonlyArray<{ name: string; enabled: boolean }> | undefined;
	/** 技能清单对应的 cwd（`/cd` 后要重取）。 */
	private skillsCwd: string | undefined;
	/** 飞行中的技能清单请求（避免重复发起）。 */
	private skillsPending = false;
	/** 上一次扫描失败了（避免每个事件都重扫；换 cwd 或功能重开时复位）。 */
	private skillsFailed = false;
	/** 当前分支里已「完全加载」的技能名（从 `<skill>` 块解析）。 */
	private readonly loadedSkills = new Set<string>();
	/** 第二行 `Skill(已载/启用/总)` 的三个数；undefined = 功能关闭/未算。 */
	private skillCounts: SkillCounts | undefined;

	/** git 状态缓存（undefined = 还没拿到）。 */
	private gitStatusValue: GitStatus | null | undefined;
	private gitStatusCwd: string | undefined;
	private gitStatusAt = 0;
	private gitStatusPending = false;
	/** 飞行中 git 请求的序号：只有"当前这位"回来才允许复位 pending。 */
	private gitStatusPendingId = 0;
	/** 请求序号自增源。 */
	private gitStatusSeq = 0;
	/** 上一次 git status 是否失败/超时：失败后用更长的重试间隔。 */
	private gitStatusFailed = false;
	/** footer 被 pi 移除后，异步 git 回调不能再写缓存或请求重绘。 */
	private disposed = false;

	// 显式字段：不用 TS“参数属性”写法（不可擦除语法，node 的 strip-only / tsc `--erasableSyntaxOnly` 都会报错）。
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly footerData: ReadonlyFooterDataProvider;
	private readonly ctx: ExtensionContext;
	private readonly getThinkingLevel: () => string;
	private readonly unsubscribeBranch: () => void;

	constructor(
		tui: TUI,
		theme: Theme,
		footerData: ReadonlyFooterDataProvider,
		ctx: ExtensionContext,
		getThinkingLevel: () => string,
		unsubscribeBranch: () => void,
	) {
		this.tui = tui;
		this.theme = theme;
		this.footerData = footerData;
		this.ctx = ctx;
		this.getThinkingLevel = getThinkingLevel;
		this.unsubscribeBranch = unsubscribeBranch;
		this.refresh(false);
	}

	/** 重新统计会话的费用、token、缓存命中率，并刷新上下文占用与会话名。 */
	refresh(render = true): void {
		const manager = this.ctx.sessionManager;
		const leafId = manager.getLeafId() ?? "";

		// 统计口径 = 当前分支（getBranch）。getEntries() 是整份会话文件（append-only），
		// 会把被 /tree 切走的分支的计费也算进来。分支锚点变了（新条目 / 切分支 /
		// compaction）才重算；否则连整表浅拷贝都省掉。
		if (leafId !== this.statsLeafId) {
			this.statsLeafId = leafId;
			const branch = manager.getBranch() as unknown as StatEntryLike[];
			this.stats = this.computeStats(
				branch,
				Date.now(),
				sessionCreatedAt(manager),
			);
			// 分支变了才可能新增 `<skill>` 块：顺带重算「完全加载」集合。
			this.recomputeLoadedSkills(branch);
		}

		this.contextUsage = contextUsageCached(this.ctx);
		this.sessionName = manager.getSessionName() ?? "";
		const cwd = manager.getCwd();
		if (cwd !== this.cwdText.raw) {
			this.cwdText = { raw: cwd, short: formatCwd(cwd) };
		}
		// 技能清单异步加载（与启动页共享扫描缓存），拿到后 revision++ 触发重绘。
		this.ensureSkills(cwd);
		this.recomputeSkillCounts();

		if (render) this.tui.requestRender();
		this.revision += 1;
	}

	dispose(): void {
		this.disposed = true;
		this.gitStatusPending = false;
		this.unsubscribeBranch();
	}

	/**
	 * 异步取一次技能清单（与启动页/信息面板共享 resource-cache.ts 的按 cwd 扫描缓存）。
	 * 命中缓存时几乎立即 resolve；拿不到就当作空清单，不影响其他行。
	 */
	private ensureSkills(cwd: string): void {
		if (!FEATURES.statuslineSkills || this.disposed) return;
		if (this.skillsCwd === cwd && (this.skillEntries !== undefined || this.skillsPending || this.skillsFailed)) {
			return;
		}
		this.skillsCwd = cwd;
		this.skillEntries = undefined;
		this.skillsFailed = false;
		this.skillsPending = true;
		const requestCwd = cwd;
		void collectSkillEntries(cwd).then(
			(entries) => this.skillsArrived(requestCwd, entries),
			() => this.skillsArrived(requestCwd, undefined),
		);
	}

	/**
	 * 技能清单回来了：写入、重算计数、重绘。
	 *
	 * `entries === undefined` 表示扫描失败：保留「未知」而非伪装成空清单（否则会
	 * 显示成 `Skill(n/n/n)`，骗人）。失败后置 `skillsFailed` 防重试风暴，换 cwd 才重扫。
	 */
	private skillsArrived(
		requestCwd: string,
		entries: ReadonlyArray<{ name: string; enabled: boolean }> | undefined,
	): void {
		if (this.disposed || this.skillsCwd !== requestCwd) return;
		this.skillEntries = entries;
		this.skillsFailed = entries === undefined;
		this.skillsPending = false;
		this.recomputeSkillCounts();
		this.revision += 1;
		this.tui.requestRender();
	}

	/** 从当前分支里找出已「完全加载」的技能（`/skill:name` 展开的 `<skill>` 块）。 */
	private recomputeLoadedSkills(branch: ReadonlyArray<StatEntryLike>): void {
		this.loadedSkills.clear();
		for (const entry of branch) {
			const message = entry.message;
			if (!message || message.role !== "user") continue;
			for (const name of extractLoadedSkillNames(message.content)) this.loadedSkills.add(name);
		}
	}

	/**
	 * 重算第二行的技能计数（扫到的三态清单 + 已载集合 → 已载/启用/总）。
	 *
	 * 清单还没拿到时只知 loaded、另两位未知（由 formatSkillCounts 写成 `-`）；真零由
	 * formatSkillCounts 返回空串隐藏整段。“未知”只在这里判断：扫描是否完成是组件自身状态。
	 */
	private recomputeSkillCounts(): void {
		if (!FEATURES.statuslineSkills || this.disposed) {
			this.skillCounts = undefined;
			return;
		}
		this.skillCounts =
			this.skillEntries === undefined
				? { loaded: this.loadedSkills.size }
				: countSkillStates(buildSkillStatuses(this.skillEntries, this.loadedSkills));
	}

	/**
	 * 第二行：会话名 • git • 目录 + `Skill(已载/启用/总)`。
	 *
	 * 技能只占一个短尾（不再铺开名字：技能一多就 356 列，永远截断），目录过长时
	 * 从左侧缩（保住末段项目名）；窄到连技能尾都放不下时丢掉尾。
	 */
	private renderInfoLine(
		headParts: readonly string[],
		innerWidth: number,
		separator: string,
	): string {
		// 技能尾：`Skill(1/2/3)`；功能关闭/未算时 skillCounts 为 undefined，真零时 formatSkillCounts 回空串。
		const skillTail = this.skillCounts === undefined ? "" : formatSkillCounts(this.skillCounts);
		let tailPart = skillTail === "" ? "" : `${separator}${skillTail}`;
		if (visibleWidth(tailPart) >= innerWidth) tailPart = "";
		const baseBudget = Math.max(1, innerWidth - visibleWidth(tailPart));

		const head = headParts.filter((part) => part !== "").join(separator);
		const headWidth = visibleWidth(head);
		const headSep = head ? visibleWidth(separator) : 0;
		const cwdLine = shortenPathLine(
			this.cwdText.short,
			Math.max(1, baseBudget - headWidth - headSep),
		);
		let base = [head, cwdLine].filter((part) => part !== "").join(separator);
		if (visibleWidth(base) > baseBudget) base = truncateBold(base, baseBudget);
		return `${base}${tailPart}`;
	}

	/**
	 * 异步读取 `git status`，最多每 GIT_STATUS_TTL_MS 刷新一次；
	 * 失败/超时后退避到 GIT_STATUS_ERROR_TTL_MS。
	 */
	private gitStatus(cwd: string): GitStatus | null | undefined {
		const now = Date.now();
		if (this.gitStatusCwd !== cwd) {
			this.gitStatusCwd = cwd;
			this.gitStatusValue = undefined;
			this.gitStatusAt = 0;
			// 退避是「上一个 cwd 的 git 坏了」的意思，换目录后不该继承。
			// （value=undefined 已保证立刻重取，这里只是不让新目录的后续轮询
			// 继续沿用 15s 的错误间隔。）
			this.gitStatusFailed = false;
			// 旧 cwd 的请求可能还在飞：它的回调会因为 cwd 不匹配而早退，
			// 如果不在这里清掉 pending，就再也没有机会发新请求了（永久卡住）。
			this.gitStatusPending = false;
			this.gitStatusPendingId = 0;
		}

		const ttl = this.gitStatusFailed ? GIT_STATUS_ERROR_TTL_MS : GIT_STATUS_TTL_MS;
		const stale = this.gitStatusValue === undefined || now - this.gitStatusAt >= ttl;
		if (!this.gitStatusPending && stale) {
			this.gitStatusPending = true;
			// 序号：回调只清"自己那一份" pending，避免旧 cwd 的迟到回调把新请求的标志清掉
			// （那会让新 cwd 下一帧重复 fork 一次 git）。
			const requestId = ++this.gitStatusSeq;
			this.gitStatusPendingId = requestId;
			// 闭包捕获发起时的 cwd，回调写入前比对（见下方校验）。
			const requestCwd = cwd;
			execFile(
				"git",
				["status", "--porcelain=v1", "-b"],
				{ cwd, encoding: "utf8", timeout: 1500, windowsHide: true },
				(error, stdout) => {
					// footer 已被 pi 移除（/reload、换会话、退出）：回调只清理自己，不再重绘。
					if (this.disposed) return;
					// 写入前校验 cwd：git 回调回来时会话可能已切目录，
					// 过期结果直接丢弃（也不重绘，新 cwd 会重新发起请求）。
					if (this.gitStatusCwd !== requestCwd) {
						// 过期结果：丢掉自己的 pending（仅当仍是我们这一份），
						// 否则新 cwd 的请求标志会被误清、下一帧重复 fork。
						if (this.gitStatusPendingId === requestId) {
							this.gitStatusPending = false;
							this.gitStatusPendingId = 0;
						}
						return;
					}
					if (this.gitStatusPendingId === requestId) {
						this.gitStatusPending = false;
						this.gitStatusPendingId = 0;
					}
					this.gitStatusAt = Date.now();
					this.gitStatusFailed = Boolean(error);
					// 失败也会改变显示内容（原来的 "main ↑2 *" 要退回 "main"），
					// 所以两条路径都要失效缓存并重绘一次；revision 只 bump 一次。
					this.gitStatusValue = error ? null : parseGitStatus(stdout);
					this.revision += 1;
					this.tui.requestRender();
				},
			);
		}

		return this.gitStatusValue;
	}

	/**
	 * 扩展状态文本（每帧都会用到）。
	 *
	 * `getExtensionStatuses()` 返回的是同一个会被就地修改的 Map，拿不到
	 * “变了没有”的信号；而排序 + 正则清洗 + join 是每帧都重复的纯计算。
	 * 这里用上一次的条目逐项比对，没变就直接用上次结果。
	 */
	private readonly statuses = new ExtensionStatusText();

	/** 渲染缓存（宽度 + 内容签名；数据只在 refresh / git 返回 / 4s TTL 时变）。 */
	private readonly renderCache = new WidthKeyCache();
	/** 数据版本：refresh / git 状态变化时 +1。 */
	private revision = 0;

	private extensionStatusesText(statuses: ReadonlyMap<string, string>): string {
		return this.statuses.update(statuses);
	}

	invalidate(): void {
		this.renderCache.invalidate();
	}

	render(width: number): string[] {
		const theme = this.theme;
		const model = this.ctx.model;
		const thinking = this.getThinkingLevel();
		const statuses = this.footerData.getExtensionStatuses();
		const statusText = statuses.size > 0 ? this.extensionStatusesText(statuses) : "";
		const branch = this.footerData.getGitBranch() ?? "";
		// git 状态的 TTL 是 4s：把它放进 key，保证缓存不会让 git 轮询永久停住。
		const gitBucket = Math.floor(Date.now() / GIT_STATUS_TTL_MS);
		const cacheKey = [
			width,
			this.revision,
			model?.provider ?? "",
			model?.id ?? "",
			thinking,
			branch,
			statusText,
			gitBucket,
		].join("\u0000");
		return this.renderCache.get(width, cacheKey, () => {
		// 内容文字用 text 色；分隔符用固定灰色（不用 theme dim 色——SGR 22 会关掉加粗）。
		const text = (value: string) => theme.fg("text", value);
		// 分隔符走主题的 muted（system 主题下就是终端自己的次要色），不再写死灰阶。
		const separator = theme.fg("muted", " • ");
		// 缩进之后真正可用的列数，后面所有换行/对齐计算都用它。
		const innerWidth = Math.max(1, width - CHROME_LEFT_PAD - STATUS_RIGHT_PAD);

		// ---- 第一行：模型名(供应商) • 思考强度 • 命中率 ----
		const modelName = model ? `${model.id}(${model.provider})` : "no-model";

		const rate = this.stats.hasCache ? this.stats.cacheHitRate : undefined;
		const cache =
			rate === undefined
				? text("Cache --")
				// 命中率越高越好 → 用 hitRateText（别用 levelOf，那是"越高越糟"）
				: text("Cache ") + hitRateText(rate);

		// 费用 / 总 token 已移到会话信息面板（alt+i）。
		// 左侧元信息：模型名(供应商) • 思考强度 • 缓存命中率。
		const metaGroup = [text(modelName), text(thinking), cache].join(separator);

		// 第一行：左侧贴左，右侧贴右；右侧有最低色条长度，左侧过长时再动态扩展。
		const target = innerWidth;

		// 上下文数据（refresh 时算好，这里只读缓存）。
		const usage = this.contextUsage;
		const contextWindow = usage?.contextWindow ?? this.ctx.model?.contextWindow ?? 0;
		const usedText =
			usage?.tokens === null || usage?.tokens === undefined ? "?" : formatTokens(usage.tokens);
		const windowText = contextWindow > 0 ? formatTokens(contextWindow) : "?";

		const percent = usage?.percent;
		const known = typeof percent === "number" && Number.isFinite(percent);
		const percentText = known ? `${percent.toFixed(1)}%` : "?";

		// 最短百分比文案保证 25 格色条；宽终端优先保留完整 Ctx 文案并再放 25 格。
		const minBarZone = visibleWidth(percentText) + 1 + MIN_BAR_CELLS;
		const fullContextLabel = `Ctx ${usedText}/${windowText} (${percentText})`;
		const preferredContextZone = visibleWidth(fullContextLabel) + 1 + MIN_BAR_CELLS;
		// 左侧最大宽度要先给右侧最低色条留位置；极窄终端再由 ctxSegment 降级文案。
		const maxHalf = Math.max(
			1,
			Math.min(
				Math.floor((innerWidth - 1) / 2),
				innerWidth - minBarZone - 1,
			),
		);
		const metaSafe = visibleWidth(metaGroup) > maxHalf ? truncateBold(metaGroup, maxHalf) : metaGroup;
		const halfWidth = visibleWidth(metaSafe);
		const availableRight = Math.max(0, innerWidth - halfWidth - 1);
		const contextZone = Math.min(
			Math.max(halfWidth, preferredContextZone),
			availableRight,
		);
		const ctxRight = ctxSegment(theme, percent, percentText, usedText, windowText, contextZone);
		const rightWidth = ctxRight !== undefined ? visibleWidth(ctxRight) : 0;
		// 中间空白 = 总宽 − 左宽 − 右宽；右块因此贴右边缘。
		const gap = Math.max(1, innerWidth - halfWidth - rightWidth);
		const line1 =
			ctxRight !== undefined ? `${metaSafe}${" ".repeat(gap)}${ctxRight}` : metaSafe;

		// ---- 第二行：会话名 • [git 分支与状态] • 目录 + 技能（第三行已并入） ----
		const rawCwd = this.cwdText.raw;
		const line2Parts: string[] = [text(this.sessionName || "未命名会话")];

		if (branch) {
			let git = branch;
			const status = this.gitStatus(rawCwd);
			if (status) {
				if (status.ahead > 0) git += ` ↑${status.ahead}`;
				if (status.behind > 0) git += ` ↓${status.behind}`;
				if (status.changed > 0) git += " *";
			}
			line2Parts.push(text(git));
		}

		const line2 = this.renderInfoLine(line2Parts, innerWidth, separator);

		const lines = [line1, line2];

		// ---- 其他扩展通过 ctx.ui.setStatus() 设置的状态 ----
		if (statusText) {
			lines.push(truncateToWidth(text(statusText), innerWidth, "..."));
		}

		// 前两行右边缘严格对齐；整行加粗；最后统一加上左边缩进。
		const result = lines.map((entry, index) => {
			const fitted = fitToWidth(entry, index < 2 ? target : innerWidth);
			return chromeLine(fitted);
		});
		return result;
		});
	}
}

export function setupStatusline(pi: ExtensionAPI, onTui?: (tui: TUI) => void): void {
	let footer: StatusLineFooter | undefined;

	const refresh = () => footer?.refresh();

	// 费用 / token / 缓存统计在这些时机重算，避免每帧扫描会话。
	pi.on("message_end", refresh);
	pi.on("turn_end", refresh);
	pi.on("session_compact", refresh);
	pi.on("session_tree", refresh);
	pi.on("agent_settled", refresh);

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setFooter((tui, theme, footerData) => {
			onTui?.(tui);
			footer = new StatusLineFooter(
				tui,
				theme,
				footerData,
				ctx,
				() => pi.getThinkingLevel(),
				footerData.onBranchChange(() => tui.requestRender()),
			);
			return footer;
		});
	});

	pi.on("session_shutdown", () => {
		// 释放 onBranchChange 订阅与 git 回调：否则 disposed 永远 false，旧回调仍会对
		// 已销毁的 TUI requestRender，切会话 / reload 越积越多。
		footer?.dispose();
		footer = undefined;
	});
}

