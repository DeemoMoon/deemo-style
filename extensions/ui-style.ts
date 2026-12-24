/**
 * ⚠️ 真源在 ~/Pi开发/deemo-style/extensions/ui-style.ts
 *
 * ~/.pi/agent/extensions/deemo-style/index.ts 是 `bash scripts/sync-to-live.sh --apply`
 * 生成的**部署副本**：没有版本控制，会被下一次同步整体覆盖。
 * 要改代码请改仓库 → 跑 tests/run.sh → 提交 → 同步 → pi 里 /reload。
 */
/**
 * ui-style —— pi 界面样式自定义（入口）
 *
 * 实现在同目录的 ./ui-style.modules/ 下（完整模块表见 ui-style.modules/README.md）：
 *   共享层 18 个平级模块（无 barrel，直接 import）：ansi.ts、motion.ts、theme.ts、
 *   theme-palette.ts、block-clock.ts、block-header.ts、tool-target.ts、text-preview.ts、
 *   connector-text.ts、text.ts、content-version.ts、content-window.ts、tail.ts、
 *   path-text.ts、prototype-patch.ts、compaction-state.ts、pi-shapes.ts、pi-host.ts；
 *   其余为功能模块（assistant / user-message / panels / editor / infobar / statusline /
 *   info-panel / context-panel / resources-panel / history-panel / startup / compat-check
 *   等），extension.ts 默认导出并按 FEATURES 注册一切。
 *
 * ui-style.modules/ 里没有 index.ts / package.json，pi 的扩展发现不会把
 * 它当成第二个扩展加载（只认 extensions/*.ts 与 extensions/<dir>/index.ts）。
 *
 * 仓库入口；同步部署为 <agent-dir>/extensions/deemo-style/index.ts，然后 /reload 或重启 pi。
 */
export { default } from "./ui-style.modules/extension.ts";
