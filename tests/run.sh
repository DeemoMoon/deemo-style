#!/usr/bin/env bash
# 跑 ui-style 的单测（静态检查 + 纯函数 + 行为）。
#
# 为什么要这么绕：扩展文件最终要在 <agent-dir>/extensions/ 下运行，而那里没有
# node_modules，共享层依赖 @earendil-works/pi-tui 与 @earendil-works/pi-ai/models。
# 这里在临时目录里搭一个只含符号链接的 node_modules（指向 pi 自带的包），
# 把 extensions/ 与 tests/ 拷进去再跑 node --test。
#
# 当前基线是最新版 Pi 1.12.0（只支持最新版）。
#
#   bash tests/run.sh
#   PI_PACKAGE_DIR / PI_DEPS_DIR 通常不用设：能从 `pi` 的 pnpm/npm shim 里解析出来
#   PI_DEPS_DIR=<含 @earendil-works/pi-tui、@earendil-works/pi-ai、jiti 的 node_modules>
#
# 只读操作，不会改动 ~/.pi/agent 下的任何文件。

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(dirname "$here")"

# pi 包目录与依赖目录的解析搬到了 scripts/lib/pi-package.sh（scripts/smoke.sh 共用同一份）。
. "$root/scripts/lib/pi-package.sh"

pkg="$(find_pi_package || true)"
if [ -z "$pkg" ]; then
	echo "找不到 @earendil-works/pi-coding-agent；请设置 PI_PACKAGE_DIR 指向该包目录。" >&2
	exit 1
fi
# 依赖（pi-tui / pi-ai / jiti）不一定挂在 pi 包自己的 node_modules 下：pnpm 之类的提升布局会
# 把它们放到更外层。PI_DEPS_DIR 指向那个外层 node_modules；不设就查 pi 包自己的与 shim 的 NODE_PATH。
if ! deps_dir="$(find_pi_deps_dir "$pkg")"; then
	echo "找不到依赖 @earendil-works/pi-tui、@earendil-works/pi-ai、jiti；请设置 PI_DEPS_DIR 指向含这三个包的 node_modules（当前 pi 包: $pkg）。" >&2
	exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/node_modules/@earendil-works"
ln -s "$pkg" "$tmp/node_modules/@earendil-works/pi-coding-agent"
ln -s "$deps_dir/@earendil-works/pi-tui" "$tmp/node_modules/@earendil-works/pi-tui"
ln -s "$deps_dir/@earendil-works/pi-ai" "$tmp/node_modules/@earendil-works/pi-ai"
ln -s "$deps_dir/jiti" "$tmp/node_modules/jiti"
# tsc 的 typeRoots 只看 node_modules/@types（不会穿过上面那个符号链接进 pi 包），
# 不把 @types/node 链进来就会报一串 "Cannot find module 'node:fs/promises'" / process。
types_node="$deps_dir/@types/node"
if [ ! -d "$types_node" ]; then
	# 发布包里不带 @types/node；从本机其它项目借一份，否则 tsc 会报一串 node:* 找不到
	types_node="$(ls -d "$HOME"/Pi开发/*/node_modules/@types/node 2>/dev/null | head -1 || true)"
fi
types_node_ok=0
if [ -n "$types_node" ] && [ -d "$types_node" ]; then
	mkdir -p "$tmp/node_modules/@types"
	ln -s "$types_node" "$tmp/node_modules/@types/node"
	types_node_ok=1
fi
cp -r "$root/extensions" "$tmp/extensions"
cp -r "$root/tests" "$tmp/tests"

echo "---- 静态检查（用了别的模块的导出却没 import）"
node "$root/tests/static-check.mjs"

# 类型检查：jiti 只剥类型、static-check 只查 import，字段名写错 / details 形状
# 变了只能靠 tsc。找得到 tsc 就跑 --noEmit；**默认类型错误阻塞**（防债回归）；
# 找不到 tsc 就跳过（不报错，装了/设 TSC_BIN 后自动生效）。
#   TSC_BIN               显式指定 tsc（可执行，或 .../typescript/bin/tsc）
#   UI_STYLE_TSC_STRICT=1 严格模式：要求 tsc 与 @types/node 都存在，额外开 --strict；
#                         缺任一即报错退出，类型错误也不受 UI_STYLE_TSC_FATAL 放宽
#   UI_STYLE_TSC_FATAL=0  放宽为“仅提示不阻塞”（默认 =1：类型错误阻塞；严格模式不生效）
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
tsc_strict="${UI_STYLE_TSC_STRICT:-0}"
if [ "$tsc_strict" = "1" ]; then
	missing=()
	[ -n "$tsc_bin" ] || missing+=("tsc（安装 typescript，或设置 TSC_BIN 指向 typescript/bin/tsc）")
	[ "$types_node_ok" = "1" ] || missing+=("@types/node（安装 @types/node，或设置 PI_DEPS_DIR 指向含 @types/node 的 node_modules）")
	if [ "${#missing[@]}" -gt 0 ]; then
		echo "UI_STYLE_TSC_STRICT=1 要求存在 tsc 与 @types/node，但未找到：" >&2
		for item in "${missing[@]}"; do echo "  - $item" >&2; done
		exit 1
	fi
fi
if [ -n "$tsc_bin" ]; then
	tsc_flags=(--noEmit --skipLibCheck --module esnext --moduleResolution bundler --target esnext --allowImportingTsExtensions)
	if [ "$tsc_strict" = "1" ]; then tsc_flags+=(--strict); fi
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
		# 默认失败即阻塞（防类型债回归）；UI_STYLE_TSC_FATAL=0 可放宽为仅提示，
		# 但严格模式不掩盖错误。
		if [ "$tsc_strict" = "1" ] || [ "${UI_STYLE_TSC_FATAL:-1}" != "0" ]; then cat "$tsc_log" >&2; exit 1; fi
	fi
else
	echo "---- 可选类型检查：未找到 tsc，跳过（装 typescript 或设 TSC_BIN 后自动启用）"
fi

echo "pi 包目录: $pkg"
# 显式展开 .test.ts 文件列表（不依赖目录自动发现），并确认至少有一个测试文件。
shopt -s nullglob
test_files=("$tmp/tests"/*.test.ts)
shopt -u nullglob
if [ "${#test_files[@]}" -eq 0 ]; then
	echo "在 $tmp/tests 下找不到 *.test.ts 测试文件。" >&2
	exit 1
fi
test_log="$tmp/test.log"
if ! node --test "${test_files[@]}" 2>&1 | tee "$test_log"; then
	exit "${PIPESTATUS[0]}"
fi
if ! grep -Eq '(^|[^a-z])tests [1-9][0-9]*$' "$test_log"; then
	echo "node --test 没有实际执行任何测试（未看到测试计数）。" >&2
	exit 1
fi
