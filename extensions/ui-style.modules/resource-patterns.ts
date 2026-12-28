/**
 * 资源匹配的纯逻辑：settings 的 glob / 精确路径规则与路径去重键。
 * 不读取文件系统；`resource-scan.ts` 负责异步发现。
 */
import { basename, dirname, matchesGlob, relative, resolve } from "node:path";
import { CASE_INSENSITIVE_FS } from "./path-text.ts";
import { lruGet, lruSet } from "./text.ts";

function normalizeSlashes(value: string): string {
	return value.replace(/\\/g, "/");
}

/** 去重用的键：大小写不敏感的平台统一小写化，避免把两个不同路径并成一个。 */
export function pathKey(path: string): string {
	const resolved = resolve(path);
	return CASE_INSENSITIVE_FS ? resolved.toLowerCase() : resolved;
}

/** 精确路径模式归一化缓存：有界 LRU，跨调用复用。 */
const normalizedPatternCache = new Map<string, string>();

function normalizedPattern(raw: string): string {
	const cached = lruGet(normalizedPatternCache, raw);
	if (cached !== undefined) return cached;
	const value = normalizeSlashes(raw).replace(/^\.\//, "").replace(/\/+$/, "");
	lruSet(normalizedPatternCache, raw, value, 128);
	return value;
}

/**
 * Pi 的 glob 候选：相对路径 / basename / 绝对路径（统一成 POSIX 分隔符）。
 * SKILL.md 额外用同一组候选匹配父目录，于是针对技能目录的 glob 也能命中。
 */
function globCandidates(file: string, baseDir: string): string[] {
	const candidates = [
		normalizeSlashes(relative(baseDir, file)),
		basename(file),
		normalizeSlashes(file),
	];
	if (basename(file) === "SKILL.md") {
		const parent = dirname(file);
		candidates.push(
			normalizeSlashes(relative(baseDir, parent)),
			basename(parent),
			normalizeSlashes(parent),
		);
	}
	return candidates.filter((candidate) => candidate.length > 0);
}

/** 与 Pi 的 minimatch 候选一致：大小写敏感、默认不匹配隐藏段。 */
function matchesAnyGlob(glob: string, candidates: readonly string[]): boolean {
	const pattern = normalizeSlashes(glob);
	return candidates.some((candidate) => matchesGlob(candidate, pattern));
}

/**
 * 按 pi 的覆盖规则判断资源是否启用：
 * `!pattern` 排除 → `+pattern` 强制包含 → `-pattern` 强制排除。
 *
 * 三段规则有先后顺序，不能合成一趟；但候选串只准备一次。
 */
export function isEnabledByPatterns(
	patterns: string[],
	file: string,
	baseDir: string,
): boolean {
	if (patterns.length === 0) return true;
	const candidates = globCandidates(file, baseDir);
	// `!pattern` 走 glob；`+path` / `-path` 是**精确路径**（pi 用 matchesAnyExactPattern）。
	const matchedGlob = (pattern: string): boolean => matchesAnyGlob(pattern.slice(1), candidates);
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
