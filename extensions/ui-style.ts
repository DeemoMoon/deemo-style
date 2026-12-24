/**
 * ⚠️ 唯一真源是仓库里的 extensions/ui-style.ts（连同 ./ui-style.modules/）。
 *
 * 加载方式（三种只选一种，不要同时启用多份实例）：
 *   1. 在 ~/.pi/agent/settings.json 的 extensions 数组里直接写本文件的绝对路径
 *      （改完代码只需在 pi 里 /reload，无需复制文件）；
 *   2. `pi install` 安装本包；
 *   3. 用 `bash scripts/sync-to-live.sh --apply` 复制部署到
 *      ~/.pi/agent/extensions/deemo-style/index.ts（部署副本会被下次同步整体覆盖）。
 */
/**
 * ui-style —— pi 界面样式自定义（入口）
 *
 * 实现在同目录的 ./ui-style.modules/ 下（完整模块表见 ui-style.modules/README.md）：
 *   共享层 19 个平级模块（无 barrel，直接 import）：ansi.ts、motion.ts、theme.ts、
 *   theme-palette.ts、block-clock.ts、block-header.ts、tool-target.ts、text-preview.ts、
 *   connector-text.ts、text-selection.ts、text.ts、content-version.ts、content-window.ts、tail.ts、
 *   path-text.ts、prototype-patch.ts、compaction-state.ts、pi-shapes.ts、pi-host.ts；
 *   其余为功能模块（assistant / user-message / panels / editor / infobar / statusline /
 *   info-panel / context-panel / resources-panel / history-panel / startup / compat-check
 *   等），extension.ts 默认导出并按 FEATURES 注册一切。
 *
 * ui-style.modules/ 里没有 index.ts / package.json，pi 的扩展发现不会把
 * 它当成第二个扩展加载（只认 extensions/*.ts 与 extensions/<dir>/index.ts）。
 *
 * 仓库入口；加载本文件后 /reload 或重启 pi 生效。
 */
export { default } from "./ui-style.modules/extension.ts";
