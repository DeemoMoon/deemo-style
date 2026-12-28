/**
 * 资源过滤与 Pi 1.12 口径对齐：glob 走 Node 内建 matchesGlob（大小写敏感，
 * 与 minimatch 一致），精确 +/-、SKILL.md 父目录与隐藏段规则保持兼容。
 */

import assert from "node:assert/strict";
import { join, resolve, sep } from "node:path";
import { test } from "node:test";
import { CASE_INSENSITIVE_FS } from "../extensions/ui-style.modules/path-text.ts";
import { isEnabledByPatterns, pathKey } from "../extensions/ui-style.modules/resource-patterns.ts";

/** 资源模块把候选与 pattern 都统一成 POSIX 分隔符；用例也按平台拼路径再归一。 */
function globPath(path: string): string {
	return path.replace(/\\/g, "/");
}

const BASE = resolve(sep, "resource-match-base");
const SKILLS = join(BASE, "skills");

test("CASE_INSENSITIVE_FS 由 path-text 定义，pathKey 跟随平台", () => {
	assert.equal(CASE_INSENSITIVE_FS, process.platform === "win32" || process.platform === "darwin");
	const raw = `${join(BASE, "tmp", "x")}${sep}..${sep}dir`;
	const expected = join(BASE, "tmp", "dir");
	assert.equal(pathKey(raw), CASE_INSENSITIVE_FS ? expected.toLowerCase() : expected);
});

test("资源过滤：glob 大小写敏感，!demo.ts 不排除 extensions/Demo.ts", () => {
	const demo = join(BASE, "extensions", "Demo.ts");

	assert.equal(isEnabledByPatterns(["!demo.ts"], demo, BASE), true);
	assert.equal(isEnabledByPatterns(["!Demo.ts"], demo, BASE), false);
	assert.equal(isEnabledByPatterns([], demo, BASE), true);
});

test("资源过滤：** 可匹配零层目录，!extensions/**/Demo.ts 排除直接子项", () => {
	const demo = join(BASE, "extensions", "Demo.ts");
	const nested = join(BASE, "extensions", "nested", "Demo.ts");

	assert.equal(isEnabledByPatterns(["!extensions/**/Demo.ts"], demo, BASE), false);
	assert.equal(isEnabledByPatterns(["!extensions/**/Demo.ts"], nested, BASE), false);
	assert.equal(isEnabledByPatterns(["!**/Demo.ts"], demo, BASE), false);
	assert.equal(isEnabledByPatterns([`!${globPath(demo)}`], demo, BASE), false);
});

test("资源过滤：SKILL.md 也匹配父目录（相对 / basename / 绝对）", () => {
	const nested = join(SKILLS, "nested", "commit", "SKILL.md");
	const other = join(SKILLS, "nested", "other", "SKILL.md");

	assert.equal(isEnabledByPatterns(["!nested/commit"], nested, SKILLS), false);
	assert.equal(isEnabledByPatterns(["!commit"], nested, SKILLS), false);
	assert.equal(
		isEnabledByPatterns([`!${globPath(join(SKILLS, "nested", "commit"))}`], nested, SKILLS),
		false,
	);
	assert.equal(isEnabledByPatterns(["!**/commit"], nested, SKILLS), false);
	assert.equal(isEnabledByPatterns(["!**/commit/**"], nested, SKILLS), false);
	assert.equal(isEnabledByPatterns(["!**/commit"], other, SKILLS), true);
});

test("资源过滤：精确 +/- 语义与覆盖顺序保持不变", () => {
	const flat = join(SKILLS, "commit", "SKILL.md");
	const nested = join(SKILLS, "nested", "commit", "SKILL.md");

	assert.equal(isEnabledByPatterns(["-commit"], flat, SKILLS), false);
	assert.equal(isEnabledByPatterns(["-commit"], nested, SKILLS), true);
	assert.equal(isEnabledByPatterns(["-nested/commit"], nested, SKILLS), false);
	assert.equal(isEnabledByPatterns(["+nested/commit"], nested, SKILLS), true);
});

test("资源过滤：! 先排除、+ 再包含、- 最后排除；反斜杠 pattern 归一", () => {
	const demo = join(BASE, "extensions", "Demo.ts");

	assert.equal(
		isEnabledByPatterns(["!**/Demo.ts", "+extensions/Demo.ts"], demo, BASE),
		true,
		"+ 精确路径能把 glob 排除项重新包含回来",
	);
	assert.equal(
		isEnabledByPatterns(["!**/Demo.ts", "+extensions/Demo.ts", "-extensions/Demo.ts"], demo, BASE),
		false,
		"- 精确路径最后生效",
	);
	assert.equal(isEnabledByPatterns(["!extensions\\**\\Demo.ts"], demo, BASE), false);
});

test("资源过滤：隐藏段仍按 glob 默认规则处理，不匹配通配段", () => {
	const hidden = join(BASE, "extensions", ".hidden", "Demo.ts");

	assert.equal(isEnabledByPatterns(["!extensions/*/Demo.ts"], hidden, BASE), true);
	assert.equal(isEnabledByPatterns(["!extensions/**/Demo.ts"], hidden, BASE), true);
	assert.equal(isEnabledByPatterns(["!extensions/.hidden/Demo.ts"], hidden, BASE), false);
});
