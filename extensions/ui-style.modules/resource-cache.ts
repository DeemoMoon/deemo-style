/**
 * 资源缓存：启动页扫描结果按 cwd 真 LRU + in-flight 去重；状态栏复用技能清单。
 */

import { collectStartupData, pathKey } from "./resource-scan.ts";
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
 * 缓存感知的启动页数据：命中就用缓存，否则扫一次并回填。`force` 可强制重扫。
 */
export async function getStartupData(
	cwd: string,
	options: {
		/** 强制重扫，不读缓存。 */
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
			// 已被更新的一次强制扫描取代时，不要把旧结果写回缓存。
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

/** 状态栏技能三态用：扫描到的名字和启用状态；已载由会话消息判断。 */
export async function collectSkillEntries(cwd: string): Promise<{ name: string; enabled: boolean }[]> {
	const data = await getStartupData(cwd);
	return data.skills.map(({ name, enabled }) => ({ name, enabled }));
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
