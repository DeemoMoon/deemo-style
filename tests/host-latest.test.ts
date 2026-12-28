/**
 * Pi 1.12 宿主接缝与生命周期回归：
 * - 主题调色板只弱引用记账，丢弃的主题 Map 可回收，存活的 Map 仍能还原；
 * - 兼容性自检只列实际使用的宿主 API，不重复定义私有原型能力；
 * - 思考档位委托 pi-ai 公开实现，保留 off。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import v8 from "node:v8";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { supportedThinkingLevels } from "../extensions/ui-style.modules/levels.ts";
import { collectCompatReport } from "../extensions/ui-style.modules/compat-check.ts";
import { inspectHostCapabilities } from "../extensions/ui-style.modules/pi-host.ts";
import {
	applyThemePalette,
	restoreThemePalette,
	themePaletteBgTokens,
	themePaletteFgTokens,
} from "../extensions/ui-style.modules/theme-palette.ts";

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc") as () => void;

async function collectGarbage(): Promise<void> {
	for (let i = 0; i < 10; i += 1) {
		gc();
		await new Promise<void>((resolve) => setImmediate(resolve));
	}
}

function strippedSource(relativePath: string): string {
	const source = readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
	return source
		.replace(/\/\*[\s\S]*?\*\//gu, "")
		.replace(/(^|[^:])\/\/[^\n]*/gu, "$1");
}

test("主题调色板弱引用记账：丢弃的 100 张 token 表可回收，存活 Map 在 shutdown 还原", async () => {
	restoreThemePalette();
	const PI_FG = "\x1b[38;2;1;1;1m";
	const PI_BG = "\x1b[48;2;2;2;2m";
	const fgKeys = Object.keys(themePaletteFgTokens("truecolor"));
	const bgKeys = Object.keys(themePaletteBgTokens());
	const makeTheme = () => ({
		fgAnsi: new Map(fgKeys.map((key) => [key, PI_FG])),
		bgAnsi: new Map(bgKeys.map((key) => [key, PI_BG])),
		getColorMode: () => "truecolor" as const,
		appearance: "dark" as const,
	});

	const dropped: WeakRef<Map<string, string>>[] = [];
	const injectAndDrop = () => {
		for (let i = 0; i < 50; i += 1) {
			const theme = makeTheme();
			dropped.push(new WeakRef(theme.fgAnsi), new WeakRef(theme.bgAnsi));
			applyThemePalette(theme);
		}
	};
	injectAndDrop();

	const alive = makeTheme();
	for (let i = 0; i < 10; i += 1) applyThemePalette(alive);

	await collectGarbage();
	const surviving = dropped.filter((ref) => ref.deref() !== undefined).length;
	assert.equal(surviving, 0, `丢弃的主题 token 表应全部可回收，仍存活 ${surviving} 张`);
	assert.notEqual(alive.fgAnsi.get("accent"), PI_FG, "存活 Map 仍应保持注入");
	assert.notEqual(alive.bgAnsi.get("userMessageBg"), PI_BG);

	restoreThemePalette();
	assert.ok(fgKeys.every((key) => alive.fgAnsi.get(key) === PI_FG), "存活 Map 的 fg token 必须全部还原");
	assert.ok(bgKeys.every((key) => alive.bgAnsi.get(key) === PI_BG), "存活 Map 的 bg token 必须全部还原");

	const source = strippedSource("../extensions/ui-style.modules/theme-palette.ts");
	assert.match(source, /WeakRef</u, "记账必须使用弱引用");
	assert.doesNotMatch(source, /FinalizationRegistry|setInterval|setTimeout/u, "不得依赖定时器或 FinalizationRegistry");
});

test("兼容性自检只列实际使用的宿主 API，私有原型能力只由 pi-host 定义", () => {
	const rows = collectCompatReport(
		{} as never,
		{ mode: "tui", ui: { theme: {} } } as never,
	);
	const labels = rows.map((entry) => entry.label);

	for (const removed of [
		"pi.registerMcpServer",
		"pi.appendUsage",
		"pi.getMcpServers",
		"sessionManager.getSessionFile",
		"sessionManager.getSessionDir",
	]) {
		assert.ok(!labels.includes(removed), `${removed} 实际未使用，不应再出现在自检里`);
	}
	for (const included of [
		"pi.registerCommand",
		"pi.getCommands",
		"pi.getAllTools",
		"pi.getSettings",
		"sessionManager.getSessionId",
		"sessionManager.getLeafId",
		"sessionManager.getHeader",
		"ui.pasteToEditor",
		"ctx.getSystemPrompt",
		"ctx.getSystemPromptOptions",
	]) {
		assert.ok(labels.includes(included), `实际使用的 ${included} 应纳入自检`);
	}

	assert.ok(!rows.some((entry) => entry.group === "原型补丁"), "不应再维护第二份原型能力探测");
	const capabilityRows = rows
		.filter((entry) => entry.group === "能力接缝")
		.map((entry) => entry.label);
	const expected = inspectHostCapabilities().map((check) => `${check.feature} · ${check.id}`);
	assert.deepEqual(capabilityRows, expected, "能力接缝行应与 inspectHostCapabilities 完全一致");
});

test("supportedThinkingLevels 委托 pi-ai 公开函数并保持 off", () => {
	assert.deepEqual(supportedThinkingLevels(undefined), ["off"]);
	assert.deepEqual(supportedThinkingLevels({ reasoning: false }), ["off"]);

	const models = [
		{ id: "m", provider: "p", reasoning: true },
		{
			id: "m",
			provider: "p",
			reasoning: true,
			thinkingLevelMap: { low: null, xhigh: "high", max: "high" },
		},
	];
	for (const model of models) {
		assert.deepEqual(
			supportedThinkingLevels(model),
			getSupportedThinkingLevels(model as Parameters<typeof getSupportedThinkingLevels>[0]),
			"档位列表必须与 pi-ai 公开实现一致",
		);
	}

	const source = strippedSource("../extensions/ui-style.modules/levels.ts");
	assert.match(source, /@earendil-works\/pi-ai\/models/u, "必须走公开子路径");
	assert.doesNotMatch(source, /thinkingLevelMap\?\.\[/u, "不得保留规则副本");
});
