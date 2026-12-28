/**
 * 动画与性能回归：思考正文不被标题扫光带着每帧重画；标题仍独立推进；
 * 块标题的选帧/扫光/耗时共用同一帧时间戳。
 *
 * 运行：bash tests/run.sh
 */

import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const piMain = await jiti.import("@earendil-works/pi-coding-agent");
piMain.initTheme("dark");

const extension = await jiti.import(
	fileURLToPath(new URL("../extensions/ui-style.modules/extension.ts", import.meta.url)),
	{ default: true },
);

const { BlockHeaderView, blockHeaderLine, layoutBlockHeader } = await jiti.import(
	"../extensions/ui-style.modules/block-header.ts",
);
const { clockText } = await jiti.import("../extensions/ui-style.modules/block-clock.ts");
const { PALETTE_THINK, UI_INDENT } = await jiti.import("../extensions/ui-style.modules/theme.ts");

const registered = { handlers: new Map(), renderers: [] };
extension({
	on(event, fn) {
		registered.handlers.set(event, [...(registered.handlers.get(event) ?? []), fn]);
	},
	registerToolRenderer(resolver) {
		registered.renderers.push(resolver);
	},
	registerMarkdownTransformer() {},
	registerCommand() {},
	registerShortcut() {},
	getThinkingLevel: () => "medium",
	setThinkingLevel() {},
	async setModel() {
		return true;
	},
	setSessionName() {},
});

function thinkingViews(component) {
	const children = component.contentContainer?.children ?? [];
	const wrapper = children.find((child) => child?.child);
	const block = wrapper?.child;
	return { header: block?.header, body: block?.body };
}

test("思考正文：静态运行 100ms×20 命中同一数组，标题继续变化", () => {
	const realNow = Date.now;
	let now = 1_000_000;
	Date.now = () => now;
	try {
		const timestamp = 910_001;
		const component = new piMain.AssistantMessageComponent(undefined, true);
		component.updateContent(
			{ content: [{ type: "thinking", thinking: "第一行思考\n第二行思考" }], timestamp },
			true,
		);
		const { header, body } = thinkingViews(component);
		assert.ok(header && body, "折叠思考块应同时包含标题与正文视图");

		let previousBody = body.render(80);
		let previousTitle = header.render(80);
		assert.ok(previousBody.join("\n").includes("第二行思考"));
		const titleLines = new Set([previousTitle[0] ?? ""]);

		for (let i = 0; i < 20; i += 1) {
			now += 100;
			const title = header.render(80);
			const bodyLines = body.render(80);
			assert.equal(bodyLines, previousBody, `第 ${i + 1} 次渲染应复用正文缓存数组`);
			assert.notEqual(title, previousTitle, `第 ${i + 1} 次渲染标题应推进动画`);
			titleLines.add(title[0] ?? "");
			previousBody = bodyLines;
			previousTitle = title;
		}
		assert.ok(titleLines.size > 1, `标题应继续变化，实际只有 ${titleLines.size} 种`);
	} finally {
		Date.now = realNow;
	}
});

test("思考正文：同 slot 累积更新、下一 slot 无 update 也刷新，结束立即显示终态", () => {
	const realNow = Date.now;
	let now = 300_000;
	Date.now = () => now;
	try {
		const timestamp = 910_002;
		const component = new piMain.AssistantMessageComponent(undefined, true);
		const thinking = (text) => ({ content: [{ type: "thinking", thinking: text }], timestamp });
		component.updateContent(thinking("AAAA-1\nAAAA-2"), true);
		const { body } = thinkingViews(component);
		assert.ok(body, "折叠思考块应有正文视图");
		const before = body.render(80);
		assert.ok(before.join("\n").includes("AAAA-2"));

		// 同一个 150ms slot 内改写：先累积，不立刻换数组。
		now += 50;
		component.updateContent(thinking("BBBB-1\nBBBB-2"), true);
		const accumulated = body.render(80);
		assert.equal(accumulated, before, "同 slot 内仍应命中旧快照");
		assert.ok(accumulated.join("\n").includes("AAAA-2"));

		// 进入下一个 slot，即使不再 update，下一次 render 也必须换上累积内容。
		now = 300_150;
		const refreshed = body.render(80);
		assert.notEqual(refreshed, before, "跨 slot 后应刷新正文缓存");
		assert.ok(refreshed.join("\n").includes("BBBB-2"), "下一 slot 应显示累积的新内容");
		assert.ok(!refreshed.join("\n").includes("AAAA-2"), "不应仍停在旧快照");

		// 结束态即使仍在同一 slot，也立即对齐最终内容。
		now = 300_200;
		component.updateContent(thinking("CCCC-1\nCCCC-2"), false);
		const final = body.render(80);
		assert.ok(final.join("\n").includes("CCCC-2"), "结束后应立即显示最终内容");
		assert.ok(!final.join("\n").includes("BBBB-2"), "结束后不应停留在上一拍快照");
	} finally {
		Date.now = realNow;
	}
});

test("块标题：选帧、扫光与耗时共用同一 now，且一帧只读一次钟", () => {
	const realNow = Date.now;
	let now = 5_000_000;
	let clockReads = 0;
	Date.now = () => {
		clockReads += 1;
		return now;
	};
	try {
		const startedAt = now - 1_234;
		const spec = { icon: "i", label: "工作", accent: PALETTE_THINK };
		const clock = { startedAt };
		let receivedNow;
		const view = new BlockHeaderView(
			spec,
			(frameNow) => {
				receivedNow = frameNow;
				return { clock: clockText(clock, frameNow) };
			},
			{ running: true, startedAt },
		);

		const lines = view.render(80);
		assert.equal(clockReads, 1, "一帧内不应在 cacheKey / getParts / 扫光各读一次钟");
		assert.equal(receivedNow, now, "耗时取数必须拿到本帧同一个 now");
		const layout = layoutBlockHeader(80, spec, { clock: clockText(clock, now) }, {});
		const expected = UI_INDENT + blockHeaderLine(spec, layout, {
			running: true,
			startedAt,
			now,
		});
		assert.equal(lines[0], expected, "扫光必须与选帧、耗时使用同一个 now");

		now += 100;
		const next = view.render(80);
		assert.equal(clockReads, 2, "下一帧也只应读一次钟");
		assert.notEqual(next[0], lines[0], "帧推进后标题动画应继续变化");

		const readsBeforeDirect = clockReads;
		blockHeaderLine(spec, layout, { running: true, startedAt, now });
		assert.equal(clockReads, readsBeforeDirect, "显式传 now 的 blockHeaderLine 不应另读钟");
	} finally {
		Date.now = realNow;
	}
});
