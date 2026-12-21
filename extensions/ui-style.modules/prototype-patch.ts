/**
 * 补丁槽位接缝：所有「猴子补丁」共用的**保存原值 → 打补丁 → 所有权校验恢复**。
 *
 * 这里住三种槽位，语义同一套（幂等 / 只恢复仍归我们所有的 / 任何 return 路径都清账）：
 *
 *   1. 对象字段槽（`patchPrototypeSlots`）：原型方法与共享对象上的函数，例如
 *      `AssistantMessageComponent.prototype.render`、`theme.selectList.selectedText`。
 *   2. Map 条目槽（`patchMapSlots`）：主题的 `fgAnsi` / `bgAnsi` token。
 *
 * 为什么单独成模块：这套骨架原本在四个模块里各抄一遍（哨兵语义还各不相同），
 * 后来统一到 `theme.ts`（配色文件）里，机制和配色无关、也和 `lifecycle.ts` 的
 * 时序无关，于是补丁的「回滚知识」分散在三处。搬到此处后 `theme.ts` 只管 token。
 *
 * 生命周期（加载打、session_start 重打、session_shutdown 恢复）仍在
 * `lifecycle.ts` 的 `withPrototypePatch` 里。
 */

/** 槽位目标：原型对象或共享对象。内部按 Record 访问。 */
type SlotTarget = object;

const slotKey = (prefix: string, name: string): string => `${prefix}:${name}`;
const originalKey = (prefix: string, name: string): string => `${prefix}:original:${name}`;
const patchedKey = (prefix: string, name: string): string => `${prefix}:patched:${name}`;

/**
 * 替换目标对象上的若干字段/方法。
 *
 * - 幂等：已持有全部槽位且 impl 是同一批引用时是 no-op；
 * - 接管：/reload 带来新闭包时先完全恢复再重装，新旧闭包不会混在同一对象上；
 * - 原值记在 `prefix:original:name`，所以调用方可以随时用 `prototypeOriginal`
 *   取到「真正属于 pi 的那一个」，而不是上一次的补丁。
 */
export function patchPrototypeSlots<P extends SlotTarget>(
	proto: P,
	prefix: string,
	impls: Partial<Record<keyof P, unknown>>,
): void {
	const record = proto as unknown as Record<string, unknown>;
	const allOwned = Object.keys(impls).every(
		(name) => record[slotKey(prefix, name)] === true &&
			record[name] === record[patchedKey(prefix, name)],
	);
	// 同一批 impl 已安装才是 no-op。新模块 /reload 时会带一批新闭包：即使旧模块
	// 的槽位还在也要接管，否则旧模块的 unpatch 会把新补丁一起摘掉。
	const sameImpls = Object.entries(impls).every(([name, impl]) => record[name] === impl);
	if (allOwned && sameImpls) return;
	// 先完全恢复（不重打的话新旧闭包会混在同一对象上，互相吃掉对方的状态）
	unpatchPrototypeSlots(proto, prefix, Object.keys(impls) as (keyof P & string)[]);
	for (const [name, impl] of Object.entries(impls)) {
		record[originalKey(prefix, name)] = proto[name as keyof P];
		record[name] = impl;
		record[patchedKey(prefix, name)] = impl;
		record[slotKey(prefix, name)] = true;
	}
}

/** 恢复槽位（只动仍归我们所有的）；返回是否收回过至少一个槽位。 */
export function unpatchPrototypeSlots<P extends SlotTarget>(
	proto: P,
	prefix: string,
	names: readonly (keyof P & string)[],
): boolean {
	const record = proto as unknown as Record<string, unknown>;
	let restored = false;
	for (const name of names) {
		const patched = record[patchedKey(prefix, name)];
		const owns = patched !== undefined && record[name] === patched;
		if (owns) {
			const original = record[originalKey(prefix, name)];
			if (original === undefined) delete record[name];
			else record[name] = original;
			restored = true;
		}
		delete record[originalKey(prefix, name)];
		delete record[patchedKey(prefix, name)];
		delete record[slotKey(prefix, name)];
	}
	return restored;
}

/**
 * 取“真正属于 pi 的原方法/原函数”：如果槽位上还留着上一个模块实例打补丁前保存的
 * original，就用它，而不是当前对象上的 patched 函数（否则会套一层旧闭包）。
 */
export function prototypeOriginal<P extends SlotTarget, K extends keyof P & string>(
	proto: P,
	prefix: string,
	name: K,
): P[K] {
	const record = proto as unknown as Record<string, unknown>;
	const original = record[originalKey(prefix, name)];
	return (original !== undefined ? original : proto[name]) as P[K];
}

/**
 * Map 条目槽位。
 *
 * 主题的 token 存在 `Map<string, string>` 里，选不出「对象字段」那种记账位置——
 * 往 Map 里塞 `prefix:original:xxx` 会被 pi 当成 token 读出来，所以原值记在
 * 模块级 WeakMap（map → key → 槽位），Map 本身只留真正的 token。
 */
interface MapSlot {
	/** 我们写进去的值；当前值与它不等即视为失权。 */
	patched: string;
	/** 打补丁前的值（undefined 表示原本没有这一条，恢复时删除）。 */
	original: string | undefined;
}

const mapSlots = new WeakMap<Map<string, string>, Map<string, MapSlot>>();

/**
 * 写入若干 Map 条目（幂等）。
 *
 * 失权（有人改写过）后重新接管时，`original` 记的是**当时表里的值**，而不是最初
 * 那个 —— 与原型槽位同规则：记账认「谁持有」，不认「最初是谁」。
 */
export function patchMapSlots(map: Map<string, string>, entries: Readonly<Record<string, string>>): void {
	let slots = mapSlots.get(map);
	for (const [key, value] of Object.entries(entries)) {
		const slot = slots?.get(key);
		const owns = slot !== undefined && map.get(key) === slot.patched;
		if (owns && slot.patched === value) continue;
		const original = owns ? slot.original : map.has(key) ? map.get(key) : undefined;
		if (slots === undefined) {
			slots = new Map();
			mapSlots.set(map, slots);
		}
		slots.set(key, { patched: value, original });
		map.set(key, value);
	}
}

/**
 * 恢复 Map 条目（只动仍归我们所有的）。不传 `keys` 就恢复这张表上的全部槽位。
 * 返回是否收回过至少一条。
 */
export function unpatchMapSlots(map: Map<string, string>, keys?: readonly string[]): boolean {
	const slots = mapSlots.get(map);
	if (slots === undefined) return false;
	let restored = false;
	for (const key of keys ?? [...slots.keys()]) {
		const slot = slots.get(key);
		if (slot === undefined) continue;
		if (map.get(key) === slot.patched) {
			if (slot.original === undefined) map.delete(key);
			else map.set(key, slot.original);
			restored = true;
		}
		slots.delete(key);
	}
	if (slots.size === 0) mapSlots.delete(map);
	return restored;
}