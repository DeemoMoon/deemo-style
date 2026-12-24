#!/usr/bin/env bash
# 检查「仓库」与「部署目录」是否一致。
#
#   bash scripts/check-drift.sh      # 一致 → exit 0；不一致 → exit 1 并列出差异
#
# 复用 scripts/sync-to-live.sh --dry-run 做实际比对（同一份模块清单、多余文件
# 扫描与旧平铺残留检查），这里只做退出码映射：
#   一致 0 → 0；有差异 2 → 1；其它非零退出码原样返回。
# 只读，不写任何文件。

set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

rc=0
if bash "$repo/scripts/sync-to-live.sh" --dry-run; then
	rc=0
else
	rc=$?
fi

case "$rc" in
	0) exit 0 ;;
	2) exit 1 ;;
	*) exit "$rc" ;;
esac
