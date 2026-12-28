/** 选择弹窗唯一的宿主挂载点。互斥、入口重按和弹窗外点击共用同一份实例登记。 */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Component, OverlayOptions, TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import { readTerminalSize, type TerminalSize } from "./panel-chrome.ts";
import { isModelChangePending, notifyModelChangeBlocked, runModelChange } from "./model-selection.ts";
import { watchOutsideLeftClick } from "./picker-mouse.ts";

type PickerKind = "model" | "thinking" | "file";
type PickerView = Component & { close(): void; dispose(): void };
interface PickerSession {
	kind: PickerKind;
	close: () => void;
	outsidePending: boolean;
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

let active: PickerSession | undefined;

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

/** 当前是否已有该类选择弹窗挂载（用于区分「同入口重按关闭」与「新入口检查」）。 */
export function isPickerOpen(kind: PickerKind): boolean {
	return active?.kind === kind;
}

export async function togglePicker(
	ctx: ExtensionContext,
	kind: PickerKind,
	create: (opts: { theme: Theme; cols: number; rows: number; size: () => TerminalSize; lifecycle: PickerLifecycle }) => {
		view: PickerView;
		layout: OverlayOptions;
	},
): Promise<void> {
	if (ctx.mode !== "tui") return;
	const previous = active;
	const sameEntry = previous?.kind === kind;
	// 模型切换在途时只挡模型/思考入口；同一入口仍可关闭，文件选择始终可用。
	if (kind !== "file" && !sameEntry && isModelChangePending(ctx)) {
		notifyModelChangeBlocked(ctx, "pending");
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
			const initialSize = readTerminalSize(tui);
			let viewClosed = false;
			let viewDisposed = false;
			const wasReset = () => viewDisposed && !viewClosed;
			const { view, layout: placement } = create({
				theme,
				cols: initialSize.cols,
				rows: initialSize.rows,
				size: () => readTerminalSize(tui),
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
					runModelChange: (choose) => runModelChange(ctx, choose, { wasReset }),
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
