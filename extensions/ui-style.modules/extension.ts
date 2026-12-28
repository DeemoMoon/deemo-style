/**
 * ui-style —— pi 界面样式自定义（合并版入口）
 *
 * 一个扩展收纳整套 UI 定制，按分区放在 ./ui-style.modules/ 下；顶部 theme.ts 的
 * FEATURES 开关可单独启停每个功能块（比 settings.json 按文件排除更细）。
 * 模块职责以 ui-style.modules/README.md 的模块表为准：共享层 19 个平级模块，
 * 其余功能模块覆盖助手/用户消息、工具与子代理块、圆角输入框与信息条/状态栏、
 * 会话信息面板（alt+i）、上下文面板（/context）、资源面板（alt+r）、历史问答视图
 * （alt+h / /history）、启动页、命令菜单中文描述与兼容性自检（alt+c）。
 *
 * 各面板统一视觉：Nerd Font 图标 + 着色工具名 + ⎿ 连接的折叠预览（用户配置的展开键）、
 * 无状态背景色、块左边缘与助手图标同列（0）。仅显示层，不影响会话内容。
 *
 * 块计时（重要，勿改回定时器方案）：思考块、工具面板、`!` 内联命令共用
 * 一套 BlockClock——只存 startedAt/endedAt，耗时在每次 render 时现算，块本身
 * 不持有任何 setInterval。驱动它的是 pi 本来就在跑的帧：agent 运行期间
 * working spinner（80ms）、统一节拍 tick（ANIMATION_TICK_MS）、bash 有输出时 pi 推送的
 * partial result、`!` 命令自带 loader 的动画帧。早期版本用 100ms 定时器调
 * invalidate() 刷数字，代价是每次都要 updateDisplay() 重建组件树 +
 * requestRender 全量重渲染整个 transcript（pi 的 ScrollView 无视口裁剪），
 * 长会话下明显卡顿；且 pi 在 agent_start / agent_end / renderCurrentSessionState
 * 处只清 pendingTools、不再回调 renderResult，定时器永远等不到 stopTimer，
 * 越用越卡。
 *
 * 计时口径（各块一致）：从块出现算到结束。工具块从参数开始流式就计时——
 * read/write/edit 的真实执行只有几毫秒到几十毫秒（实测 2~60ms），远小于一帧
 * （pi 渲染节流 16ms），若只在执行阶段计时，根本来不及上屏，只会在结束时
 * 突然蹦出一个 "17ms"。代价是 write/edit 大文件时耗时会包含模型生成参数的
 * 时间。历史块没有本地时间戳（思考块用 unknown、工具块用持久化的
 * toolResult.durationMs），仍然显示或干脆不显示，不会伪造 0.0s；<1s 的
 * 耗时用毫秒（一位小数会把 17ms 显示成 0.0s）。
 *
 * 加载：在 settings.json 的 extensions 里直接指向仓库入口 extensions/ui-style.ts，
 * 或用 scripts/sync-to-live.sh 复制部署为 <agent-dir>/extensions/deemo-style/index.ts
 * （实现都在 ui-style.modules/ 下，那个目录没有 index.ts/package.json，不会被当成
 * 第二个扩展加载），然后 /reload 或重启 pi。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { FEATURES } from "./theme.ts";
import { buildHostCapabilityPlan } from "./pi-host.ts";
import { resetContextUsageCache } from "./text.ts";
import { withPrototypePatch } from "./lifecycle.ts";
import {
	patchAssistantMessageStyle,
	unpatchAssistantMessageStyle,
} from "./assistant.ts";
import { resetThinkingTimings } from "./thinking-preview.ts";
import { registerToolRenderers } from "./panels.ts";
import { captureOverlayUi, observeResultOverlayTui } from "./result-overlay.ts";
import { registerSubagentPanel } from "./subagent-panel.ts";
import {
	patchSummaryBlocks,
	resetCompactionTiming,
	setupCompactionIndicator,
	unpatchSummaryBlocks,
} from "./summary-blocks.ts";
import {
	patchSkillBanner,
	resetSkillDescriptionCache,
	unpatchSkillBanner,
} from "./skill-banner.ts";
import { patchBashExec, unpatchBashExec } from "./bash-exec.ts";
import {
	patchUserMessagePad,
	setupMarkdownTransforms,
	unpatchUserMessagePad,
} from "./user-message.ts";
import { setupRoundedEditor } from "./editor.ts";
import { setupThemePalette } from "./theme-palette.ts";
import { setupInfoBar } from "./infobar.ts";
import { openFilePicker, setupFilePicker } from "./file-picker.ts";
import { openModelPicker } from "./model-picker.ts";
import { openThinkingPicker } from "./thinking-picker.ts";
import { setupStatusline } from "./statusline.ts";
import { setupStartupHeader } from "./startup.ts";
import { setupJumpToReplyStart } from "./reading.ts";
import { setupSessionInfoPanel } from "./info-panel.ts";
import { setupResourcesPanel } from "./resources-panel.ts";
import { setupContextPanel } from "./context-panel.ts";
import { setupHistoryPanel } from "./history-panel.ts";
import { setupCommandLabels } from "./command-labels.ts";
import { openCompatPanel } from "./compat-check.ts";

export default function (pi: ExtensionAPI): void {
	const capabilityPlan = buildHostCapabilityPlan(FEATURES, pi).features;
	// 只清「跨 feature 共享」的会话级缓存（上下文占用投影）。其余缓存各有归属：
	// 思考计时/行号与压缩记录由各自 patch 的 shutdown 回调清（withPrototypePatch），
	// 用户消息 padding 缓存在 unpatch 时换新 WeakMap；内容寻址的（色条/扫光/补丁槽）
	// 与 WeakMap（messages/entry）本身不会跨会话错配，不需要集中清。
	pi.on("session_shutdown", () => resetContextUsageCache());
	if (capabilityPlan.assistantStyle?.install === true) {
		withPrototypePatch(
			pi,
			patchAssistantMessageStyle,
			unpatchAssistantMessageStyle,
			resetThinkingTimings,
		);
	}
	// 技能描述按 location 缓存：会话结束清掉，免得换了技能文件还读旧值。
	if (capabilityPlan.skillBanner?.install === true) {
		withPrototypePatch(
			pi,
			patchSkillBanner,
			unpatchSkillBanner,
			resetSkillDescriptionCache,
		);
	}
	if (capabilityPlan.bashExecBox?.install === true) withPrototypePatch(pi, patchBashExec, unpatchBashExec);

	if (FEATURES.toolPanels || FEATURES.subagentPanel) captureOverlayUi(pi);
	if (FEATURES.toolPanels) registerToolRenderers(pi);
	if (FEATURES.subagentPanel) registerSubagentPanel(pi);
	if (capabilityPlan.summaryBlocks?.install === true) {
		// 原型补丁（两个摘要块）+ 压缩中指示（事件驱动）；resetCompactionTiming 清掉
		// 跨会话残留的耗时记录。
		withPrototypePatch(pi, patchSummaryBlocks, unpatchSummaryBlocks, resetCompactionTiming);
		setupCompactionIndicator(pi);
	}
	if (FEATURES.themePalette) setupThemePalette(pi);
	if (capabilityPlan.userMessage?.install === true) {
		withPrototypePatch(pi, patchUserMessagePad, unpatchUserMessagePad);
	}
	if (FEATURES.userMessage || FEATURES.headingRewrite || FEATURES.themePalette) {
		setupMarkdownTransforms(pi, { userMessage: capabilityPlan.userMessage?.install === true });
	}
	if (capabilityPlan.roundedEditor?.install === true) setupRoundedEditor(pi);
	const observeTui = FEATURES.toolPanels ? observeResultOverlayTui : undefined;
	if (FEATURES.infoBar) {
		setupInfoBar(pi, observeTui, (ctx) => { void openFilePicker(ctx); });
	}
	setupFilePicker(pi);
	if (FEATURES.statusline) {
		setupStatusline(pi, observeTui, (ctx, anchor) => { void openModelPicker(pi, ctx, anchor); }, (ctx, anchor) => { void openThinkingPicker(pi, ctx, anchor); });
	}
	if (capabilityPlan.startupHeader?.install === true) setupStartupHeader(pi);
	if (FEATURES.jumpToReplyStart && capabilityPlan.assistantStyle?.install === true) setupJumpToReplyStart(pi);
	if (FEATURES.sessionInfoPanel) setupSessionInfoPanel(pi);
	if (FEATURES.resourcesPanel) setupResourcesPanel(pi);
	if (FEATURES.contextPanel) setupContextPanel(pi);
	if (FEATURES.historyPanel) setupHistoryPanel(pi);
	if (FEATURES.commandLabels) setupCommandLabels(pi);
	if (FEATURES.compatCheck) {
		pi.registerShortcut("alt+c", {
			description: "ui-style 兼容性自检",
			handler: async (ctx) => {
				await openCompatPanel(pi, ctx);
			},
		});
	}
}
