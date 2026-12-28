/**
 * 模型选择业务：模型形状 / 标识 / 清单来源，以及会话内模型变更的在途锁。
 *
 * 状态栏弹窗与 `alt+i` 面板共用这里的清单与并发锁：
 *   - 清单：`scopedModels` 优先 + `modelRegistry` 可用模型，校验最小形状并按
 *     `provider/id` 去重；两个入口都走 `modelsFromContext()`，不再各自合并；
 *   - 锁：同一会话同一时刻只允许一个 `pi.setModel`；拒绝/异常/迟到/reset 都会
 *     释放，且旧会话/旧重置的锁不会误锁新入口或误清新锁；
 *   - 检查：入口与提交统一用 `modelChangeBlock()` 判定「非空闲 / 模型变更中」；
 *   - 待收敛的 `modelOverride` 仍是各面板的本地渲染状态（见 ADR-0003），
 *     不放进这里：面板一关就没了，跨面板/跨会话没有意义。
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

/** 弹窗里用到的模型最小形状（避免依赖 pi-ai 的 Model 类型）。 */
export interface ModelLike {
	id: string;
	provider: string;
	contextWindow?: number;
	reasoning?: boolean;
	thinkingLevelMap?: Record<string, unknown> | null;
}

/** 模型的稳定标识（provider/id），用于比较"是不是同一个模型"。 */
export function modelKey(model: ModelLike | undefined): string {
	return model ? `${model.provider}/${model.id}` : "";
}

/** 合并可切换模型清单：scoped 优先，其次注册表可用模型，按 provider/id 去重。 */
export function mergePickerModels(
	scopedModels: readonly { model: unknown }[] | undefined,
	availableModels: readonly unknown[],
): ModelLike[] {
	const out: ModelLike[] = [];
	const seen = new Set<string>();
	const scoped = (scopedModels ?? []).map((entry) => entry?.model as ModelLike | undefined);
	for (const candidate of [...scoped, ...(availableModels as ModelLike[])]) {
		if (!candidate || typeof candidate.id !== "string" || typeof candidate.provider !== "string") continue;
		const key = modelKey(candidate);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(candidate);
	}
	return out;
}

/** 模型清单来源需要的最小上下文形状（不把整份 ExtensionContext 绑进纯逻辑）。 */
export interface ModelSourceContext {
	scopedModels?: readonly { model: unknown }[] | null;
	modelRegistry?: { getAvailable?: () => readonly unknown[] | undefined } | null;
}

/** 从上下文取统一模型清单：两个入口（状态栏模型弹窗与 alt+i）共用。 */
export function modelsFromContext(ctx: ModelSourceContext): ModelLike[] {
	let available: readonly unknown[] = [];
	try {
		available = ctx.modelRegistry?.getAvailable?.() ?? [];
	} catch {
		// 模型注册表不可用时按空清单处理（面板显示空列表 / 无可用模型）。
	}
	return mergePickerModels(ctx.scopedModels ?? undefined, available);
}

export type ModelChangeBlock = "generating" | "pending";

/** 提示文案的唯一出处；状态栏通知与 alt+i 底边框共用。 */
export function modelChangeBlockMessage(block: ModelChangeBlock): string {
	return block === "pending" ? "模型切换中，请稍后重试" : "正在生成，等这一轮结束再切换";
}

/** 把阻止原因提示给用户（状态栏入口用）；通知失败不能影响弹窗入口的可用性。 */
export function notifyModelChangeBlocked(ctx: ExtensionContext, block: ModelChangeBlock): void {
	try {
		ctx.ui?.notify?.(modelChangeBlockMessage(block));
	} catch {
		// 提示失败不影响入口。
	}
}

interface PendingModelChange {
	/** 会话锁：只按当前 sessionManager 与 getSessionId() 比较。 */
	manager: unknown;
	id: unknown;
	/** 宿主重置只 dispose 不结算 custom；此时旧请求不能再锁住重开/新会话。 */
	wasReset: () => boolean;
}

let pendingModelChange: PendingModelChange | undefined;

/** 同一会话是否有在途模型变更；没有 pending 时不访问 sessionManager。 */
export function isModelChangePending(ctx: ExtensionContext): boolean {
	const pending = pendingModelChange;
	if (!pending) return false;
	const manager = ctx.sessionManager;
	if (pending.wasReset() || pending.manager !== manager || pending.id !== manager.getSessionId()) {
		// 上一个会话/已重置宿主遗留的请求不能锁住新入口；旧 promise 结算时按 entry 身份判断，不会误清新锁。
		pendingModelChange = undefined;
		return false;
	}
	return true;
}

/** 入口与提交共用的阻止判定。 */
export function modelChangeBlock(ctx: ExtensionContext): ModelChangeBlock | undefined {
	if (isModelChangePending(ctx)) return "pending";
	if (!ctx.isIdle()) return "generating";
	return undefined;
}

export interface RunModelChangeOptions {
	/** 宿主重置当前弹窗（只 dispose、不 close）后旧锁失效。 */
	wasReset?: () => boolean;
}

/**
 * 所有 `pi.setModel` 路径的唯一 runner：
 *   - 非空闲或同一会话已有在途变更时，不执行 choose，返回 false；
 *   - 成功 / 返回 false / 抛异常都按本次 entry 释放锁并透传结果；
 *   - 旧会话迟到结算不会误清新会话的新锁。
 */
export async function runModelChange(
	ctx: ExtensionContext,
	choose: () => Promise<boolean>,
	options: RunModelChangeOptions = {},
): Promise<boolean> {
	if (isModelChangePending(ctx) || !ctx.isIdle()) return false;
	const manager = ctx.sessionManager;
	const entry: PendingModelChange = {
		manager,
		id: manager.getSessionId(),
		wasReset: options.wasReset ?? (() => false),
	};
	pendingModelChange = entry;
	try {
		return await choose();
	} finally {
		// 只在结算的仍是本次请求时释放；重置后新会话的新请求不能被旧请求清掉。
		if (pendingModelChange === entry) pendingModelChange = undefined;
	}
}
