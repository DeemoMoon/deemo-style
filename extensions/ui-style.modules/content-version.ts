/**
 * 内容版本号（缓存键用，纯逻辑 + 一个有界 LRU 缓存）
 *
 * 用于"必须失效"的缓存键位置（子代理块签名 / 子代理结论 / 摘要块）：同一段文本恒为
 * 同一个 id，内容变了（**含任意位置的等长改写**）必为不同 id。相册指纹（只看首/中/尾
 * 窗口）做不到这点，会在采样窗口外撞车 → 命中旧行 / 冻屏。
 *
 * 设计取舍（R1/R2/R3）：
 *   - 键 = `长度:内容哈希`（FNV-1a + djb2 两个 32 位混成 ~64 位）。**不存全文**，所以内存
 *     占用小且与文本长度基本无关（只有短 key），不会因为"把整段摘要/结论当 key 存着"
 *     而阻止垃圾回收（R3）。
 *   - 查询是 O(1)：对短 key 做 Map.get，不依赖"字符串对象跨帧是同一个"这种脆弱假设
 *     （R2）。计算 hash 是 O(n)，但只有摘要/结论这类**并非每帧高频**的位点在用
 *     （活的高频路径走 `childActivityVersion` 的结构比对，不算 hash）。
 *   - 用 **LRU 逐条淘汰**（命中挪到队尾，超容量删最旧一条），而不是"超限整表清空"。
 *     整表清空会让同一文本在压力下每帧换新号 → 下游 cacheKey 永不命中 → 每帧重渲染
 *     的性能悬崖（R1）。LRU 在工作集不超容量时完全稳定；即便超了，被淘汰文本重新查询
 *     会拿到新号 → 只会**更保守**（多失效一次），绝不会漏失效。
 *
 * 哈希碰撞 ~2^-64：极端情况下同一视图的旧/新文本可能撞号而漏一次失效，概率可忽略
 * （远低于旧的 72 字符采样指纹）。
 */

/** 进程内单调内容版本号：textVersion 与 activity 版本共用一个自增源。 */
let nextContentVersion = 0;

/** 取下一个内容版本号（全局唯一、只增不减）。 */
export function newContentVersion(): number {
	nextContentVersion += 1;
	return nextContentVersion;
}

/** LRU 容量（条目数；每个 key 很短，几十字节级）。 */
const TEXT_VERSION_MAX_ENTRIES = 512;

/** key → 版本号。Map 的插入顺序即 LRU 顺序（命中时删再插 == 挪到队尾）。 */
const textVersions = new Map<string, number>();

/** 两个 32 位哈希拼成 ~64 位的内容指纹（不分配正文，只回一个短字符串）。 */
function contentHash(text: string): string {
	let h1 = 0x811c9dc5; // FNV-1a offset basis
	let h2 = 5381; // djb2
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		h1 ^= c;
		h1 = Math.imul(h1, 0x01000193);
		h2 = (Math.imul(h2, 33) + c) | 0;
	}
	return `${(h1 >>> 0).toString(36)}.${(h2 >>> 0).toString(36)}`;
}

/**
 * 文本的版本号：同一文本恒为同号，内容变了（含任意位置等长改写）必换号。
 *
 * 详见本文件顶部注释（R1/R2/R3 的设计取舍）。
 */
export function textVersion(text: string): number {
	const key = `${text.length}:${contentHash(text)}`;
	const cached = textVersions.get(key);
	if (cached !== undefined) {
		// LRU：命中后挪到队尾（最近使用）。
		textVersions.delete(key);
		textVersions.set(key, cached);
		return cached;
	}
	const version = newContentVersion();
	if (textVersions.size >= TEXT_VERSION_MAX_ENTRIES) {
		const oldest = textVersions.keys().next().value;
		if (oldest !== undefined) textVersions.delete(oldest);
	}
	textVersions.set(key, version);
	return version;
}
