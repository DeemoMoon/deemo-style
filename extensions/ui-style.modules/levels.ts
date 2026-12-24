/**
 * 思考档位（共享层）
 *
 * 之前这套东西在状态栏和信息面板各写了一份，顺序/过滤规则还漂过。统一到这里：
 * 档位顺序与模型能力过滤只有一份。
 *
 * 档位**文字不上色**（状态栏、信息面板都走各自的 text 色）。唯一的档位配色是
 * **输入框圆角边框**（见 `thinkingBorderRgb()`）：off 用终端默认色，其余档用
 * 思考档位专用三色（青 / 黄 / 红，见 theme.ts 的 `THINKING_BORDER_*`），不再跟
 * pi 的 7 档 ramp 走，也不与上下文/速度的状态三色共用常量。
 */

import { THINKING_BORDER_CYAN, THINKING_BORDER_RED, THINKING_BORDER_YELLOW } from "./theme.ts";
import type { Rgb } from "./theme.ts";

/** 从低到高的全部档位（pi 的定义顺序）。 */
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

type ThinkingLevelName = (typeof THINKING_LEVELS)[number];

/**
 * 思考档位 → 输入框边框色（思考档位专用三色，四档映射）：
 *
 *   off                → undefined（用终端/主题的默认边框色）
 *   minimal / low      → 青 `rgb(99,187,208)`
 *   medium / high      → 黄 `rgb(227,179,65)`
 *   xhigh / max        → 红 `rgb(240,63,36)`
 *
 * 未知档位也返回 undefined（退回默认边框色），避免把脏数据画成某个等级。
 */
export function thinkingBorderRgb(level: string | undefined): Rgb | undefined {
	switch (level) {
		case "minimal":
		case "low":
			return THINKING_BORDER_CYAN;
		case "medium":
		case "high":
			return THINKING_BORDER_YELLOW;
		case "xhigh":
		case "max":
			return THINKING_BORDER_RED;
		default:
			return undefined;
	}
}

/** 模型能力的形状（只要有这两个字段就够判档位）。 */
interface ThinkingModelLike {
	reasoning?: boolean;
	thinkingLevelMap?: Record<string, unknown> | null;
}

/**
 * 模型支持的思考档位（与 pi-ai 的 `getSupportedThinkingLevels` 同一规则）：
 * 非推理模型只有 off；`thinkingLevelMap[level] === null` 表示不支持；
 * xhigh / max 必须显式映射才可用。
 *
 * ⚠ 这是**规则副本**：`pi-coding-agent` 的入口没有导出 `getSupportedThinkingLevels`
 * （扩展 API 只有 get/setThinkingLevel，没有"可用档位列表"），扩展里也不该去
 * 依赖 pi-ai 的内部子路径，所以这里抄一份。
 * 对照版本：**pi-ai 1.11.0** 的 `dist/models.js` 的 `getSupportedThinkingLevels()`
 * （`clampThinkingLevel()` 在同一个文件里；已核对两者逻辑完全一致）。副本仍需保留：
 * 扩展入口未导出 `getSupportedThinkingLevels`。升级 pi 时如果档位列表行为变了，先看这里。
 */
export function supportedThinkingLevels(model: ThinkingModelLike | undefined): ThinkingLevelName[] {
	if (!model?.reasoning) return ["off"];
	return THINKING_LEVELS.filter((level) => {
		const mapped = model.thinkingLevelMap?.[level];
		if (mapped === null) return false;
		if (level === "xhigh" || level === "max") return mapped !== undefined;
		return true;
	});
}
