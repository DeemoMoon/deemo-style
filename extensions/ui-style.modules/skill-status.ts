/**
 * 技能三态与状态栏计数（`Skill(已载/启用/总)`）
 *
 * pi 是「渐进式加载」：技能在磁盘上被发现后，默认只把「名称 + 描述」写进系统提示；
 * 命中任务或执行 `/skill:name` 时，才把完整 SKILL.md 正文注入会话。于是同一条技能
 * 在界面上有三种状态：
 *
 *   - disabled 未启用：设置了 `disable-model-invocation`，或被 settings.json 的
 *     skills 规则排除，连名称+描述都不进系统提示；
 *   - enabled  启用：名称+描述已进入系统提示（默认态，正文尚未加载）；
 *   - loaded   完全加载：正文已被 `/skill:name` 注入当前会话（分支里有
 *     `<skill name="…" location="…">…</skill>` 块）。
 *
 * 本模块只做「纯逻辑 + 着色」：定义三态、从消息内容里认出已完全加载的技能名、把扫描清单
 * 按三态合并（buildSkillStatuses）、算成三个计数（countSkillStates）并拼成
 * `Skill(2/12/28)`（formatSkillCounts，只给 loaded 上绿）。「有哪些技能 / 是否启用」
 * 由 resource-scan.ts 的扫描负责（经 resource-cache.ts 的 `collectSkillEntries` 取）。
 */

import { ACCENT_GREEN, fg24 } from "./theme.ts";

/** 技能加载三态。 */
export type SkillLoadState = "loaded" | "enabled" | "disabled";

/** 一条技能在状态栏里的展示数据。 */
export interface SkillStatus {
	name: string;
	state: SkillLoadState;
}

/** 扫描到的技能清单条目（`resource-cache.ts` 的 `collectSkillEntries` 产出，这里只取要用到的两项）。 */
export interface SkillEntryLike {
	name: string;
	enabled: boolean;
}

/**
 * 合并「扫描到的技能清单」与「已完全加载集合」，得到三态展示数据。
 *
 * 三条规则都在这里（以前藏在状态栏的私有方法里，测试只盖到着色那一半）：
 *
 *   1. 清单还没扫到（undefined / 空）→ 至少把已确定「完全加载」的技能先显示出来；
 *   2. 清单里的每条 → loaded 优先（加载过就是加载过），其次 enabled / disabled；
 *   3. 会话里加载过、但清单里没有的技能（例如被扫描忽略却仍被 `/skill:name`
 *      显式调用）补在末尾，同样算 loaded。
 */
export function buildSkillStatuses(
	entries: readonly SkillEntryLike[] | undefined,
	loaded: ReadonlySet<string>,
): SkillStatus[] {
	if (entries === undefined || entries.length === 0) {
		return [...loaded].map((name) => ({ name, state: "loaded" as const }));
	}
	const statuses: SkillStatus[] = [];
	const seen = new Set<string>();
	for (const entry of entries) {
		seen.add(entry.name);
		const state: SkillLoadState = loaded.has(entry.name)
			? "loaded"
			: entry.enabled
				? "enabled"
				: "disabled";
		statuses.push({ name: entry.name, state });
	}
	for (const name of loaded) {
		if (!seen.has(name)) statuses.push({ name, state: "loaded" });
	}
	return statuses;
}

/**
 * 已知清单：三个数齐全，且恒有 `loaded ≤ enabledWithLoaded ≤ total`
 * （`countSkillStates` 构造）。
 */
export interface KnownSkillCounts {
	loaded: number;
	enabledWithLoaded: number;
	total: number;
}

/**
 * 清单未扫到（扫描飞行中或失败）：只知道已载，另两位未知（显示成 `-`）。
 *
 * `enabledWithLoaded` 特意不叫 `enabled`：`SkillStatus.state === "enabled"` 是**不含**
 * loaded 的三态之一，同一个词两种含义最容易读错（见 GLOSSARY「技能计数」条）。
 */
export interface UnknownSkillCounts {
	loaded: number;
	enabledWithLoaded?: undefined;
	total?: undefined;
}

export type SkillCounts = KnownSkillCounts | UnknownSkillCounts;

/**
 * 从三态清单算出 `Skill(已载/启用/总)` 的三个数。
 *
 * `enabledWithLoaded` 把「非 disabled」都计入（含 loaded）、`total` 就是条数（含 disabled），
 * 所以恒有 `loaded ≤ enabledWithLoaded ≤ total`——不会再出现「已加载 5 个但只有 3 个启用」这种自相矛盾的显示。
 */
export function countSkillStates(statuses: readonly SkillStatus[]): KnownSkillCounts {
	let loaded = 0;
	let enabledWithLoaded = 0;
	for (const status of statuses) {
		if (status.state === "loaded") loaded += 1;
		// enabled 含 loaded：除 disabled 外都算「名称+描述已进系统提示」。
		if (status.state !== "disabled") enabledWithLoaded += 1;
	}
	return { loaded, enabledWithLoaded, total: statuses.length };
}

/**
 * 把三个计数拼成状态栏的 `Skill(2/12/28)`。
 *
 * - 只有 loaded 那一位取绿（正文真的进了上下文，且多一个就是多花上下文），其余中性；
 * - 未知（`total` 缺省）只写已载，另两位写 `-`，“未知”与“0 个”不混；
 * - 已知时内部再 clamp 一次，即便传入损坏的计数也守住 已载 ≤ 启用 ≤ 总；
 * - 真零（已载与总数都是 0）返回空串，调用方连分隔符一起不拼。
 */
export function formatSkillCounts(counts: SkillCounts): string {
	const loadedText = counts.loaded > 0 ? fg24(ACCENT_GREEN, String(counts.loaded)) : String(counts.loaded);
	if (counts.total === undefined) return `Skill(${loadedText}/-/-)`;
	const enabled = Math.max(counts.loaded, counts.enabledWithLoaded);
	const total = Math.max(enabled, counts.total);
	if (total === 0) return "";
	return `Skill(${loadedText}/${enabled}/${total})`;
}

/** `<skill name="x" …>` 块里的技能名。 */
const SKILL_BLOCK_NAME_RE = /<skill\s+name="([^"]+)"/g;

function matchSkillNames(text: string): string[] {
	const names: string[] = [];
	// 全局正则在多次调用间共享 lastIndex，进函数先归零。
	SKILL_BLOCK_NAME_RE.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = SKILL_BLOCK_NAME_RE.exec(text)) !== null) {
		const name = match[1];
		if (name) names.push(name);
	}
	return names;
}

/**
 * 从一条消息内容里提取「已完全加载」的技能名。
 *
 * 用户消息里 `/skill:name` 展开后就是一段 `<skill name="…">…</skill>` 文本；
 * 内容既可能是纯字符串，也可能是 `[{ type: "text", text: … }]` 形态的块数组，
 * 两种都处理。参数类型放宽到 `unknown`，方便调用方直接传 `message.content`。
 */
export function extractLoadedSkillNames(content: unknown): string[] {
	if (typeof content === "string") return matchSkillNames(content);
	if (!Array.isArray(content)) return [];
	const names: string[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const text = (block as { text?: unknown }).text;
		if (typeof text === "string") {
			for (const name of matchSkillNames(text)) names.push(name);
		}
	}
	return names;
}
