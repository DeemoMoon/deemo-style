# 统一块内容窗口第一批

Status: done
Owner: agent

## Scope

共享窗口、内置/注册/未知工具、思考块、压缩与分支摘要、技能横幅；不触及子代理窗口及 `!`/`!!` 命令框。

## Checklist

- [x] 新增 `content-window.ts`，按 visual rows 计算隐藏数。
- [x] 工具 target 从标题移到 `⎿` 内容首部，统一运行/完成窗口。
- [x] 思考、摘要、技能接入共享窗口。
- [x] 更新压缩统计、技能 token 标题。
- [x] 更新测试与模块文档。
- [x] 更新根契约、词汇表、CHANGELOG。
- [x] 最终 smoke、提交并记录 hash。

## Verification

- `bash tests/run.sh`: 297 tests / 297 pass。
- `bash scripts/smoke.sh`: 通过（包安装、发现、真实加载链路）。

**Done:** 2026-12-15 · e7a5827
