/**
 * 信息面板的鼠标分类：把一次鼠标事件 + 当前布局，翻译成"该做什么"。
 *
 * 这里只有**坐标与判定**，不做任何副作用——滚动、收下拉、展开下拉、改名、快切、
 * 转发给下拉列表，都由面板执行。这么拆的原因很直接：面板的鼠标处理里最容易出错的
 * 就是坐标换算（顶边框 +1、`framePanel` 的 "│ " 两列、下拉自身的内边距、箭头区按
 * 可见宽度算），而它以前只能靠"构造真组件 + 发鼠标事件"间接验证。
 *
 * 拆自 `info-panel.ts`（那里是 900 行的组件）。
 */

import { visibleWidth } from "@earendil-works/pi-tui";
import type { EditableField } from "./info-panel-view.ts";
import { ARROW_LEFT, ARROW_ZONE, DROPDOWN_PAD } from "./info-panel-view.ts";
import { FRAME_EXTRA, ROW_PREFIX_WIDTH } from "./panel-chrome.ts";

/** 鼠标事件里本模块用到的字段（与 pi-tui 的 `TuiMouseEvent` 同构）。 */
export interface PanelMouseEventLike {
	type?: string;
	button?: string;
	x: number;
	y: number;
	clickCount?: number;
	wheelDelta?: number;
}

/** 一行内容里的可命中区域（就是面板 rebuild() 填的 `hits`）。 */
export interface MouseHitCell {
	field?: EditableField;
	/** `‹ ›` 箭头在该行里的起始列（相对 row.text）。 */
	arrowsCol?: number;
	/** 值在该行里的起始列。 */
	valueCol?: number;
}

export interface PanelMouseLayout {
	/** 内容可视行数（`panelViewport` 的结果）。 */
	viewport: number;
	/** 当前滚动位置。 */
	top: number;
	/** 内容总行数。 */
	rowCount: number;
	/** 面板宽度（`row.text` 的基准，不含外框）。 */
	width: number;
	hits: readonly MouseHitCell[];
	/** 下拉占的行区间 `[start, end)`；未打开时 undefined。 */
	dropdown?: { start: number; end: number };
}

export type PanelMouseAction =
	| { kind: "scroll"; delta: number }
	| {
			/** 转发给下拉列表（x/y/width/height 已换算成列表自己的坐标）。 */
			kind: "dropdown-forward";
			point: { x: number; y: number; width: number; height: number };
	  }
	| { kind: "dropdown-close" }
	| { kind: "handled" }
	/** 行命中了但那一行不可编辑（与 `"none"` 的区别：pi 会收到 `handled: false`）。 */
	| { kind: "handled-false" }
	| { kind: "none" }
	| { kind: "arrow"; field: EditableField; direction: number }
	| { kind: "open-dropdown"; field: EditableField }
	| { kind: "focus"; field: EditableField }
	| { kind: "rename"; selectAll: boolean; offset: number };

/** 下拉列表自己的内容宽度（内容区 = inner − 左右内边距 − 两边边框）。 */
export function dropdownInnerWidth(inner: number): number {
	return Math.max(1, inner - DROPDOWN_PAD * 2 - 2);
}

/**
 * 分类一次鼠标事件。`"none"` 表示面板不认这个事件（交还 pi），
 * `"handled"` 表示认且无需副作用（或副作用已由调用方完成），`"handled-false"`
 * 对应 pi 的 `{ handled: false }`（点在不可编辑行上）。
 */
export function classifyPanelMouse(
	event: PanelMouseEventLike,
	layout: PanelMouseLayout,
): PanelMouseAction {
	const wheel = event.type === "wheel";
	const result = { y: event.y, x: event.x };

	// ---- ① 下拉区域优先：滚轮/点击都先给列表，免得滚到外层面板 ----
	if (layout.dropdown !== undefined) {
		const dropdownTop = layout.dropdown.start - layout.top + 1; // +1 = 顶边框
		const dropdownHeight = layout.dropdown.end - layout.dropdown.start;
		if (result.y >= dropdownTop && result.y < dropdownTop + dropdownHeight) {
			return {
				kind: "dropdown-forward",
				point: {
					// event.x 是相对面板**整行**的坐标：扣掉 framePanel 的 "│ " 两列，
					// 再扣下拉行自己的内边距 + 边框（DROPDOWN_PAD + 2）。
					x: Math.max(0, event.x - ROW_PREFIX_WIDTH - DROPDOWN_PAD - 2),
					y: event.y - dropdownTop - 1, // -1 = 下拉自己的顶边
					width: dropdownInnerWidth(layout.width - FRAME_EXTRA),
					height: dropdownHeight,
				},
			};
		}
		if (wheel) return { kind: "scroll", delta: event.wheelDelta ?? 0 };
		if (event.type === "press") return { kind: "dropdown-close" };
		return { kind: "handled" };
	}

	// ---- ② 滚轮只滚面板 ----
	if (wheel) return { kind: "scroll", delta: event.wheelDelta ?? 0 };
	if (event.type !== "press" && event.type !== "click") return { kind: "none" };
	if (event.button !== "left") return { kind: "none" };

	// ---- ③ 标题/底边框不是内容行；overlay 整行坐标转内容行 ----
	if (event.y < 1 || event.y > layout.viewport) return { kind: "none" };
	const bodyRow = event.y - 1 + layout.top;
	if (bodyRow < 0 || bodyRow >= layout.rowCount) return { kind: "none" };
	const hit = layout.hits[bodyRow];
	if (hit === undefined) return { kind: "none" };

	// ---- ④ 箭头区 `‹ ›`：按"被点的那一行"切换，不按当前焦点行 ----
	if (hit.field !== undefined && hit.arrowsCol !== undefined) {
		const arrowsCol = hit.arrowsCol + ROW_PREFIX_WIDTH;
		if (event.x >= arrowsCol) {
			const offset = event.x - arrowsCol;
			const zoneWidth = visibleWidth(ARROW_ZONE);
			if (offset < zoneWidth) {
				return {
					kind: "arrow",
					field: hit.field,
					direction: offset < visibleWidth(ARROW_LEFT) ? -1 : 1,
				};
			}
		}
	}

	// ---- ⑤ 非可编辑行：交还 pi，但声明「认过这个坐标」 ----
	if (hit.field === undefined) return { kind: "handled-false" };

	const field = hit.field;
	const valueCol = (hit.valueCol ?? 0) + ROW_PREFIX_WIDTH;
	const onValue = event.x >= valueCol;
	const doubleClick = (event.clickCount ?? 1) >= 2;

	// 点模型 / 思考的值 → 直接展开下拉（点箭头仍是快切，上面已处理）
	if (field !== "name" && onValue) return { kind: "open-dropdown", field };

	// 双击（或单击值）会话名 → 直接改名
	if (field === "name" && (doubleClick || onValue)) {
		return { kind: "rename", selectAll: doubleClick, offset: event.x - valueCol };
	}

	// 其余点击：聚焦（是否真的换了行由调用方判断，它要清 message）
	return { kind: "focus", field };
}