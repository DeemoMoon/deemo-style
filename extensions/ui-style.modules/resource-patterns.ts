/**
 * 资源匹配的纯逻辑：settings 的 glob / 精确路径规则与路径去重键。
 * 不读取文件系统；`resource-scan.ts` 负责异步发现。
 */
import { basename, dirname, relative, resolve } from "node:path";
import { lruGet, lruSet } from "./text.ts";

/** 路径大小写是否不敏感（Windows / macOS 默认卷）；Linux 上区分大小写。 */
export const CASE_INSENSITIVE_FS = process.platform === "win32" || process.platform === "darwin";

function normalizeSlashes(value: string): string {
	return value.replace(/\\/g, "/");
}

/** 去重用的键：大小写不敏感的平台统一小写化，避免把两个不同路径并成一个。 */
export function pathKey(path: string): string {
	const resolved = resolve(path);
	return CASE_INSENSITIVE_FS ? resolved.toLowerCase() : resolved;
}

/** 通配符正则缓存：同一 pattern 会被多个资源反复测试，避免重复编译。 */
const wildcardCache = new Map<string, RegExp>();
/** 精确路径模式归一化缓存：有界 LRU，跨调用复用。 */
const normalizedPatternCache = new Map<string, string>();

function normalizedPattern(raw: string): string {
	const cached = lruGet(normalizedPatternCache, raw);
	if (cached !== undefined) return cached;
	const value = normalizeSlashes(raw).replace(/^\.\//, "").replace(/\/+$/, "");
	lruSet(normalizedPatternCache, raw, value, 128);
	return value;
}

/** 把 `*` / `**` / `?` 通配符转成正则，大小写不敏感（Windows 友好）。 */
function wildcardRegExp(pattern: string): RegExp {
	const cached = lruGet(wildcardCache, pattern);
	if (cached) return cached;

	const escaped = normalizeSlashes(pattern).replace(/[.+^${}()|[\]\\]/g, "\\$&");
	const body = escaped
		.replace(/\*\*+/g, "\u0000")
		.replace(/\*/g, "[^/]*")
		.replace(/\?/g, "[^/]")
		.replace(/\u0000/g, ".*");
	const regex = new RegExp(`^${body}$`, "i");
	lruSet(wildcardCache, pattern, regex, 128);
	return regex;
}

/** 参与通配符匹配的候选串（每个资源算一次，而不是每条 pattern 算一次）。 */
function patternCandidates(
	file: string,
	baseDir: string,
	name: string,
	extraNames: string[],
): string[] {
	return [
		normalizeSlashes(relative(baseDir, file)),
		name,
		...extraNames,
		normalizeSlashes(file),
		basename(file),
	].filter((candidate) => candidate.length > 0);
}

/** 候选串里是否有命中。候选里已包含 basename(file)，不必再对每个候选取 basename。 */
function matchesAny(regex: RegExp, candidates: readonly string[]): boolean {
	for (const candidate of candidates) {
		if (regex.test(candidate)) return true;
	}
	return false;
}

/**
 * 按 pi 的覆盖规则判断资源是否启用：
 * `!pattern` 排除 → `+pattern` 强制包含 → `-pattern` 强制排除。
 *
 * 三段规则有先后顺序，不能合成一趟；但候选串只准备一次（旧实现每条
 * pattern、每一趟都要重算 5 个候选串）。
 */
export function isEnabledByPatterns(
	patterns: string[],
	file: string,
	baseDir: string,
	name: string,
	extraNames: string[],
): boolean {
	if (patterns.length === 0) return true;
	const candidates = patternCandidates(file, baseDir, name, extraNames);
	// `!pattern` 走 glob；`+path` / `-path` 是**精确路径**（pi 用 matchesAnyExactPattern）。
	const matchedGlob = (pattern: string): boolean =>
		matchesAny(wildcardRegExp(pattern.slice(1)), candidates);
	// 与 pi 的 matchesAnyExactPattern 同语义：把 pattern 归一化后**直接比对**
	// 相对路径 / basename / SKILL.md 的父目录相对路径，**不做 resolve**。
	// 以前用 `resolve(baseDir, candidate)` 比较，会把 basename 当成"baseDir 下的
	// 同名条目"，于是 `-commit` 会误伤任意目录里叫 commit 的 skill。
	const matchedExact = (pattern: string): boolean => {
		const target = normalizedPattern(pattern.slice(1));
		const rel = normalizeSlashes(relative(baseDir, file));
		if (target === rel || target === normalizeSlashes(file)) return true;
		// SKILL.md 还允许用技能目录名匹配，且也接受绝对路径形式。
		if (basename(file) === "SKILL.md") {
			const parentRel = normalizeSlashes(relative(baseDir, dirname(file)));
			if (target === parentRel || target === normalizeSlashes(dirname(file))) return true;
		}
		// 故意**不**比对 basename / 技能名：pi 的精确模式只认路径（rel / 绝对 / 技能目录），
		// 用 basename 会把 `-commit` 误伤到任意目录下同名条目。
		return false;
	};

	let enabled = true;
	for (const pattern of patterns) {
		if (pattern.startsWith("!") && matchedGlob(pattern)) enabled = false;
	}
	for (const pattern of patterns) {
		if (pattern.startsWith("+") && matchedExact(pattern)) enabled = true;
	}
	for (const pattern of patterns) {
		if (pattern.startsWith("-") && matchedExact(pattern)) enabled = false;
	}
	return enabled;
}
