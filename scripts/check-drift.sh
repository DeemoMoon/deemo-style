#!/usr/bin/env bash
# 检查「仓库」与「部署目录」是否一致。
#
#   bash scripts/check-drift.sh      # 一致 → exit 0；不一致 → exit 1 并列出差异
#
# 部署布局：<agent>/extensions/deemo-style/index.ts
#           <agent>/extensions/deemo-style/ui-style.modules/*.ts
# 只读，不写任何文件。

set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
agent="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
extensions_dir="$agent/extensions"
deploy_name="deemo-style"
deploy_dir="$extensions_dir/$deploy_name"
module_dir="ui-style.modules"

if [ ! -d "$deploy_dir" ]; then
	echo "部署目录不存在：$deploy_dir" >&2
	exit 1
fi

drift=0
src_files=(ui-style.ts)
dst_files=("$deploy_name/index.ts")
while IFS= read -r f; do
	name="$(basename "$f")"
	src_files+=("$module_dir/$name")
	dst_files+=("$deploy_name/$module_dir/$name")
done < <(find "$repo/extensions/$module_dir" -maxdepth 1 -name '*.ts' -type f | sort)

declare -A expected=()
for i in "${!src_files[@]}"; do
	rel="${dst_files[$i]}"
	expected["$rel"]=1
	src="$repo/extensions/${src_files[$i]}"
	dst="$extensions_dir/$rel"
	if [ ! -f "$dst" ]; then
		echo "缺失: $rel（线上没有）"
		drift=1
	elif ! cmp -s "$src" "$dst"; then
		lines="$(diff "$dst" "$src" 2>/dev/null | grep -c '^[<>]' || true)"
		echo "不一致: $rel（${lines:-?} 行）"
		drift=1
	fi
done

# 模块目录内的多余文件
while IFS= read -r dst; do
	rel="${dst#"$extensions_dir/"}"
	[ -n "${expected[$rel]:-}" ] && continue
	echo "线上多余: $rel"
	drift=1
done < <(find "$deploy_dir/$module_dir" -type f 2>/dev/null | sort)

# 部署目录顶层的多余文件（忽略 marker）
while IFS= read -r dst; do
	rel="${dst#"$extensions_dir/"}"
	base="${dst#"$deploy_dir/"}"
	case "$base" in
		index.ts|.deployed-from-ui-style|"$module_dir") continue ;;
	esac
	echo "线上多余: $rel"
	drift=1
done < <(find "$deploy_dir" -mindepth 1 -maxdepth 1 2>/dev/null | sort)

# 旧平铺部署残留（会与单目录入口重复加载）
for legacy in ui-style.ts ui-style.modules .deployed-from-ui-style; do
	if [ -e "$extensions_dir/$legacy" ]; then
		echo "旧平铺部署残留: $legacy"
		drift=1
	fi
done

if [ "$drift" -eq 0 ]; then
	echo "✅ 仓库与部署目录一致（$deploy_dir）"
	exit 0
fi

echo
echo "线上是部署产物，改动请先回仓库，再 bash scripts/sync-to-live.sh --apply" >&2
exit 1
