#!/usr/bin/env bash
# 把仓库里的 ui-style 扩展同步到本机 pi 的扩展目录。
# 仅用于「复制部署」方式：若 settings.json 的 extensions 已直接指向仓库源码，
# 不要再用本脚本（否则旧部署目录会被自动发现，造成两份实例同时加载）。
#
#   部署目录（<agent>/extensions/deemo-style）是**产物**，改动一律先回仓库。
#   仓库 → 部署是单向的；这个脚本只负责下行。
#
#   仓库源码：extensions/ui-style.ts + extensions/ui-style.modules/*.ts
#   部署布局：<agent>/extensions/deemo-style/index.ts
#             <agent>/extensions/deemo-style/ui-style.modules/*.ts
#   这样 pi 只通过 extensions/<目录>/index.ts 发现一个扩展，目录内其它模块
#   不会被误认成第二个扩展。
#
# 用法：
#   bash scripts/sync-to-live.sh                  # 默认 dry-run，只报告差异
#   bash scripts/sync-to-live.sh --apply          # 真正同步（先备份线上）
#   bash scripts/sync-to-live.sh --apply --force  # 线上无改动也强制覆盖
#
# 安全措施：
#   1. 默认 dry-run：不写文件，退出码 0=一致 / 2=有差异
#   2. 线上与仓库不一致时先打包到 backups/
#   3. 同步后逐文件 cmp 校验
#   4. 写 .deployed-from-ui-style（commit + 时间 + md5）
#   5. 迁移时清掉旧的平铺部署（extensions/ui-style.ts、extensions/ui-style.modules/）
#
# 注意：tests/ 不参与部署（它是仓库里的测试，不是运行时文件）。

set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
agent="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
extensions_dir="$agent/extensions"
deploy_name="deemo-style"
deploy_dir="$extensions_dir/$deploy_name"
module_dir="ui-style.modules"
marker="$deploy_dir/.deployed-from-ui-style"
backup_dir="$repo/backups"

apply=0
force=0
for arg in "$@"; do
	case "$arg" in
		--apply) apply=1 ;;
		--force) force=1 ;;
		--dry-run) apply=0 ;;
		-h|--help) sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
		*) echo "未知参数：$arg（可用：--apply / --force / --dry-run）" >&2; exit 64 ;;
	esac
done

if [ ! -f "$repo/extensions/ui-style.ts" ]; then
	echo "仓库里没找到 extensions/ui-style.ts，检查路径：$repo" >&2
	exit 1
fi

src_files=(ui-style.ts)
dst_files=("$deploy_name/index.ts")
while IFS= read -r f; do
	name="$(basename "$f")"
	src_files+=("$module_dir/$name")
	dst_files+=("$deploy_name/$module_dir/$name")
done < <(find "$repo/extensions/$module_dir" -maxdepth 1 -name '*.ts' -type f | sort)

commit="$(git -C "$repo" rev-parse --short HEAD 2>/dev/null || echo unknown)"
dirty=""
if ! git -C "$repo" diff --quiet HEAD -- extensions 2>/dev/null; then
	dirty=" (工作区 extensions/ 有未提交改动)"
fi

echo "仓库: $repo @ $commit$dirty"
echo "线上: $deploy_dir"
echo

drift=()
for i in "${!src_files[@]}"; do
	src="$repo/extensions/${src_files[$i]}"
	dst="$extensions_dir/${dst_files[$i]}"
	if [ ! -f "$dst" ]; then
		drift+=("${dst_files[$i]} (线上缺失)")
	elif ! cmp -s "$src" "$dst"; then
		lines="$(diff "$dst" "$src" 2>/dev/null | grep -c '^[<>]' || true)"
		drift+=("${dst_files[$i]} (${lines:-?} 行差异)")
	fi
done

# 部署目录里的多余文件（模块目录内 + 顶层）
if [ -d "$deploy_dir" ]; then
	while IFS= read -r dst; do
		rel="${dst#"$extensions_dir/"}"
		expected=0
		for want in "${dst_files[@]}"; do [ "$rel" = "$want" ] && expected=1; done
		[ "$expected" -eq 0 ] && drift+=("$rel (线上多余，同步时删除)")
	done < <(find "$deploy_dir/$module_dir" -type f 2>/dev/null | sort)
	while IFS= read -r dst; do
		rel="${dst#"$extensions_dir/"}"
		base="${dst#"$deploy_dir/"}"
		case "$base" in
			index.ts|.deployed-from-ui-style|"$module_dir") ;;
			*) drift+=("$rel (线上多余，同步时删除)") ;;
		esac
	done < <(find "$deploy_dir" -mindepth 1 -maxdepth 1 2>/dev/null | sort)
fi

# 旧的平铺部署：升级到单目录布局时一起清理
for legacy in ui-style.ts ui-style.modules .deployed-from-ui-style; do
	if [ -e "$extensions_dir/$legacy" ]; then
		drift+=("$legacy (旧平铺部署，同步时删除)")
	fi
done

if [ "${#drift[@]}" -eq 0 ] && [ "$force" -eq 0 ]; then
	echo "✅ 线上与仓库一致，无需同步"
	exit 0
fi

if [ "$apply" -eq 0 ]; then
	echo "⚠️  发现 ${#drift[@]} 处差异（dry-run，未写入）："
	printf '   - %s\n' "${drift[@]}"
	echo
	echo "要真正同步：bash scripts/sync-to-live.sh --apply"
	exit 2
fi

mkdir -p "$backup_dir"
stamp="$(date +%Y%m%d-%H%M%S)"
backup="$backup_dir/ui-style.live-$stamp.tgz"
backup_paths=()
[ -e "$deploy_dir" ] && backup_paths+=("$deploy_name")
[ -e "$extensions_dir/ui-style.ts" ] && backup_paths+=("ui-style.ts")
[ -e "$extensions_dir/ui-style.modules" ] && backup_paths+=("ui-style.modules")
[ -e "$extensions_dir/.deployed-from-ui-style" ] && backup_paths+=(".deployed-from-ui-style")
if [ "${#backup_paths[@]}" -gt 0 ]; then
	tar -czf "$backup" -C "$extensions_dir" "${backup_paths[@]}" 2>/dev/null || true
	echo "已备份线上 → $backup"
fi

# backups/ 不进版本控制，避免无限增长：只保留最近 N 份（默认 20，可用
# UI_STYLE_BACKUPS_KEEP 覆盖）。按 mtime 倒序，删掉第 N+1 份及更旧的。
keep="${UI_STYLE_BACKUPS_KEEP:-20}"
if ls -1t "$backup_dir"/ui-style.live-*.tgz >/dev/null 2>&1; then
	ls -1t "$backup_dir"/ui-style.live-*.tgz | tail -n +$((keep + 1)) | while IFS= read -r old; do
		rm -f -- "$old"
	done
fi

rm -rf "$deploy_dir"
mkdir -p "$deploy_dir/$module_dir"
cp "$repo/extensions/ui-style.ts" "$deploy_dir/index.ts"
for i in "${!src_files[@]}"; do
	[ "${src_files[$i]}" = "ui-style.ts" ] && continue
	cp "$repo/extensions/${src_files[$i]}" "$extensions_dir/${dst_files[$i]}"
done
# 清理旧的平铺部署，避免 pi 同时发现两个扩展
rm -rf "$extensions_dir/ui-style.ts" "$extensions_dir/ui-style.modules" "$extensions_dir/.deployed-from-ui-style"

fail=0
for i in "${!src_files[@]}"; do
	if ! cmp -s "$repo/extensions/${src_files[$i]}" "$extensions_dir/${dst_files[$i]}"; then
		echo "❌ 校验失败：${dst_files[$i]}" >&2
		fail=1
	fi
done
if [ "$fail" -ne 0 ]; then
	echo "同步后校验失败，可用备份回滚：$backup" >&2
	exit 1
fi

{
	echo "from=$repo"
	echo "commit=$commit"
	echo "synced_at=$(date -Iseconds)"
	for i in "${!dst_files[@]}"; do
		rel="${dst_files[$i]#$deploy_name/}"
		printf '%s  %s\n' "$(md5sum "$extensions_dir/${dst_files[$i]}" | cut -d' ' -f1)" "$rel"
	done
} > "$marker"

echo "✅ 已同步 ${#src_files[@]} 个文件到 $deploy_dir 并校验通过；标记写入 $marker"
echo "   在 pi 里执行 /reload 生效。"
echo "（如果同时还用 pi install 装了这个包，记得二选一，别同时启用）"
