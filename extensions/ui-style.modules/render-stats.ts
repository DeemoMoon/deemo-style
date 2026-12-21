/**
 * 助手消息的渲染行数统计：`reading.ts` 跳回回复开头时读它。
 *
 * 数据由协作的两半填写：`updateContent` 的补丁记时间戳、`render` 的补丁记这一帧
 * 的行数；这里只放记账本身（有界、按「时间戳 + 仲裁序号」取最新）。
 *
 * 拆自 `assistant.ts`（1,000 行的补丁模块），因为**读者在别的模块**。
 */

/** 记账只需要组件上的这两个字段（不依赖完整的运行时原型形状）。 */
export interface RenderedLineSource {
	/** 扩展在 `updateContent` 里记下的数字时间戳。 */
	__piAssistantStyleTimestamp?: number;
	/** pi 组件自己的时间戳：历史条目是 ISO 字符串，流式期间是 undefined。 */
	timestamp?: unknown;
}

/**
 * 每条助手消息的行数（键 = 消息时间戳），用于"整轮结束后跳回回复开头"的判断。
 *
 * 这里必须按消息区分，不能只记"最近一次渲染"：pi 的 ScrollView 每帧会重渲染
 * 整个 transcript，最后一次渲染的可能是历史消息（`/tree` 切分支、滚回旧消息、
 * 多窗口复用组件实例时都会发生），拿它的行数去决定要不要跳，会误跳。
 */
const renderedLinesByMessage = new Map<number, number>();
/** 同毫秒内多条消息的仲裁序号（timestamp 相同时按它取最新）。 */
let renderedLinesSeq = 0;
const renderedSeqByMessage = new Map<number, number>();
/** 最近一次记录的 (时间戳, 行数)：agent_settled 跳回时用身份而不是"时间戳最新"。 */
let lastRecorded: { timestamp: number; lines: number } | undefined;

export function recordRenderedLines(timestamp: number, lines: number): void {
	if (!Number.isFinite(timestamp)) return;
	renderedLinesByMessage.set(timestamp, lines);
	renderedSeqByMessage.set(timestamp, ++renderedLinesSeq);
	lastRecorded = { timestamp, lines };
	// 只留最近的若干条：会话很长时不至于无限增长
	if (renderedLinesByMessage.size > 200) {
		// Map 保持插入序：直接取第一个键就是最早的一条，避免每帧展开 200 元素数组。
		const oldest = renderedLinesByMessage.keys().next().value;
		if (oldest !== undefined) {
			renderedLinesByMessage.delete(oldest);
			renderedSeqByMessage.delete(oldest);
		}
	}
}

/**
 * 组件用于行数记录的 key。
 *
 * 流式组件没有构造时 timestamp（pi 传的是 undefined），但 updateContent 里的
 * pi-ai message.timestamp 一定是数字；历史组件构造时拿到的是会话条目的 ISO
 * 字符串，直接 Number.isFinite 会被丢掉。优先用 message 上的数字时间戳。
 */
export function renderedLinesKey(instance: RenderedLineSource): number {
	const fromMessage = instance.__piAssistantStyleTimestamp;
	if (typeof fromMessage === "number" && Number.isFinite(fromMessage)) return fromMessage;

	const raw = instance.timestamp as unknown;
	if (typeof raw === "number" && Number.isFinite(raw)) return raw;
	if (typeof raw === "string") {
		const parsed = Date.parse(raw);
		if (Number.isFinite(parsed)) return parsed;
	}
	return 0;
}

/**
 * 跳回回复开头用的行数：优先取**最新渲染的那条**消息（agent_settled 时它就是
 * 刚结束的回复，避免 `/tree` 切分支后历史消息的"时间戳最新"记录误伤）；
 * 同毫秒撞 timestamp 时按仲裁序号取最新，都没有记录时为 0。
 */
export function lastAssistantRenderLines(): number {
	if (lastRecorded !== undefined && renderedLinesByMessage.has(lastRecorded.timestamp)) {
		return lastRecorded.lines;
	}
	let newest = 0;
	let bestSeq = -1;
	let lines = 0;
	for (const [timestamp, count] of renderedLinesByMessage) {
		const seq = renderedSeqByMessage.get(timestamp) ?? 0;
		if (timestamp > newest || (timestamp === newest && seq > bestSeq)) {
			newest = timestamp;
			bestSeq = seq;
			lines = count;
		}
	}
	return lines;
}

/** 指定消息（时间戳 key）的行数；没记录返回 undefined。 */
export function renderLinesFor(timestamp: number): number | undefined {
	return renderedLinesByMessage.get(timestamp);
}

/** 清空记录（切换会话时调用，避免跨会话串味）。 */
export function resetRenderedLines(): void {
	renderedLinesByMessage.clear();
	renderedSeqByMessage.clear();
	lastRecorded = undefined;
}

