/** 技能证据与状态栏计数：当前分支的正文注入、当前系统提示的技能清单。 */
import { parseSkillBlock, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isRecord } from "./pi-shapes.ts";
import { oneLine } from "./text-preview.ts";
import { fg24, PALETTE_OK } from "./theme.ts";

export function readSkillPrompt(ctx: Pick<ExtensionContext, "getSystemPrompt">): string | undefined {
	try {
		const prompt = ctx.getSystemPrompt();
		return typeof prompt === "string" ? prompt : undefined;
	} catch {
		return undefined;
	}
}

const xmlNames: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** 系统提示中有名称、描述及位置的技能；提示不可读时保持未知。 */
export function advertisedSkillNames(prompt: string | undefined): ReadonlySet<string> | undefined {
	if (prompt === undefined) return undefined;
	const names = new Set<string>();
	for (const section of prompt.matchAll(/<available_skills>([\s\S]*?)<\/available_skills>/g)) {
		for (const entry of (section[1] ?? "").matchAll(/<skill>\s*<name>([^<>]+)<\/name>\s*<description>[\s\S]+?<\/description>\s*<location>[^<>]+<\/location>\s*<\/skill>/g)) {
			const name = oneLine((entry[1] ?? "").replace(/&(amp|lt|gt|quot|apos);/g, (entity, key: string) => xmlNames[key] ?? entity));
			if (name) names.add(name);
		}
	}
	return names;
}

/** 按 Pi 的用户消息注入格式认正文，不把普通消息内引用的技能标签计为已载。 */
export function loadedSkillName(entry: unknown): string | undefined {
	if (!isRecord(entry) || entry.type !== "message" || !isRecord(entry.message) || entry.message.role !== "user") return undefined;
	const { content } = entry.message;
	const text = typeof content === "string" ? content : Array.isArray(content)
		? content.flatMap((part) => isRecord(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : []).join("\n")
		: "";
	return oneLine(parseSkillBlock(text)?.name ?? "") || undefined;
}

/** 已载优先；不改写原始清单，供同一提示下切换分支时复用。 */
export function enabledUnloadedSkills(advertised: ReadonlySet<string> | undefined, loaded: ReadonlySet<string>): string[] | undefined {
	return advertised && [...advertised].filter((name) => !loaded.has(name));
}

export interface SkillCounts {
	loaded: number;
	/** 不含已载；undefined 表示系统提示不可读。 */
	enabled: number | undefined;
}

/** `Skill(已载/启用)`：已载取成功绿，未知显示 `-`，两项都为零才隐藏。 */
export function formatSkillCounts({ loaded, enabled }: SkillCounts): string {
	if (loaded === 0 && enabled === 0) return "";
	const loadedText = loaded > 0 ? fg24(PALETTE_OK, String(loaded)) : String(loaded);
	return `Skill(${loadedText}/${enabled ?? "-"})`;
}
