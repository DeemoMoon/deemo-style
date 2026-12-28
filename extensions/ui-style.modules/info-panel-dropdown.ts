/**
 * 信息面板的下拉：**选项怎么算、过滤怎么算、最多显示几项**。
 *
 * 这里只有纯逻辑——不碰 `SelectList`、不碰组件状态。面板负责把结果喂给
 * `SelectList`、处理按键/鼠标、重绘；所以下拉的规则（模型项的上下文窗口与推理
 * 标记、思考档位按模型能力过滤、过滤时保住当前选中项、可见行数随终端收缩）
 * 可以单独测。
 *
 * 拆自 `info-panel.ts`（那里是 800 行的组件 + 二十多个私有字段）。
 */

import { fuzzyFilter } from "@earendil-works/pi-tui";
import { formatTokens } from "./text.ts";
import { supportedThinkingLevels } from "./levels.ts";
import type { SessionInfoView } from "./info-panel-view.ts";
import { DROPDOWN_MAX_VISIBLE } from "./info-panel-view.ts";
import { modelKey, type ModelLike } from "./model-selection.ts";

/** `SelectList` 吃的最小项形状（与 pi-tui 的 `SelectItem` 同构，但不必依赖它）。 */
interface DropdownItem {
	value: string;
	label: string;
	/** 右侧的灰色说明（provider / 上下文窗口 / 推理标记，或思考档位的中文名）。 */
	description?: string;
}

/** 思考档位的中文说明（模型/思考下拉用）。 */
const THINKING_NOTES: Readonly<Record<string, string>> = {
	off: "不思考",
	minimal: "最少",
	low: "低",
	medium: "中",
	high: "高",
	xhigh: "很高",
	max: "最大",
};

/**
 * 某个可编辑字段的全部选项。
 *
 * - `model`：可切换的模型列表，说明行是 `provider · 上下文窗口 · ⚡`；
 * - 其它（`thinking`）：当前模型**支持**的档位（按 pi 的能力过滤），说明是中文件名；
 * - `name` 不是下拉字段 → 空数组。
 */
export function dropdownItemsFor(view: SessionInfoView, field: string): DropdownItem[] {
	if (field === "model") {
		return view.models.map((model: ModelLike) => {
			const ctxWindow = model.contextWindow ? ` · ${formatTokens(model.contextWindow)}` : "";
			const reasoning = model.reasoning ? " · ⚡" : "";
			return {
				value: modelKey(model),
				label: model.id,
				description: `${model.provider}${ctxWindow}${reasoning}`,
			};
		});
	}
	if (field === "thinking") {
		return supportedThinkingLevels(view.model).map((level) => ({
			value: level,
			label: level,
			description: THINKING_NOTES[level] ?? "",
		}));
	}
	return [];
}

/**
 * 过滤词为空时原样返回；否则交给 pi-tui 的 `fuzzyFilter`（同一套打分与排序）。
 *
 * **无匹配时返回空数组**（不是回退到全量）：`SelectList` 会显示 No matching，
 * 若回退全量，Enter 会误切到当前高亮项。
 */
export function filterDropdownItems(all: readonly DropdownItem[], query: string): DropdownItem[] {
	if (!query) return [...all];
	return fuzzyFilter(
		[...all],
		query,
		(item: DropdownItem) => `${item.value} ${item.description ?? ""}`,
	);
}

/**
 * 过滤后把选中项落回**同名项**的位置（同名不在结果里就回到第 0 项）。
 * 返回 -1 表示没有可选中项（空结果）。
 */
export function preservedIndex(items: readonly DropdownItem[], previousValue: string | undefined): number {
	if (items.length === 0) return -1;
	if (previousValue === undefined) return 0;
	const index = items.findIndex((item) => item.value === previousValue);
	return index >= 0 ? index : 0;
}

/**
 * 下拉可见行数：默认最多 `DROPDOWN_MAX_VISIBLE`，但终端不够高时跟着缩，
 * 至少 3 行（再少就选不动了）。
 */
export function dropdownCapacity(terminalRows: number): number {
	return Math.max(3, Math.min(DROPDOWN_MAX_VISIBLE, terminalRows - 16));
}