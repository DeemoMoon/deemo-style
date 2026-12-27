/** 选择弹窗唯一的宿主挂载点。互斥、入口重按和弹窗外点击共用同一份实例登记。 */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Component, OverlayOptions, TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import { watchOutsideLeftClick } from "./picker-mouse.ts";

type PickerKind = "model" | "thinking" | "file";
type PickerView = Component & { close(): void; dispose(): void };
interface PickerSession {
	kind: PickerKind;
	close: () => void;
	outsidePending: boolean;
}

interface PickerSize {
	cols: number;
	rows: number;
}

/**
 * 交给宿主挂载的空壳：Pi 会为双击计数保留最后一次点击的组件，
 * dispose 后这里只留下置空的 view 字段，不牵连业务视图、回调或 ctx。
 */
class PickerViewShell implements Component {
	private view: PickerView | undefined;

	constructor(view: PickerView) {
		this.view = view;
	}

	render(width: number): readonly string[] {
		return this.view?.render(width) ?? [];
	}

	invalidate(): void {
		this.view?.invalidate();
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		return this.view?.handleMouse?.(event);
	}

	handleInput(data: string): void {
		this.view?.handleInput?.(data);
	}

	dispose(): void {
		const view = this.view;
		if (!view) return;
		this.view = undefined;
		view.dispose();
	}
}

interface SessionIdentity {
	manager: unknown;
	id: unknown;
}

interface PendingModelChange {
	/** 会话身份：同一会话共享，新会话/重置后不再沿用旧锁。 */
	session: SessionIdentity;
	/** 宿主重置只 dispose 不结算 custom；此时旧请求不能再锁住重开/新会话。 */
	wasReset: () => boolean;
}

let active: PickerSession | undefined;
let pendingModelChange: PendingModelChange | undefined;

function dimension(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.max(1, Math.trunc(value))
		: fallback;
}

/** 实时读取终端尺寸；缺失或非法值退回 80×24，供响应式弹窗布局每次读取。 */
function readSize(tui: { terminal?: { columns?: unknown; rows?: unknown } }): PickerSize {
	let columns: unknown;
	let rows: unknown;
	try {
		columns = tui.terminal?.columns;
		rows = tui.terminal?.rows;
	} catch {
		columns = undefined;
		rows = undefined;
	}
	return { cols: dimension(columns, 80), rows: dimension(rows, 24) };
}

function sessionIdentity(ctx: ExtensionContext): SessionIdentity {
	const manager = (ctx as { sessionManager?: { getSessionId?: () => unknown } }).sessionManager;
	if (!manager) return { manager: ctx, id: undefined };
	let id: unknown;
	try {
		id = typeof manager.getSessionId === "function" ? manager.getSessionId() : undefined;
	} catch {
		id = undefined;
	}
	return { manager, id };
}

function sameSession(a: SessionIdentity, b: SessionIdentity): boolean {
	return a.manager === b.manager && a.id === b.id;
}

function hasPendingModelChange(ctx: ExtensionContext): boolean {
	const pending = pendingModelChange;
	if (!pending) return false;
	if (!sameSession(pending.session, sessionIdentity(ctx)) || pending.wasReset()) {
		// 上一个会话/已重置宿主遗留的请求不能锁住新弹窗；旧 promise 结算时按 entry 身份判断，不会误清新锁。
		pendingModelChange = undefined;
		return false;
	}
	return true;
}

function notifyModelChanging(ctx: ExtensionContext): void {
	try {
		ctx.ui?.notify?.("模型切换中，请稍后重试");
	} catch {
		// 通知失败不能影响弹窗入口的可用性。
	}
}

function createModelChangeRunner(
	ctx: ExtensionContext,
	wasReset: () => boolean,
): (choose: () => Promise<boolean>) => Promise<boolean> {
	const session = sessionIdentity(ctx);
	return (choose) => {
		if (hasPendingModelChange(ctx)) return Promise.resolve(false);
		const entry: PendingModelChange = { session, wasReset };
		pendingModelChange = entry;
		let work: Promise<boolean>;
		try {
			work = Promise.resolve(choose());
		} catch (error) {
			work = Promise.reject(error);
		}
		return work.finally(() => {
			// 只在结算的仍是本次请求时释放；重置后新会话的新请求不能被旧请求清掉。
			if (pendingModelChange === entry) pendingModelChange = undefined;
		});
	};
}

/** 同一入口的 press 交给 Pi 合成 click，不能在按下时关、松手时又重开。 */
export function claimPickerPress(kind: PickerKind): void {
	if (active?.kind === kind) active.outsidePending = false;
}

interface PickerLifecycle {
	onClose: () => void;
	onDispose: () => void;
	requestRender: () => void;
	runModelChange: (choose: () => Promise<boolean>) => Promise<boolean>;
}

export async function togglePicker(
	ctx: ExtensionContext,
	kind: PickerKind,
	create: (opts: { theme: Theme; cols: number; rows: number; size: () => PickerSize; lifecycle: PickerLifecycle }) => {
		view: PickerView;
		layout: OverlayOptions;
	},
): Promise<void> {
	if (ctx.mode !== "tui") return;
	const previous = active;
	const sameEntry = previous?.kind === kind;
	// 模型切换在途时只挡模型/思考入口；同一入口仍可关闭，文件选择始终可用。
	if (kind !== "file" && !sameEntry && hasPendingModelChange(ctx)) {
		notifyModelChanging(ctx);
		return;
	}
	previous?.close();
	if (sameEntry) return;

	let layout: OverlayOptions = {};
	let stopWatch: (() => void) | undefined;
	const session: PickerSession = { kind, close: () => {}, outsidePending: false };
	const release = () => {
		if (active === session) active = undefined;
		stopWatch?.();
		stopWatch = undefined;
	};
	try {
		await ctx.ui.custom<void>((tui, theme, _kb, done) => {
			const initialSize = readSize(tui);
			let viewClosed = false;
			let viewDisposed = false;
			const wasReset = () => viewDisposed && !viewClosed;
			const { view, layout: placement } = create({
				theme,
				cols: initialSize.cols,
				rows: initialSize.rows,
				size: () => readSize(tui),
				lifecycle: {
					onClose: () => {
						viewClosed = true;
						done();
					},
					onDispose: () => {
						viewDisposed = true;
						release();
					},
					requestRender: () => tui.requestRender(),
					runModelChange: createModelChangeRunner(ctx, wasReset),
				},
			});
			layout = placement;
			session.close = () => view.close();
			active = session;
			return new PickerViewShell(view);
		}, {
			overlay: true,
			overlayOptions: () => layout,
			onHandle: (handle) => {
				if (active !== session) return;
				stopWatch = watchOutsideLeftClick({
					getRect: () => handle.getBounds?.(),
					onOutsideClick: () => {
						// stdin 观察器在 Pi 前执行。让本次原生 press 先认领入口，
						// 其余框外按下在本轮结束时关闭，兼容按下与松开分包到达。
						session.outsidePending = true;
						queueMicrotask(() => {
							if (active === session && session.outsidePending) session.close();
						});
					},
				});
			},
		});
	} finally {
		// Pi 重置 UI 时可能只调 dispose、不结算 custom；两个出口都必须能独立释放。
		release();
	}
}
