#!/usr/bin/env bash
# 跑 ui-style 的单测（静态检查 + 纯函数 + 行为）。
#
# 为什么要这么绕：扩展文件最终要在 <agent-dir>/extensions/ 下运行，而那里没有
# node_modules，共享层又依赖 @earendil-works/pi-tui。这里在临时目录里搭一个
# 只含符号链接的 node_modules（指向 pi 自带的包），把 extensions/ 与 tests/
# 拷进去再跑 node --test。
#
#   bash tests/run.sh
#   PI_PACKAGE_DIR / PI_DEPS_DIR 通常不用设：能从 `pi` 的 pnpm/npm shim 里解析出来
#   PI_DEPS_DIR=<含 @earendil-works/pi-tui 的 node_modules>   # 布局特殊时才需要
#
# 只读操作，不会改动 ~/.pi/agent 下的任何文件。

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(dirname "$here")"

# pnpm / npm 全局安装的 pi 是个 shell shim，脚本里写着 NODE_PATH（真实包目录与依赖目录）。
# `readlink -f` 对它无效（它是普通文件，不是符号链接），所以单独解析这一种布局。
shim_node_paths() {
	local bin
	bin="$(command -v pi 2>/dev/null || true)"
	[ -n "$bin" ] && [ -f "$bin" ] || return 0
	grep -oE "NODE_PATH='[^']*'" "$bin" 2>/dev/null | head -1 |
		sed "s/^NODE_PATH='//; s/'$//" | tr ':' '\n'
}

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

	# 1c. pnpm / npm 的 shell shim：NODE_PATH 里就写着真实包目录
	local entry
	while IFS= read -r entry; do
		if [ -n "$entry" ] && [ -d "$entry/@earendil-works/pi-coding-agent/dist" ]; then
			printf '%s\n' "$entry/@earendil-works/pi-coding-agent"
			return 0
		fi
	done < <(shim_node_paths)

	return 1
}

pkg="$(find_pi_package || true)"
if [ -z "$pkg" ]; then
	echo "找不到 @earendil-works/pi-coding-agent；请设置 PI_PACKAGE_DIR 指向该包目录。" >&2
	exit 1
fi
# 依赖（pi-tui / jiti）不一定挂在 pi 包自己的 node_modules 下：pnpm 之类的提升布局会
# 把它们放到更外层。PI_DEPS_DIR 指向那个外层 node_modules；不设就查 pi 包自己的。
deps_dir="${PI_DEPS_DIR:-$pkg/node_modules}"
if [ ! -d "$deps_dir/@earendil-works/pi-tui" ] || [ ! -d "$deps_dir/jiti" ]; then
	# pnpm 提升布局：依赖在 shim 的 NODE_PATH 里（PI_DEPS_DIR 显式给了就不覆盖）
	if [ -z "${PI_DEPS_DIR:-}" ]; then
		entry_ok=""
		while IFS= read -r entry; do
			if [ -n "$entry" ] && [ -d "$entry/@earendil-works/pi-tui" ] && [ -d "$entry/jiti" ]; then
				entry_ok="$entry"
				break
			fi
		done < <(shim_node_paths)
		[ -n "$entry_ok" ] && deps_dir="$entry_ok"
	fi
fi
for dep in @earendil-works/pi-tui jiti; do
	if [ ! -d "$deps_dir/$dep" ]; then
		echo "在 $deps_dir 下找不到 $dep；请设置 PI_DEPS_DIR 指向含它的 node_modules。" >&2
		exit 1
	fi
done

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/node_modules/@earendil-works"
ln -s "$pkg" "$tmp/node_modules/@earendil-works/pi-coding-agent"
ln -s "$deps_dir/@earendil-works/pi-tui" "$tmp/node_modules/@earendil-works/pi-tui"
ln -s "$deps_dir/jiti" "$tmp/node_modules/jiti"
# tsc 的 typeRoots 只看 node_modules/@types（不会穿过上面那个符号链接进 pi 包），
# 不把 @types/node 链进来就会报一串 "Cannot find module 'node:fs/promises'" / process。
types_node="$deps_dir/@types/node"
if [ ! -d "$types_node" ]; then
	# 发布包里不带 @types/node；从本机其它项目借一份，否则 tsc 会报一串 node:* 找不到
	types_node="$(ls -d "$HOME"/Pi开发/*/node_modules/@types/node 2>/dev/null | head -1 || true)"
fi
if [ -n "$types_node" ] && [ -d "$types_node" ]; then
	mkdir -p "$tmp/node_modules/@types"
	ln -s "$types_node" "$tmp/node_modules/@types/node"
fi
cp -r "$root/extensions" "$tmp/extensions"
cp -r "$root/tests" "$tmp/tests"

echo "---- 静态检查（用了别的模块的导出却没 import）"
node "$root/tests/static-check.mjs"

# 类型检查：jiti 只剥类型、static-check 只查 import，字段名写错 / details 形状
# 变了只能靠 tsc。找得到 tsc 就跑 --noEmit；**默认类型错误阻塞**（防债回归）；
# 找不到 tsc 就跳过（不报错，装了/设 TSC_BIN 后自动生效）。
#   TSC_BIN               显式指定 tsc（可执行，或 .../typescript/bin/tsc）
#   UI_STYLE_TSC_STRICT=1 额外开 --strict（当前也已是 0 错，可放心开）
#   UI_STYLE_TSC_FATAL=0  放宽为“仅提示不阻塞”（默认 =1：类型错误阻塞）
find_tsc() {
	if [ -n "${TSC_BIN:-}" ] && [ -e "$TSC_BIN" ]; then printf '%s\n' "$TSC_BIN"; return 0; fi
	if command -v tsc >/dev/null 2>&1; then command -v tsc; return 0; fi
	if [ -f "$pkg/node_modules/typescript/bin/tsc" ]; then printf '%s\n' "$pkg/node_modules/typescript/bin/tsc"; return 0; fi
	# 退而求其次：本机其它项目 / npx 缓存里已装的 typescript（取第一个）
	local cand
	cand="$(ls -1 "$HOME"/Pi开发/*/node_modules/typescript/bin/tsc "$HOME"/.npm/_npx/*/node_modules/typescript/bin/tsc 2>/dev/null | head -1 || true)"
	[ -n "$cand" ] && printf '%s\n' "$cand"
	return 0
}
tsc_bin="$(find_tsc)"
if [ -n "$tsc_bin" ]; then
	tsc_flags=(--noEmit --skipLibCheck --module esnext --moduleResolution bundler --target esnext --allowImportingTsExtensions)
	if [ "${UI_STYLE_TSC_STRICT:-0}" = "1" ]; then tsc_flags+=(--strict); fi
	case "$tsc_bin" in
		*/typescript/bin/tsc) TSC_RUN=(node "$tsc_bin") ;;
		*) TSC_RUN=("$tsc_bin") ;;
	esac
	echo "---- 可选类型检查（${TSC_RUN[*]} ${tsc_flags[*]}）"
	tsc_log="$(mktemp)"
	if ( cd "$tmp" && "${TSC_RUN[@]}" "${tsc_flags[@]}" extensions/ui-style.modules/extension.ts ) >"$tsc_log" 2>&1; then
		echo "tsc 通过"
		rm -f "$tsc_log"
	else
		errs="$(grep -c 'error TS' "$tsc_log" 2>/dev/null || true)"
		echo "tsc: ${errs:-?} 个类型问题（完整日志见 $tsc_log）" >&2
		if [ "${UI_STYLE_TSC_VERBOSE:-0}" = "1" ]; then cat "$tsc_log" >&2; fi
		# 默认失败即阻塞（防类型债回归）；UI_STYLE_TSC_FATAL=0 可放宽为仅提示。
		if [ "${UI_STYLE_TSC_FATAL:-1}" != "0" ]; then cat "$tsc_log" >&2; exit 1; fi
	fi
else
	echo "---- 可选类型检查：未找到 tsc，跳过（装 typescript 或设 TSC_BIN 后自动启用）"
fi

echo "pi 包目录: $pkg"
node --test "$tmp/tests/"
