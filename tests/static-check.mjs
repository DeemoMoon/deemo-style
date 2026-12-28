#!/usr/bin/env node
/**
 * 静态检查：有没有"别的模块导出了这个名字，我这里用了却没导入"。
 *
 * 为什么需要：我们用 jiti 直接跑 TS（只剥类型、不做类型检查），
 * 所以「改了调用处但忘了加 import」这种错误只会在**运行时**炸，
 * 一旦测试没覆盖到那条分支，就会带着 bug 上线（真实事故：
 * statusline.ts 用了 context-bar 的 hitRateMuted 却没导入）。
 *
 * 判据很窄、几乎不会误报：只检查"这个名字确实被别的模块 export 了，
 * 但本文件既没 import 也没自己声明"——方法名（render/cacheKey…）
 * 不是导出名，所以不会被误报。
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// 用 fileURLToPath 而不是 URL.pathname：后者会把非 ASCII 目录名百分号编码
const dir = fileURLToPath(new URL("../extensions/ui-style.modules/", import.meta.url));
const files = readdirSync(dir).filter((name) => name.endsWith(".ts"));
const sources = new Map(files.map((file) => [file, readFileSync(join(dir, file), "utf8")]));

const EXPORT_RE = /export\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gu;
const REEXPORT_RE = /export\s+\*\s+from\s+"\.\/([^"]+)"/gu;

/** export 名字 → 来源文件 */
const exportedBy = new Map();
function addExports(file, seen = new Set()) {
	if (seen.has(file)) return;
	seen.add(file);
	const source = sources.get(file) ?? "";
	for (const match of source.matchAll(EXPORT_RE)) {
		if (!exportedBy.has(match[1])) exportedBy.set(match[1], new Set());
		exportedBy.get(match[1]).add(file);
	}
	for (const match of source.matchAll(REEXPORT_RE)) {
		addExports(match[1].endsWith(".ts") ? match[1] : `${match[1]}.ts`, seen);
	}
}
for (const file of files) addExports(file);

/** 本文件导入的名字 */
function stripComments(text) {
	return text
		.replace(/\/\*[\s\S]*?\*\//gu, "")
		.replace(/(^|[^:])\/\/[^\n]*/gu, "$1");
}

function importedNames(rawSource) {
	const names = new Set();
	const source = stripComments(rawSource);
	for (const match of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from/gu)) {
		for (const part of match[1].split(",")) {
			const name = part.trim().replace(/^type\s+/u, "").split(/\s+as\s+/u).pop()?.trim();
			if (name) names.add(name);
		}
	}
	for (const match of source.matchAll(/import\s+(?:type\s+)?(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)\s+from/gu)) {
		names.add(match[1]);
	}
	return names;
}

/** 本文件自己声明的名字（含解构） */
function declaredNames(source) {
	const names = new Set();
	const declRe = /(?:^|\n)\s*(?:export\s+)?(?:declare\s+)?(?:const|let|var|function|class|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)/gu;
	for (const match of source.matchAll(declRe)) names.add(match[1]);
	for (const match of source.matchAll(/(?:const|let|var)\s*[{[]([^}\]]*)[}\]]\s*=/gu)) {
		for (const part of match[1].split(",")) {
			const name = part.trim().split(":").pop()?.split("=")[0]?.trim();
			if (name && /^[A-Za-z_$][\w$]*$/u.test(name)) names.add(name);
		}
	}
	return names;
}

/** 去掉注释和 import 语句后的正文 */
function body(source) {
	return source
		.replace(/\/\*[\s\S]*?\*\//gu, "")
		.replace(/(^|[^:])\/\/[^\n]*/gu, "$1")
		.replace(/import\s+(?:type\s+)?(?:\{[^}]*\}|[^;\n]+?)\s+from\s+"[^"]+";/gu, "")
		// 展开运算符 `...name` 不是 `obj.name`：先抹掉 `...`，否则下面的
		// `(?<![.\w$])` 会把被展开的名字误判成"没被使用"（本身是误报来源）。
		.replace(/\.\.\./gu, "   ");
}

const problems = [];
for (const file of files) {
	const source = sources.get(file);
	const known = new Set([...importedNames(source), ...declaredNames(source)]);
	const text = body(source);
	for (const [name, owners] of exportedBy) {
		if (owners.size === 1 && owners.has(file)) continue;
		if (known.has(name)) continue;
		// 作为"独立标识符"出现（不是 obj.name，也不是纯对象键 name: 的值位置忽略）
		const used = new RegExp(`(?<![.\\w$"'])\\b${name}\\b(?!\\s*:)`, "u");
		if (used.test(text)) {
			problems.push(`${file}: 用了 ${name}（由 ${[...owners].join(", ")} 导出），但没 import`);
		}
	}
}

// 反向检查：import 了但正文里完全没用到的名字。只按“独立标识符”粗判；
// 注释/import 已去掉，字符串里的同名词会被误认为使用（保守，不误报）。
const unusedImports = [];
for (const file of files) {
	const bodyText = body(sources.get(file));
	for (const name of importedNames(sources.get(file))) {
		const used = new RegExp(`(?<![.\\w$])\\b${name}\\b`, "u");
		if (!used.test(bodyText)) unusedImports.push(`${file}: import 了 ${name}，但正文未使用`);
	}
}

// 循环依赖检测（三.10）：共享层原本有一个 `export *` barrel，会把环藏得更深；
// 现在虽然没 barrel 了，本地 import 图仍直接做 DFS（白/灰/黑三色），发现回边即报环。
function localDeps(file) {
	const src = stripComments(sources.get(file) ?? "");
	const deps = new Set();
	for (const m of src.matchAll(/from\s+"\.\/([^"]+)"/gu)) {
		let dep = m[1];
		if (!dep.endsWith(".ts")) dep += ".ts";
		if (sources.has(dep)) deps.add(dep);
	}
	return deps;
}
const cycles = [];
const color = new Map();
const stack = [];
function dfsCycle(file) {
	color.set(file, 1);
	stack.push(file);
	for (const dep of localDeps(file)) {
		const c = color.get(dep) ?? 0;
		if (c === 1) {
			const i = stack.lastIndexOf(dep);
			cycles.push([...stack.slice(i), dep].join(" -> "));
		} else if (c === 0) {
			dfsCycle(dep);
		}
	}
	stack.pop();
	color.set(file, 2);
}
for (const f of files) if ((color.get(f) ?? 0) === 0) dfsCycle(f);

// ---- 文档一致性（retro 2026-12-12）-----------------------------------------
// 只钉有防回归价值的约束：共享层声明、颜色字面量唯一出处、旧色名禁用。
// 不在 README 硬编码用例数或逐文件目录树（每次增删测试/移动模块都要手改文档）。
const docsProblems = [];
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const readDoc = (rel) => {
	try {
		return readFileSync(join(repoRoot, rel), "utf8");
	} catch {
		return "";
	}
};

// 1) modules/README：共享层声明、共享层依赖方向、模块表与目录清单一致
const modulesReadme = readDoc("extensions/ui-style.modules/README.md");
if (!modulesReadme) {
	docsProblems.push("extensions/ui-style.modules/README.md: 读不到或为空");
} else {
	// 1a) 「共享层 N 个」= 那一段里列出的、实际存在的模块数；段落丢了不能静默跳过
	const sharedDecl = modulesReadme.match(/共享层是\s*(\d+)\s*个/u);
	if (!sharedDecl) {
		docsProblems.push("extensions/ui-style.modules/README.md: 找不到「共享层是 N 个」声明");
	} else {
		const from = sharedDecl.index;
		const to = modulesReadme.indexOf("\n\n", from);
		const paragraph = modulesReadme.slice(from, to === -1 ? undefined : to);
		const named = [
			...new Set(
				[...paragraph.matchAll(/`([a-z0-9-]+\.ts)`/gu)]
					.map((m) => m[1])
					.filter((name) => files.includes(name)),
			),
		];
		if (named.length !== Number(sharedDecl[1])) {
			docsProblems.push(
				`extensions/ui-style.modules/README.md: 写「共享层 ${sharedDecl[1]} 个」，该段列出的实际模块是 ${named.length} 个`,
			);
		}
		// 1b) 声明的共享模块不能依赖未声明为共享层的模块（反向依赖会破坏分层）。
		const declaredShared = new Set(named);
		for (const file of declaredShared) {
			for (const dep of localDeps(file)) {
				if (!declaredShared.has(dep)) {
					docsProblems.push(
						`extensions/ui-style.modules/README.md: 共享层模块 ${file} 反向依赖了未声明为共享层的 ${dep}`,
					);
				}
			}
		}
	}

	// 1c) 模块表首列与实际目录清单一致（首列允许写多个文件，只取确有定义的模块名）。
	const tableModules = new Set();
	for (const line of modulesReadme.split("\n")) {
		if (!line.startsWith("|")) continue;
		const firstCell = line.split("|")[1] ?? "";
		for (const m of firstCell.matchAll(/`([^`\n]+\.ts)`|([A-Za-z0-9_.-]+\.ts)/gu)) {
			tableModules.add((m[1] ?? m[2]).trim());
		}
	}
	for (const file of files) {
		if (!tableModules.has(file)) {
			docsProblems.push(`extensions/ui-style.modules/README.md: 模块表缺少 ${file}`);
		}
	}
	for (const file of tableModules) {
		if (!files.includes(file)) {
			docsProblems.push(`extensions/ui-style.modules/README.md: 模块表列出的 ${file} 不在目录中`);
		}
	}
}

// 2) 同一个颜色字面量不许出现在两个以上模块文件里（唯一出处是 theme.ts）
const colorOwners = new Map();
for (const file of files) {
	for (const m of sources.get(file).matchAll(/\\x1b\[(?:38|48);2;\d+;\d+;\d+m/gu)) {
		if (!colorOwners.has(m[0])) colorOwners.set(m[0], new Set());
		colorOwners.get(m[0]).add(file);
	}
}
for (const [literal, owners] of colorOwners) {
	if (owners.size > 1) {
		docsProblems.push(
			`颜色字面量 ${literal} 出现在多个文件：${[...owners].join(", ")}（唯一出处应在 theme.ts）`,
		);
	}
}

// 3) 旧色常量 / 旧名字不得再被引用：唯一颜色来源只剩
//    `PALETTE_*` 与主题层「装饰/图表色」的 Rgb 常量。按整词匹配，`PALETTE_MUTED` /
//    `CARMINE_ON_DARK_RGB` 这类新名不会被误伤（下划线是词字符）。
const OLD_COLOR_NAMES = [
	"ACCENT_BLUE",
	"ACCENT_CYAN",
	"ACCENT_GREEN",
	"ACCENT_VIOLET",
	"OK_GREEN",
	"WARN_YELLOW",
	"BAD_RED",
	"MUTED",
	"DIM_GRAY",
	"DIM_GRAY_RGB",
	"SKY_BLUE",
	"SKY_BLUE_RGB",
	"CORAL",
	"CARMINE_DARK",
	"CARMINE_LIGHT",
	"THINKING_YELLOW_RGB",
];
for (const file of files) {
	const src = sources.get(file) ?? "";
	for (const name of OLD_COLOR_NAMES) {
		if (new RegExp(`\\b${name}\\b`, "u").test(src)) {
			docsProblems.push(
				`${file}: 仍引用旧色名 ${name}（应迁移到 PALETTE_* / 装饰色 Rgb 常量）`,
			);
		}
	}
}

if (problems.length > 0 || unusedImports.length > 0 || cycles.length > 0 || docsProblems.length > 0) {
	console.error("静态检查失败：");
	for (const problem of problems) console.error("  " + problem);
	for (const problem of unusedImports) console.error("  " + problem);
	for (const cycle of cycles) console.error("  循环依赖: " + cycle);
	for (const problem of docsProblems) console.error("  " + problem);
	process.exit(1);
}
console.log(
	`静态检查通过：${files.length} 个模块，没有「用了别的模块的导出却没 import」、未使用的 import 或循环依赖；` +
		`文档一致性通过（共享层计数与依赖方向、模块表清单、颜色字面量唯一出处、旧色名禁用）`,
);
