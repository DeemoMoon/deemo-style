## Agent skills

### Issue tracker

Issues 与 spec 存放在 `.scratch/<feature>/` 下的 markdown 文件里；该目录只放进行中功能，功能落地后清理已完结的 spec/issues（历史见 git 提交记录）。见 `docs/agents/issue-tracker.md`。

### Triage labels

五个默认 triage 角色，标签字符串与角色名同名，记录为 issue 文件里的 `Status:` 行。见 `docs/agents/triage-labels.md`。

### Domain docs

单上下文布局：根目录 `GLOSSARY.md` + `docs/adr/`。见 `docs/agents/domain.md`。

## 检查

`bash tests/run.sh`（静态检查 + tsc + 全量用例）。若报「找不到 pi 包」，按脚本头部注释设 `PI_PACKAGE_DIR` / `PI_DEPS_DIR`。
