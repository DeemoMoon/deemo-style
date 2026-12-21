/**
 * 资源缓存：启动页扫描结果按 cwd 与项目可信状态做 LRU + in-flight 去重。
 */

import { collectStartupData } from "./resource-scan.ts";
import type { StartupData } from "./resource-scan.ts";
import { pathKey } from "./resource-patterns.ts";
import { lruGet, lruSet } from "./text.ts";


/**
 * 扫描结果缓存。
 *
 * `/new`、`/fork`、`/resume` 都会触发 session_start，而 cwd 通常不变——
 * 之前每次都把技能树、扩展目录、各级父目录重新 stat 一遍（几十次 syscall）。
 * 按 cwd 与项目可信状态缓存，`/reload` 时清空（那时可能装了新技能/扩展）。
 */
const dataCache = new Map<string, StartupData>();
const DEFAULT_PROJECT_TRUSTED = true;
/** 同一个启动页缓存键只保留一次在途扫描。 */
const dataPromiseCache = new Map<string, Promise<StartupData>>();

function startupCacheKey(cwd: string, projectTrusted: boolean): string {
	return `${Number(projectTrusted)}:${pathKey(cwd)}`;
}

/**
 * 缓存感知的启动页数据：命中就用缓存，否则扫一次并回填。`force` 可强制重扫。
 */
export async function getStartupData(
	cwd: string,
	options: {
		/** 强制重扫，不读缓存。 */
		force?: boolean;
		/** Pi 当前会话的项目可信状态，限制项目扩展发现。 */
		projectTrusted?: boolean;
		/**
		 * 扫描实现（默认 `collectStartupData`）。显式传入是为了**能测**
		 * 「扫一次失败不污染缓存、下次会重试」：真实扫描对 fs 错误是全容忍的，
		 * 否则那段 catch 分支在测试里永远走不到。
		 */
		scan?: (cwd: string, projectTrusted: boolean) => Promise<StartupData>;
	} = {},
): Promise<StartupData> {
	const projectTrusted = options.projectTrusted ?? DEFAULT_PROJECT_TRUSTED;
	const key = startupCacheKey(cwd, projectTrusted);
	if (options.force !== true) {
		const cached = lruGet(dataCache, key);
		if (cached) return cached;
		const pending = dataPromiseCache.get(key);
		if (pending) return pending;
	}

	const scan = options.scan ?? collectStartupData;
	const promise = scan(cwd, projectTrusted);
	dataPromiseCache.set(key, promise);
	promise.then(
		(data) => {
			// 已被更新的一次强制扫描取代时，不要把旧结果写回缓存。
			if (dataPromiseCache.get(key) !== promise) return;
			dataPromiseCache.delete(key);
			// cwd 通常只有一个；留几条足够覆盖 /cd 来回切，避免 Map 无上限。
			lruSet(dataCache, key, data, 3);
		},
		() => {
			if (dataPromiseCache.get(key) === promise) dataPromiseCache.delete(key);
		},
	);
	return promise;
}

/** 读缓存里的启动页数据（不发新扫描）；没有就返回 undefined。 */
export function cachedStartupData(cwd: string, projectTrusted = DEFAULT_PROJECT_TRUSTED): StartupData | undefined {
	return lruGet(dataCache, startupCacheKey(cwd, projectTrusted));
}

/** `/reload` 时丢掉缓存（技能/扩展清单可能变了）。 */
export function clearStartupCache(): void {
	dataCache.clear();
	dataPromiseCache.clear();
}
