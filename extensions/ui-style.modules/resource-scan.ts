/**
 * 资源扫描：启动页与状态栏共用的「发现」层。
 *
 * 只做**发现**（异步读盘、解析 settings、扫技能树与扩展目录），不碰渲染，
 * 也不持有**资源缓存**（那在 `resource-cache.ts`）。本文件里唯一的 Map 是
 * `wildcardCache`：把 settings 里的通配符编译成正则后记住，属于模式匹配的一部分，
 * 不是扫描结果缓存。
 */

import { readFile as readFileAsync, readdir, realpath, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { HOME } from "./path-text.ts";
import { resolveInstalledExtensionEntries } from "./pi-host.ts";
import { isEnabledByPatterns, pathKey } from "./resource-patterns.ts";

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
	raw: string | undefined;
	hasPackages: boolean;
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

/** 读取扫描用的路径配置，同时保留原始快照供 Pi 解析包过滤。 */
async function readResourceFile(file: string): Promise<ResourceSettings> {
	const raw = await readTextFile(file);
	const empty: ResourceSettings = { raw: undefined, hasPackages: false, skills: [], extensions: [] };
	if (raw === undefined) return empty;
	try {
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		const strings = (value: unknown): string[] =>
			Array.isArray(value)
				? value.filter((item): item is string => typeof item === "string")
				: [];
		return {
			raw,
			hasPackages: Array.isArray(parsed.packages) && parsed.packages.length > 0,
			skills: strings(parsed.skills),
			extensions: strings(parsed.extensions),
		};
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
async function parseSkill(file: string): Promise<{ name: string; modelInvocation: boolean }> {
	const content = (await readTextFile(file)) ?? "";

	const frontmatter = /^\s*---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
	const block = frontmatter?.[1] ?? "";
	const nameMatch = /^name\s*:\s*(.+?)\s*$/im.exec(block);
	const name = nameMatch ? unquote(nameMatch[1].trim()) : basename(dirname(file));
	const disabled =
		/^(?:disable-model-invocation|disableModelInvocation)\s*:\s*(?:true|yes|on)\s*$/im.test(
			block,
		);

	return { name, modelInvocation: !disabled };
}

async function collectSkills(cwd: string, settings: SettingsPair): Promise<SkillEntry[]> {
	const files = await collectSkillFiles(cwd, settings);
	const skills = await mapLimit(files, 8, async (file) => {
		const { name, modelInvocation } = await parseSkill(file);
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
		return { name, file, enabled: modelInvocation && userEnabled && projectEnabled };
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

/** Pi 给的是入口文件；本地扫描的展示单位是最具体扫描根下的直接子项。 */
function localExtensionPath(file: string, roots: readonly string[]): string {
	for (const root of roots) {
		const fromRoot = relative(root, file);
		if (!fromRoot) return file; // 显式配置的文件，即便叫 index.ts 也按文件名展示。
		if (isAbsolute(fromRoot) || fromRoot === ".." || fromRoot.startsWith(`..${sep}`)) continue;
		const [child, nested] = fromRoot.split(sep, 2);
		return nested === undefined ? file : join(root, child);
	}
	return file;
}

function extensionEntries(entries: Array<{ file: string; enabled: boolean }>): ExtensionEntry[] {
	const grouped = new Map<string, ExtensionEntry>();
	for (const { file, enabled } of entries) {
		const key = pathKey(file);
		const existing = grouped.get(key);
		if (existing) existing.enabled ||= enabled;
		else grouped.set(key, { file, name: basename(file), enabled });
	}
	return Array.from(grouped.values()).sort((a, b) => a.name.localeCompare(b.name));
}

async function collectExtensions(
	cwd: string,
	settings: SettingsPair,
	projectTrusted: boolean,
): Promise<ExtensionEntry[]> {
	const agent = agentDir();
	const projectDir = join(cwd, ".pi");
	const roots = [join(agent, "extensions"), ...resolveConfiguredPaths(settings.user.extensions, agent)];
	const projectPaths = projectTrusted ? settings.project.extensions : [];
	if (projectTrusted) roots.push(join(projectDir, "extensions"), ...resolveConfiguredPaths(projectPaths, projectDir));
	const uniqueRoots = uniquePaths(roots);

	if (settings.user.hasPackages || (projectTrusted && settings.project.hasPackages)) {
		const resolved = await resolveInstalledExtensionEntries({
			cwd, agentDir: agent, projectTrusted,
			settings: { user: settings.user.raw, project: settings.project.raw },
		});
		if (resolved !== undefined) {
			// 先认最具体的配置路径：显式文件可以位于自动发现的目录内。
			const displayRoots = uniqueRoots.slice().sort((a, b) => b.length - a.length);
			return extensionEntries(resolved.map(({ file, enabled, fromPackage }) => ({
				file: fromPackage ? file : localExtensionPath(file, displayRoots),
				enabled,
			})));
		}
	}

	// 各 root 并行扫（root 之间没有共享状态，只有各自的局部数组），并发同样设上限。
	const files: string[] = [];
	const perRoot = await mapLimit(uniqueRoots, 8, async (root) => {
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

	return extensionEntries(files.map((file) => {
		const name = basename(file);
		const userEnabled = isEnabledByPatterns(settings.user.extensions, file, agent, name, [name]);
		const projectEnabled = isEnabledByPatterns(projectPaths, file, projectDir, name, [name]);
		return { file, enabled: userEnabled && projectEnabled };
	}));
}


/** 收集启动页要展示的全部信息（并行扫描三个来源）。 */
export async function collectStartupData(cwd: string, projectTrusted: boolean): Promise<StartupData> {
	const settings = await readResourceSettings(cwd);
	const [context, skills, extensions] = await Promise.all([
		collectContextFiles(cwd),
		collectSkills(cwd, settings),
		collectExtensions(cwd, settings, projectTrusted),
	]);
	return { context, skills, extensions };
}

