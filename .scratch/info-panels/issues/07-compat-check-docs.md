# 07: 兼容性自检与文档收口

**What to build:** 兼容性自检清单补充本次依赖的 pi 内部能力（工具全量清单、系统提示选项、设置读取、MCP server 列表），README 的三面板表格与目录结构、模块说明、CHANGELOG 收口；跑全量检查。


Status: done
Category: enhancement
**Done:** 2026-12-12 · 见本次提交（补 getAllTools/getSettings/getSystemPromptOptions；README/modules/GLOSSARY/CHANGELOG 收口；223 用例全绿）

- [x] 自检清单逐条列出四项新依赖，缺失时能指出是哪一项
- [x] README 三面板表（键位 / 职责 / 口径）与目录结构、用例数一致
- [x] 模块说明与 CHANGELOG「未发布」同步；功能开关清单与代码一致
- [x] `bash tests/run.sh` 全绿（静态检查 + 类型检查 + 全量用例）
