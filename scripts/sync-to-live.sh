#!/usr/bin/env bash
# 把仓库里的 ui-style 扩展同步到本机 pi 的扩展目录。
#
#   部署目录（<agent>/extensions）是**产物**，改动一律先回仓库。
#   仓库 → 部署是单向的；这个脚本只负责下行。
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
#   4. 写 .deployed-from（commit + 时间 + md5）
#
# 注意：tests/ 不参与部署（它是仓库里的测试，不是运行时文件）。

set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
agent="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
target="$agent/extensions"
backup_dir="$repo/backups"
module_dir="ui-style.modules"

apply=0
force=0
for arg in "$@"; do
	case "$arg" in
		--apply) apply=1 ;;
		--force) force=1 ;;
		--dry-run) apply=0 ;;
		-h|--help) sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
		*) echo "未知参数：$arg（可用：--apply / --force / --dry-run）" >&2; exit 64 ;;
	esac
done

files=(ui-style.ts)
while IFS= read -r f; do
	files+=("$module_dir/$(basename "$f")")
done < <(find "$repo/extensions/$module_dir" -maxdepth 1 -name '*.ts' -type f | sort)

if [ ! -f "$repo/extensions/ui-style.ts" ]; then
	echo "仓库里没找到 extensions/ui-style.ts，检查路径：$repo" >&2
	exit 1
fi

commit="$(git -C "$repo" rev-parse --short HEAD 2>/dev/null || echo unknown)"
dirty=""
if ! git -C "$repo" diff --quiet HEAD -- extensions 2>/dev/null; then
	dirty=" (工作区 extensions/ 有未提交改动)"
fi

echo "仓库: $repo @ $commit$dirty"
echo "线上: $target"
echo

drift=()
for rel in "${files[@]}"; do
	src="$repo/extensions/$rel"
	dst="$target/$rel"
	if [ ! -f "$dst" ]; then
		drift+=("$rel (线上缺失)")
	elif ! cmp -s "$src" "$dst"; then
		# diff 发现差异时退出码是 1，配合 pipefail + set -e 会杀掉脚本
		lines="$(diff "$dst" "$src" 2>/dev/null | grep -c '^[<>]' || true)"
		drift+=("$rel (${lines:-?} 行差异)")
	fi
done
# 线上多出来的文件（旧版遗留的 tests/、.bak 之类）
while IFS= read -r dst; do
	rel="${dst#"$target"/}"
	case "$rel" in
		"$module_dir"/*) expected=0
			for want in "${files[@]}"; do [ "$rel" = "$want" ] && expected=1; done
			[ "$expected" -eq 0 ] && drift+=("$rel (线上多余，同步时删除)") ;;
	esac
done < <(find "$target/$module_dir" -type f 2>/dev/null | sort)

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
if [ -f "$target/ui-style.ts" ]; then
	tar -czf "$backup" -C "$target" ui-style.ts "$module_dir" 2>/dev/null || true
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

mkdir -p "$target"
cp "$repo/extensions/ui-style.ts" "$target/ui-style.ts"
rm -rf "$target/$module_dir"
mkdir -p "$target/$module_dir"
for rel in "${files[@]}"; do
	case "$rel" in
		ui-style.ts) continue ;;
		*) cp "$repo/extensions/$rel" "$target/$rel" ;;
	esac
done

fail=0
for rel in "${files[@]}"; do
	if ! cmp -s "$repo/extensions/$rel" "$target/$rel"; then
		echo "❌ 校验失败：$rel" >&2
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
	for rel in "${files[@]}"; do
		printf '%s  %s\n' "$(md5sum "$target/$rel" | cut -d' ' -f1)" "$rel"
	done
} > "$target/.deployed-from-ui-style"

echo "✅ 已同步 ${#files[@]} 个文件并校验通过；标记写入 $target/.deployed-from-ui-style"
echo "   在 pi 里执行 /reload 生效。"
echo "（如果同时还用 pi install 装了这个包，记得二选一，别同时启用）"
