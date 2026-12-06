#!/usr/bin/env bash
# 跑 ui-style 的单测（静态检查 + 纯函数 + 行为）。
#
# 为什么要这么绕：扩展文件最终要在 <agent-dir>/extensions/ 下运行，而那里没有
# node_modules，core.ts 又依赖 @earendil-works/pi-tui。这里在临时目录里搭一个
# 只含符号链接的 node_modules（指向 pi 自带的包），把 extensions/ 与 tests/
# 拷进去再跑 node --test。
#
#   bash tests/run.sh
#
# 只读操作，不会改动 ~/.pi/agent 下的任何文件。

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(dirname "$here")"

find_pi_package() {
	if [ -n "${PI_PACKAGE_DIR:-}" ] && [ -d "$PI_PACKAGE_DIR" ]; then
		printf '%s\n' "$PI_PACKAGE_DIR"
		return 0
	fi

	# 1. pi 的可执行文件（Homebrew 之类是符号链接，readlink -f 后向上找 package.json）
	local bin real dir
	bin="$(command -v pi 2>/dev/null || true)"
	if [ -n "$bin" ]; then
		real="$(readlink -f "$bin" 2>/dev/null || true)"
		# 1a. 包根目录（bin 在包内时）
		dir="$real"
		while [ -n "$dir" ] && [ "$dir" != "/" ]; do
			if [ -d "$dir/dist" ] && grep -q '"name": "@earendil-works/pi-coding-agent"' "$dir/package.json" 2>/dev/null; then
				printf '%s\n' "$dir"
				return 0
			fi
			dir="$(dirname "$dir")"
		done
		# 1b. 常见的包装脚本布局（Homebrew: bin/pi -> libexec/lib/node_modules/...）
		local base
		base="$(dirname "$real")"
		for dir in \
			"$base/../libexec/lib/node_modules/@earendil-works/pi-coding-agent" \
			"$base/../lib/node_modules/@earendil-works/pi-coding-agent" \
			"$base/../libexec/node_modules/@earendil-works/pi-coding-agent"; do
			if [ -d "$dir" ]; then
				printf '%s\n' "$(cd "$dir" && pwd)"
				return 0
			fi
		done
	fi

	# 2. 全局 node_modules
	local root_dir
	root_dir="$(npm root -g 2>/dev/null || true)"
	if [ -n "$root_dir" ] && [ -d "$root_dir/@earendil-works/pi-coding-agent" ]; then
		printf '%s\n' "$root_dir/@earendil-works/pi-coding-agent"
		return 0
	fi

	return 1
}

pkg="$(find_pi_package || true)"
if [ -z "$pkg" ]; then
	echo "找不到 @earendil-works/pi-coding-agent；请设置 PI_PACKAGE_DIR 指向该包目录。" >&2
	exit 1
fi
for dep in @earendil-works/pi-tui jiti; do
	if [ ! -d "$pkg/node_modules/$dep" ]; then
		echo "在 $pkg 下找不到 $dep" >&2
		exit 1
	fi
done

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/node_modules/@earendil-works"
ln -s "$pkg" "$tmp/node_modules/@earendil-works/pi-coding-agent"
ln -s "$pkg/node_modules/@earendil-works/pi-tui" "$tmp/node_modules/@earendil-works/pi-tui"
ln -s "$pkg/node_modules/jiti" "$tmp/node_modules/jiti"
# tsc 的 typeRoots 只看 node_modules/@types（不会穿过上面那个符号链接进 pi 包），
# 不把 @types/node 链进来就会报一串 "Cannot find module 'node:fs/promises'" / process。
if [ -d "$pkg/node_modules/@types/node" ]; then
	mkdir -p "$tmp/node_modules/@types"
	ln -s "$pkg/node_modules/@types/node" "$tmp/node_modules/@types/node"
fi
cp -r "$root/extensions" "$tmp/extensions"
cp -r "$root/tests" "$tmp/tests"

echo "---- 静态检查（用了别的模块的导出却没 import）"
node "$root/tests/static-check.mjs"

# 可选类型检查：jiti 只剥类型、static-check 只查 import，字段名写错 / details 形状
# 变了只能靠行为测试兜。装了 tsc 就在这里跑一次 --noEmit；没装就跳过（不阻塞）。
#   UI_STYLE_TSC_STRICT=1  额外开 --strict（存量告警可能很多，按需开）
#   UI_STYLE_TSC_FATAL=1   类型错误直接失败（默认仅提示，不阻塞单测）
if command -v tsc >/dev/null 2>&1; then
	tsc_flags=(
		--noEmit --skipLibCheck
		--module esnext --moduleResolution bundler --target esnext
		--allowImportingTsExtensions
	)
	if [ "${UI_STYLE_TSC_STRICT:-0}" = "1" ]; then
		tsc_flags+=(--strict)
	fi
	echo "---- 可选类型检查（tsc ${tsc_flags[*]}）"
	if ( cd "$tmp" && tsc "${tsc_flags[@]}" extensions/ui-style.modules/extension.ts ); then
		echo "tsc 通过"
	else
		echo "tsc 报告了类型问题（设 UI_STYLE_TSC_FATAL=1 可让它阻塞）" >&2
		if [ "${UI_STYLE_TSC_FATAL:-0}" = "1" ]; then
			exit 1
		fi
	fi
else
	echo "---- 可选类型检查：未找到 tsc，跳过（安装 typescript 后自动启用）"
fi

echo "pi 包目录: $pkg"
node --test "$tmp/tests/"
