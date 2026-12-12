/**
 * 资源扫描：启动页与信息面板共用的「发现」层。
 *
 * 只做**发现**（异步读盘、解析 settings、扫技能树/扩展目录/mcp.json），不碰渲染，
 * 也不持有**资源缓存**（那在 `resource-cache.ts`）。本文件里唯一的 Map 是
 * `wildcardCache`：把 settings 里的通配符编译成正则后记住，属于模式匹配的一部分，
 * 不是扫描结果缓存。
 */

import { readFile as readFileAsync, readdir, realpath, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { CASE_INSENSITIVE_FS } from "./theme.ts";
import { HOME } from "./path-text.ts";
import { lruGet, lruSet } from "./text.ts";

const CONTEXT_NAMES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];
/** 扩展文件名后缀。 */
const EXTENSION_FILE_RE = /\.(?:ts|js|mjs|cjs|mts|cts)$/i;
/** 扩展目录的入口文件（与 pi 的发现规则一致）。 */
const EXTENSION_ENTRY_FILES = ["index.ts", "index.js", "index.mjs", "index.cjs", "package.json"];
/** 递归查找 SKILL.md 的最大深度：防止异常庞大的目录树拖慢启动。 */
const MAX_SKILL_SCAN_DEPTH = 8;

interface SkillEntry {
	name: string;
	file: string;
	enabled: boolean;
	/** frontmatter 里 description 的字符数（资源面板显示「启用技能」的体量用）。 */
	descriptionChars: number;
}

interface ExtensionEntry {
	name: string;
	file: string;
	enabled: boolean;
}

export interface StartupData {
	context: string[];
	skills: SkillEntry[];
	extensions: ExtensionEntry[];
}

interface ResourceSettings {
	skills: string[];
	extensions: string[];
}

interface SettingsPair {
	user: ResourceSettings;
	project: ResourceSettings;
}


// ---- 异步文件系统小工具 ----------------------------------------------------

/** 路径类型；不存在或不可访问时为 undefined。 */
type PathKind = "file" | "dir";

/** 全局 fs 并发闸门：递归扫描每层都开 8 个 worker，必须再有一道总量上限。 */
const MAX_CONCURRENT_FS = 32;
let activeFs = 0;
const fsWaiters: Array<() => void> = [];
async function withFsSlot<T>(fn: () => Promise<T>): Promise<T> {
	// 用 while 而不是 if：唤醒后要重新抢一次名额。否则释放方先减 activeFs、
	// 新调用可能在这个微任务窗口里抢进来，waiter 恢复后再自增就会超过上限。
	while (activeFs >= MAX_CONCURRENT_FS) {
		await new Promise<void>((resolve) => fsWaiters.push(resolve));
	}
	activeFs += 1;
	try {
		return await fn();
	} finally {
		activeFs -= 1;
		fsWaiters.shift()?.();
	}
}

async function statKindAsync(path: string): Promise<PathKind | undefined> {
	try {
		const stats = await withFsSlot(() => stat(path));
		if (stats.isFile()) return "file";
		if (stats.isDirectory()) return "dir";
	} catch {
		// 不存在 / 权限不足 / 悬空符号链接
	}
	return undefined;
}

/**
 * 目录项的类型。符号链接要跟随一次 stat（Dirent 看不穿链接），
 * 其余情况零成本。
 */
async function entryKind(entry: Dirent, full: string): Promise<PathKind | undefined> {
	if (entry.isFile()) return "file";
	if (entry.isDirectory()) return "dir";
	if (!entry.isSymbolicLink()) return undefined;
	return statKindAsync(full);
}

/** 读目录（跳过隐藏项与 node_modules，与 pi 的发现规则一致）；读不到返回 []。 */
async function readEntries(dir: string): Promise<Dirent[]> {
	try {
		const entries = await withFsSlot(() => readdir(dir, { withFileTypes: true }));
		return entries.filter((entry) => !entry.name.startsWith(".") && entry.name !== "node_modules");
	} catch {
		return [];
	}
}

/** 有并发上限的 map：避免大目录树 / 多 root 时瞬间发出上千个 stat。 */
async function mapLimit<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
		while (true) {
			const index = next++;
			if (index >= items.length) return;
			results[index] = await fn(items[index]!, index);
		}
	});
	await Promise.all(workers);
	return results;
}

/** 读文本文件（顺带去掉 BOM）；读不到返回 undefined。 */
async function readTextFile(path: string): Promise<string | undefined> {
	try {
		const text = await readFileAsync(path, "utf8");
		return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
	} catch {
		return undefined;
	}
}

/** pi 的用户级配置目录：优先 PI_CODING_AGENT_DIR。 */
function agentDir(): string {
	const fromEnv = process.env.PI_CODING_AGENT_DIR?.trim();
	if (!fromEnv) return join(HOME, ".pi", "agent");
	// `~` 不是 join 能展开的；否则 PI_CODING_AGENT_DIR=~/x 会去找字面量 "~/x"。
	if (fromEnv === "~") return HOME;
	if (fromEnv.startsWith("~/") || fromEnv.startsWith("~\\")) {
		return join(HOME, fromEnv.slice(2));
	}
	return fromEnv;
}

function normalizeSlashes(value: string): string {
	return value.replace(/\\/g, "/");
}

/** 路径大小写是否不敏感（Windows / macOS 默认卷）；Linux 上区分大小写。 */
const CASE_INSENSITIVE_PATHS = CASE_INSENSITIVE_FS;

/** 去重用的键：大小写不敏感的平台统一小写化，避免把两个不同路径并成一个。 */
export function pathKey(path: string): string {
	const resolved = resolve(path);
	return CASE_INSENSITIVE_PATHS ? resolved.toLowerCase() : resolved;
}

function uniquePaths(paths: string[]): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const path of paths) {
		const key = pathKey(path);
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(path);
	}
	return result;
}


// ---- settings.json 里的资源条目 --------------------------------------------

/**
 * 读取一个 settings.json 里的 skills / extensions 两个数组。
 * 一个文件只读 + JSON.parse 一次。
 */
async function readResourceFile(file: string): Promise<ResourceSettings> {
	const empty: ResourceSettings = { skills: [], extensions: [] };
	const raw = await readTextFile(file);
	if (raw === undefined) return empty;
	try {
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		const strings = (value: unknown): string[] =>
			Array.isArray(value)
				? value.filter((item): item is string => typeof item === "string")
				: [];
		return { skills: strings(parsed.skills), extensions: strings(parsed.extensions) };
	} catch {
		return empty;
	}
}

/** 读取用户级 + 项目级 settings.json 里的资源条目（并行）。 */
async function readResourceSettings(cwd: string): Promise<SettingsPair> {
	const [user, project] = await Promise.all([
		readResourceFile(join(agentDir(), "settings.json")),
		readResourceFile(join(cwd, ".pi", "settings.json")),
	]);
	return { user, project };
}

/** 通配符正则缓存：同一 pattern 会被多个资源反复测试，避免重复编译。 */
const wildcardCache = new Map<string, RegExp>();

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
	const normalizedPatternCache = new Map<string, string>();
	const normalizedPattern = (raw: string): string => {
		const cached = normalizedPatternCache.get(raw);
		if (cached !== undefined) return cached;
		const value = normalizeSlashes(raw).replace(/^\.\//, "").replace(/\/+$/, "");
		normalizedPatternCache.set(raw, value);
		return value;
	};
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

/** 把 settings 里的资源条目解析成绝对路径（跳过通配符与排除项）。 */
function resolveConfiguredPaths(entries: string[], baseDir: string): string[] {
	const paths: string[] = [];
	for (const entry of entries) {
		if (entry.startsWith("!") || entry.startsWith("-")) continue;
		const raw = entry.startsWith("+") ? entry.slice(1) : entry;
		if (raw.includes("*") || raw.includes("?")) continue;
		// raw.slice(1) 对 `~/foo` 会留下前导 `/`（Node 碰巧能拼对），但对 Windows 风格
		// `~\foo` 会在 normalizeSlashes 之前残留反斜杠；先剥掉所有前导分隔符再 join。
		paths.push(
			raw.startsWith("~") ? join(HOME, raw.slice(1).replace(/^[\\/]+/, "")) : resolve(baseDir, raw),
		);
	}
	return paths;
}


// ---- 上下文文件 ------------------------------------------------------------

async function firstContextFile(dir: string): Promise<string | undefined> {
	for (const name of CONTEXT_NAMES) {
		const full = join(dir, name);
		if ((await statKindAsync(full)) === "file") return full;
	}
	return undefined;
}

/** 收集上下文文件：<agent-dir> 与工作目录各级父目录。 */
async function collectContextFiles(cwd: string): Promise<string[]> {
	const found: string[] = [];
	const addIfFile = async (file: string): Promise<void> => {
		if ((await statKindAsync(file)) === "file") found.push(file);
	};

	const agent = agentDir();
	// firstContextFile 已经 stat 过命中文件，直接复用，不要再全量 stat 一遍。
	const agentContext = await firstContextFile(agent);
	if (agentContext !== undefined) found.push(agentContext);
	await addIfFile(join(agent, "APPEND_SYSTEM.md"));

	let dir = resolve(cwd);
	while (true) {
		const contextFile = await firstContextFile(dir);
		if (contextFile !== undefined) found.push(contextFile);
		await addIfFile(join(dir, ".pi", "APPEND_SYSTEM.md"));

		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}

	return uniquePaths(found);
}

/** 向上查找 git 仓库根目录，用于限制祖先目录扫描。 */
async function findGitRoot(start: string): Promise<string | undefined> {
	let dir = resolve(start);
	while (true) {
		if ((await statKindAsync(join(dir, ".git"))) !== undefined) return dir;
		const parent = dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
}


// ---- 技能 ------------------------------------------------------------------

/**
 * 递归查找 SKILL.md（与 pi 一致）：一个目录里有 SKILL.md 就当成技能目录、
 * 不再往下钻；否则只往子目录里找（隐藏项与 node_modules 已被 readEntries 过滤）。
 */
async function collectSkillFilesIn(
	dir: string,
	out: string[],
	depth = 0,
	visited: Set<string> = new Set(),
): Promise<void> {
	if (depth >= MAX_SKILL_SCAN_DEPTH) return;
	// 用 realpath 去重：多个重叠 root（祖先级/用户级/project 的 .agents/skills）指向同一
	// 目录、或经符号链接绕回同一处时，只扫一次（P4；之前没有 visited，重复 syscall 偏多）。
	const real = await realpath(dir).catch(() => dir);
	if (visited.has(real)) return;
	visited.add(real);
	if ((await statKindAsync(dir)) !== "dir") return;

	const entries = await readEntries(dir);
	for (const entry of entries) {
		if (entry.name !== "SKILL.md") continue;
		if ((await entryKind(entry, join(dir, "SKILL.md"))) === "file") {
			out.push(join(dir, "SKILL.md"));
			return;
		}
	}
	// 同层子目录并行递归（串行 await 在深层树上会成倍放大启动延迟）。
	// 但并发要有上限：符号链接或大目录树不能瞬间发出上千个 stat。
	await mapLimit(entries, 8, async (entry) => {
		const full = join(dir, entry.name);
		if ((await entryKind(entry, full)) === "dir") {
			await collectSkillFilesIn(full, out, depth + 1, visited);
		}
	});
}

/** 收集所有技能的 SKILL.md。 */
async function collectSkillFiles(cwd: string, settings: SettingsPair): Promise<string[]> {
	const roots: string[] = [
		join(agentDir(), "skills"),
		join(HOME, ".agents", "skills"),
		join(cwd, ".pi", "skills"),
		join(cwd, ".agents", "skills"),
	];

	// 找到 git 根就以它为界（不扫仓库外的祖先）；找不到时一路扫到文件系统根——
	// 否则非 git 目录下第一轮就 break，祖先目录的 .agents/skills 完全漏掉。
	// 取舍：多扫几层目录换来不丢技能，目录层级本身很浅，开销可接受。
	const gitRoot = await findGitRoot(cwd);
	let dir = resolve(cwd);
	while (true) {
		roots.push(join(dir, ".agents", "skills"));
		if (gitRoot !== undefined && dir === gitRoot) break;
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}

	roots.push(...resolveConfiguredPaths(settings.user.skills, agentDir()));
	roots.push(...resolveConfiguredPaths(settings.project.skills, join(cwd, ".pi")));

	// 各 root 的 stat/递归互不依赖：并行跑（大 home / 多 root 时启动更快）。
	// 所有 root 共享一个 visited（realpath）集合，避免重叠目录被重复遍历。
	const visited = new Set<string>();
	const perRoot = await Promise.all(
		uniquePaths(roots).map(async (root) => {
			const found: string[] = [];
			const kind = await statKindAsync(root);
			if (kind === "file") {
				if (basename(root) === "SKILL.md") found.push(root);
			} else if (kind === "dir") {
				await collectSkillFilesIn(root, found, 0, visited);
			}
			return found;
		}),
	);
	return uniquePaths(perRoot.flat());
}

function unquote(value: string): string {
	if (
		(value.startsWith('"') && value.endsWith('"')) ||
		(value.startsWith("'") && value.endsWith("'"))
	) {
		return value.slice(1, -1);
	}
	return value;
}

/** 读取 SKILL.md frontmatter 里的 name 与 disable-model-invocation。 */
async function parseSkill(file: string): Promise<{ name: string; modelInvocation: boolean; descriptionChars: number }> {
	const content = (await readTextFile(file)) ?? "";

	const frontmatter = /^\s*---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
	const block = frontmatter?.[1] ?? "";
	const nameMatch = /^name\s*:\s*(.+?)\s*$/im.exec(block);
	const name = nameMatch ? unquote(nameMatch[1].trim()) : basename(dirname(file));
	// description 既可能是单行，也可能是 YAML 块（`|` / `>`）：后者把后续缩进行并进来。
	const descriptionMatch = /^description\s*:\s*(.*)$/im.exec(block);
	let descriptionText = descriptionMatch ? unquote(descriptionMatch[1].trim()) : "";
	if (descriptionMatch && /^[|>][+-]?\s*$/.test(descriptionText)) {
		const lines = block.split(/\r?\n/);
		const start = lines.findIndex((line) => /^description\s*:/i.test(line));
		const collected: string[] = [];
		for (let i = start + 1; i < lines.length; i += 1) {
			const line = lines[i] ?? "";
			if (/^\S/.test(line)) break;
			collected.push(line.trim());
		}
		descriptionText = collected.filter(Boolean).join(" ");
	}
	const descriptionChars = descriptionText.length;
	const disabled =
		/^(?:disable-model-invocation|disableModelInvocation)\s*:\s*(?:true|yes|on)\s*$/im.test(
			block,
		);

	return { name, modelInvocation: !disabled, descriptionChars };
}

async function collectSkills(cwd: string, settings: SettingsPair): Promise<SkillEntry[]> {
	const files = await collectSkillFiles(cwd, settings);
	const skills = await mapLimit(files, 8, async (file) => {
		const { name, modelInvocation, descriptionChars } = await parseSkill(file);
		const skillDirName = basename(dirname(file));
		const userEnabled = isEnabledByPatterns(settings.user.skills, file, agentDir(), name, [
			skillDirName,
		]);
		const projectEnabled = isEnabledByPatterns(
			settings.project.skills,
			file,
			join(cwd, ".pi"),
			name,
			[skillDirName],
		);
		return { name, file, enabled: modelInvocation && userEnabled && projectEnabled, descriptionChars };
	});
	return skills.sort((a, b) => a.name.localeCompare(b.name));
}


// ---- 扩展 ------------------------------------------------------------------

/**
 * 收集一个扩展目录里的扩展文件与扩展目录（与 pi 的发现规则一致，只看一层）。
 *
 * 不再回传"文件 / 目录"类型：显示名一律用 basename（见下方注释），
 * 那个 Map 就成了纯开销。
 */
async function collectExtensionFilesIn(dir: string, out: string[]): Promise<void> {
	if ((await statKindAsync(dir)) !== "dir") return;

	for (const entry of await readEntries(dir)) {
		const full = join(dir, entry.name);
		const kind = await entryKind(entry, full);

		if (kind === "dir") {
			// 串行检查入口文件：找到一个就足够判定是扩展目录，短路掉后面的 syscall。
			for (const entryFile of EXTENSION_ENTRY_FILES) {
				if ((await statKindAsync(join(full, entryFile))) === "file") {
					out.push(full);
					break;
				}
			}
			continue;
		}

		if (
			kind === "file" &&
			EXTENSION_FILE_RE.test(entry.name) &&
			// 正则带 /i，这里也得忽略大小写，否则 foo.D.TS 会被当成扩展文件。
			!/\.d\.ts$/i.test(entry.name)
		) {
			out.push(full);
		}
	}
}

async function collectExtensions(
	cwd: string,
	settings: SettingsPair,
): Promise<ExtensionEntry[]> {
	const roots: string[] = [join(agentDir(), "extensions"), join(cwd, ".pi", "extensions")];
	roots.push(...resolveConfiguredPaths(settings.user.extensions, agentDir()));
	roots.push(...resolveConfiguredPaths(settings.project.extensions, join(cwd, ".pi")));

	// 各 root 并行扫（root 之间没有共享状态，只有各自的局部数组），并发同样设上限。
	const files: string[] = [];
	const perRoot = await mapLimit(uniquePaths(roots), 8, async (root) => {
		const found: string[] = [];
		const kind = await statKindAsync(root);
		if (kind === "dir") {
			await collectExtensionFilesIn(root, found);
		} else if (kind === "file") {
			found.push(root);
		}
		return found;
	});
	for (const found of perRoot) files.push(...found);

	const unique = uniquePaths(files);

	return unique
		.map((file) => {
			// 扩展名一律用 basename：pi 自己也不区分"单文件 / 目录（index.ts）"两种布局，
			// 给目录加 `/` 只会让 `subagent/` 和 `ui-style.ts` 看起来像两类东西。
			const name = basename(file);
			const userEnabled = isEnabledByPatterns(
				settings.user.extensions,
				file,
				agentDir(),
				name,
				[basename(file)],
			);
			const projectEnabled = isEnabledByPatterns(
				settings.project.extensions,
				file,
				join(cwd, ".pi"),
				name,
				[basename(file)],
			);
			return { name, file, enabled: userEnabled && projectEnabled };
		})
		.sort((a, b) => a.name.localeCompare(b.name));
}


// ---- MCP ------------------------------------------------------------------

/** mcp.json 里的服务器条目（这里只关心名字与启用状态）。 */
interface McpEntry {
	name: string;
	enabled: boolean;
}

/** 读一份 mcp.json 的 `mcpServers`（名字 → 启用状态）；读不到 / 坏 JSON → 空。 */
async function readMcpFile(file: string): Promise<Map<string, boolean>> {
	const servers = new Map<string, boolean>();
	const raw = await readTextFile(file);
	if (raw === undefined) return servers;
	try {
		const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
		const entries = parsed.mcpServers;
		if (entries === null || typeof entries !== "object" || Array.isArray(entries)) return servers;
		for (const [name, entry] of Object.entries(entries)) {
			const enabled = !(
				entry !== null &&
				typeof entry === "object" &&
				(entry as { enabled?: unknown }).enabled === false
			);
			servers.set(name, enabled);
		}
	} catch {
		// 坏 JSON 就当没有这个文件
	}
	return servers;
}

/** 用户级 + 项目级 mcp.json（项目条目按名字覆盖用户级，与 pi 的规则一致）。 */
export async function collectMcpServers(cwd: string): Promise<McpEntry[]> {
	const [user, project] = await Promise.all([
		readMcpFile(join(agentDir(), "mcp.json")),
		readMcpFile(join(cwd, ".pi", "mcp.json")),
	]);
	const merged = new Map(user);
	for (const [name, enabled] of project) merged.set(name, enabled);
	return [...merged]
		.map(([name, enabled]) => ({ name, enabled }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** 收集启动页要展示的全部信息（并行扫描三个来源）。 */
export async function collectStartupData(cwd: string): Promise<StartupData> {
	const settings = await readResourceSettings(cwd);
	const [context, skills, extensions] = await Promise.all([
		collectContextFiles(cwd),
		collectSkills(cwd, settings),
		collectExtensions(cwd, settings),
	]);
	return { context, skills, extensions };
}

