/**
 * 技能加载三态（状态栏第二行「目录后面」展示用；原第三行已并入第二行）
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
 * 本模块只做「纯逻辑 + 着色」：从消息内容里认出已完全加载的技能名、把一条技能按状态
 * 着色（只显示名字，不带状态符号：完全加载绿色 / 启用正常色 / 未启用灰色）。「有哪些
 * 技能 / 是否启用」由 resource-scan.ts 的扫描负责（经 resource-cache.ts 的 `collectSkillEntries` 取）。
 */

import {
	ACCENT_GREEN,
	fg24,
	MUTED,
	RESET_FG,
} from "./theme.ts";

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

/** 把一条技能按状态着色：完全加载=绿色 / 启用=正常色 / 未启用=灰色。 */
export function formatSkillStatus(skill: SkillStatus): string {
	switch (skill.state) {
		case "loaded":
			// 完全加载：正文已在上下文里，绿色。
			return fg24(ACCENT_GREEN, skill.name);
		case "enabled":
			// 启用：正常前景色（不包任何 SGR）。
			return skill.name;
		case "disabled":
			// 未启用：压暗成灰色。
			return `${MUTED}${skill.name}${RESET_FG}`;
	}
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
