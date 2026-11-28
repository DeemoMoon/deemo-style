/**
 * 原型补丁的生命周期：加载时打一次，session_start 重打，session_shutdown 恢复。
 *
 * 以前 extension.ts 和 editor.ts 各写一份；editor 的 Loader 补丁也要遵守同一套
 * 时序（先恢复旧闭包，再给新会话打补丁），集中到这里避免两边漂移。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export function withPrototypePatch(
	pi: ExtensionAPI,
	patch: () => void,
	unpatch: () => void,
	onShutdown?: () => void,
): void {
	// 工厂期就要上补丁（助手消息补丁必须最先，保证后续渲染走新逻辑）。
	patch();
	pi.on("session_start", () => {
		patch();
	});
	pi.on("session_shutdown", () => {
		unpatch();
		onShutdown?.();
	});
}
