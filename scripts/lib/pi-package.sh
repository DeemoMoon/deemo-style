#!/usr/bin/env bash
# 定位本机的 @earendil-works/pi-coding-agent 包及其依赖目录。
#
# 被 tests/run.sh 与 scripts/smoke.sh 共用（**source 使用，不要直接执行**）。
# 之前这两个脚本各写一份解析逻辑，结果只修了 run.sh、smoke.sh 在 pnpm 全局安装的
# 机器上直接崩（拼出 file:///dist/index.js）。同一件事只留一处实现。
#
# 本机见得到的三种布局：
#   1. Homebrew / npm 全局：`bin/pi` 是符号链接，或在包内的可执行文件
#      → readlink -f 后向上找 package.json，或看 bin 旁边的 libexec/lib/node_modules
#   2. npm 全局 root：`npm root -g`
#   3. pnpm / npm 的 shell shim：`bin/pi` 是普通文件（readlink 对它无效），
#      文件里写着 NODE_PATH='真实包目录:依赖目录'
#
# 用法：
#   . "<repo>/scripts/lib/pi-package.sh"
#   pkg="$(find_pi_package)"              # PI_PACKAGE_DIR 优先；找不到返回 1
#   deps="$(find_pi_deps_dir "$pkg")"     # PI_DEPS_DIR 优先；找不到返回 1（调用方决定报错）
#
# 两个 find 函数都只读、不写任何文件。

# pnpm / npm 全局安装的 pi 是个 shell shim，脚本里写着 NODE_PATH（真实包目录与依赖目录）。
# 逐行输出 NODE_PATH 里的每个目录（分隔符是 `:`），供下面两个函数遍历。
shim_node_paths() {
	local bin
	bin="$(command -v pi 2>/dev/null || true)"
	[ -n "$bin" ] && [ -f "$bin" ] || return 0
	grep -oE "NODE_PATH='[^']*'" "$bin" 2>/dev/null | head -1 |
		sed "s/^NODE_PATH='//; s/'$//" | tr ':' '\n'
}

# 输出 pi 包目录（形如 .../@earendil-works/pi-coding-agent）。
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

	# 3. pnpm / npm 的 shell shim：NODE_PATH 里就写着真实包目录
	local entry
	while IFS= read -r entry; do
		if [ -n "$entry" ] && [ -d "$entry/@earendil-works/pi-coding-agent/dist" ]; then
			printf '%s\n' "$entry/@earendil-works/pi-coding-agent"
			return 0
		fi
	done < <(shim_node_paths)

	return 1
}

# 依赖目录里必需的三者是否齐全（pi-tui / pi-ai / jiti）。
pi_deps_ok() {
	[ -d "$1/@earendil-works/pi-tui" ] && [ -d "$1/@earendil-works/pi-ai" ] && [ -d "$1/jiti" ]
}

# 输出含 @earendil-works/pi-tui、@earendil-works/pi-ai 与 jiti 的那个 node_modules。
# 依赖不一定挂在 pi 包自己的 node_modules 下：pnpm 之类的提升布局会把它们放到更外层。
find_pi_deps_dir() {
	local pkg="${1:-}" deps entry
	[ -n "$pkg" ] || return 1

	deps="${PI_DEPS_DIR:-$pkg/node_modules}"
	if pi_deps_ok "$deps"; then
		printf '%s\n' "$deps"
		return 0
	fi
	# pnpm 提升布局：依赖在 shim 的 NODE_PATH 里（PI_DEPS_DIR 显式给了就不覆盖）
	if [ -z "${PI_DEPS_DIR:-}" ]; then
		while IFS= read -r entry; do
			if [ -n "$entry" ] && pi_deps_ok "$entry"; then
				printf '%s\n' "$entry"
				return 0
			fi
		done < <(shim_node_paths)
	fi

	return 1
}
