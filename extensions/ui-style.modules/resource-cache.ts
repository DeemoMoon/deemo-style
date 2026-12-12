/**
 * 资源缓存：按 cwd 缓存扫描结果，并提供两个对外数据源。
 *
 * 缓存策略全在这里（真 LRU + in-flight 去重），扫描在 `resource-scan.ts`，
 * 渲染在 `startup-view.ts`。MCP 不缓存：`/mcp` 的启停会直接写回文件。
 */

import { collectMcpServers, collectStartupData, pathKey } from "./resource-scan.ts";
import type { StartupData } from "./resource-scan.ts";


/**
 * 扫描结果缓存。
 *
 * `/new`、`/fork`、`/resume` 都会触发 session_start，而 cwd 通常不变——
 * 之前每次都把技能树、扩展目录、各级父目录重新 stat 一遍（几十次 syscall）。
 * 按 cwd 缓存，`/reload` 时清空（那时可能装了新技能/扩展）。
 */
const dataCache = new Map<string, StartupData>();
/** 正在扫描中的 Promise：启动页与信息面板同时打开时只扫一次。 */
const dataPromiseCache = new Map<string, Promise<StartupData>>();

/**
 * 缓存感知的启动页数据：命中就用缓存，否则扫一次并回填（面板的「加载」区也走这里）。
 * `force` 用于面板按 `r` 时真正重扫（否则 dataCache 会一直返回旧技能/扩展清单）。
 */
export async function getStartupData(
	cwd: string,
	options: {
		/** 强制重扫（面板按 `r` 时用），不读缓存。 */
		force?: boolean;
		/**
		 * 扫描实现（默认 `collectStartupData`）。显式传入是为了**能测**
		 * 「扫一次失败不污染缓存、下次会重试」：真实扫描对 fs 错误是全容忍的，
		 * 否则那段 catch 分支在测试里永远走不到。
		 */
		scan?: (cwd: string) => Promise<StartupData>;
	} = {},
): Promise<StartupData> {
	const key = pathKey(cwd);
	if (options.force !== true) {
		const cached = dataCache.get(key);
		if (cached) {
			// 真 LRU：命中后挪到队尾，避免正在用的 cwd 反被当成“最早插入”淘汰。
			dataCache.delete(key);
			dataCache.set(key, cached);
			return cached;
		}
		const pending = dataPromiseCache.get(key);
		if (pending) return pending;
	}

	const scan = options.scan ?? collectStartupData;
	const promise = scan(cwd);
	dataPromiseCache.set(key, promise);
	promise.then(
		(data) => {
			// 已被更新的一次扫描（例如面板按 r 的 force）取代时，不要把旧结果写回缓存。
			if (dataPromiseCache.get(key) !== promise) return;
			dataPromiseCache.delete(key);
			dataCache.set(key, data);
			// cwd 通常只有一个；留几条足够覆盖 /cd 来回切，避免 Map 无上限。
			if (dataCache.size > 3) {
				const oldest = dataCache.keys().next().value;
				if (oldest !== undefined) dataCache.delete(oldest);
			}
		},
		() => {
			if (dataPromiseCache.get(key) === promise) dataPromiseCache.delete(key);
		},
	);
	return promise;
}

/** 一条技能的「展示态」清单：名字 + 是否启用 + 描述体量（复用启动页按 cwd 的扫描缓存）。 */
export interface SkillDisplayEntry {
	name: string;
	enabled: boolean;
	/** frontmatter 里 description 的字符数；资源面板显示「启用」技能的体量用。 */
	descriptionChars: number;
}

/**
 * 状态栏第二行「技能三态」用（原第三行已并入第二行）：拿到当前 cwd 下所有技能及启用状态。
 *
 * 与启动页/信息面板共用 `getStartupData` 的按 cwd 缓存，不会重复扫描；
 * 是否「完全加载」不在这里判定——那是会话级信息，由调用方从分支消息里的
 * `<skill>` 块解析（见 skill-status.ts）。
 */
export async function collectSkillEntries(cwd: string): Promise<SkillDisplayEntry[]> {
	const data = await getStartupData(cwd);
	return data.skills.map((skill) => ({
		name: skill.name,
		enabled: skill.enabled,
		descriptionChars: skill.descriptionChars,
	}));
}

/** 信息面板「加载」区要的名单：当前会话已启用的技能 / 扩展 / MCP 名字。 */
export interface SessionResources {
	skills: string[];
	extensions: string[];
	mcp: string[];
}

/**
 * 技能/扩展复用启动页那份按 cwd 的扫描缓存；MCP 每次现读两份 mcp.json——
 * `/mcp` 的启停开关会直接写回文件，不等 /reload。`extensionMcp` 是调用方
 * 从 `pi.getMcpServers()` 取的扩展注册名单，去重后并入。
 */
export async function collectSessionResources(
	cwd: string,
	extensionMcp: readonly string[] = [],
	options: { force?: boolean } = {},
): Promise<SessionResources> {
	const [data, mcp] = await Promise.all([
		getStartupData(cwd, { force: options.force === true }),
		collectMcpServers(cwd),
	]);
	const enabledNames = (entries: ReadonlyArray<{ name: string; enabled: boolean }>): string[] =>
		entries.filter((entry) => entry.enabled).map((entry) => entry.name);
	// 用 Set 去重：数组长名单上 includes 是 O(n²)，且扩展注册的名字可能重复。
	const mcpNames = new Set(enabledNames(mcp));
	for (const name of extensionMcp) mcpNames.add(name);
	return {
		skills: enabledNames(data.skills),
		extensions: enabledNames(data.extensions),
		mcp: [...mcpNames],
	};
}

/** 读缓存里的启动页数据（不发新扫描）；没有就返回 undefined。 */
export function cachedStartupData(cwd: string): StartupData | undefined {
	return dataCache.get(pathKey(cwd));
}

/** `/reload` 时丢掉缓存（技能/扩展清单可能变了）。 */
export function clearStartupCache(): void {
	dataCache.clear();
	dataPromiseCache.clear();
}
