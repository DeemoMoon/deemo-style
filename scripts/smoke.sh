#!/usr/bin/env bash
# 在"朋友的干净环境"里验证这个包：跑测试 + 安装 + 真实加载一次。
#
#   bash scripts/smoke.sh                       # 跑测试 + 安装 + 真实加载
#   UI_STYLE_SKIP_TESTS=1 bash scripts/smoke.sh # 跳过第 1 步测试（已单独跑过 tests/run.sh 时用）
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# 包目录解析与 tests/run.sh 共用同一份（本机是 pnpm 全局安装时，旧的内联版本会拼出
# file:///dist/index.js）。
. "$repo/scripts/lib/pi-package.sh"

if [ "${UI_STYLE_SKIP_TESTS:-0}" = "1" ]; then
	echo "== 1/3 跳过测试（已设 UI_STYLE_SKIP_TESTS=1）"
else
	echo "== 1/3 跑测试"
	bash "$repo/tests/run.sh" | grep -E "^ℹ (tests|pass|fail)|静态检查通过"
fi

echo "== 2/3 在全新 agent 目录里安装本地包"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export PI_CODING_AGENT_DIR="$tmp/agent"
export PI_PKG="$(find_pi_package || true)"
if [ -z "$PI_PKG" ]; then
	echo "找不到 @earendil-works/pi-coding-agent；请设置 PI_PACKAGE_DIR 指向该包目录。" >&2
	exit 1
fi
pi install "$repo" >/dev/null
pi list

echo "== 3/3 走 pi 的真实包发现路径加载一次"
node --input-type=module -e '
const pkg = process.env.PI_PKG;
const pi = await import(`file://${pkg}/dist/index.js`);
const services = await pi.createAgentSessionServices({
  cwd: process.cwd(),
  agentDir: process.env.PI_CODING_AGENT_DIR,
});
const found = services.resourceLoader.getExtensions();
const errors = found.errors ?? [];
if (errors.length > 0) {
  for (const error of errors) console.error("LOAD ERROR:", error.path, error.error?.message ?? error.error);
  process.exit(1);
}
const loaded = found.extensions.map((ext) => ext.resolvedPath ?? ext.path);
console.log("loaded extensions:", loaded);
if (!loaded.some((path) => path.includes("ui-style.ts"))) {
  console.error("package extension not loaded");
  process.exit(1);
}
console.log("OK：包安装 → 发现 → 加载 全链路通过");
'
