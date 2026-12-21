/**
 * 十二、启动页（logo + 上下文 / 技能 / 扩展资源清单）——**只剩生命周期接线**。
 *
 * 三件事已经各归其位（工单 04）：
 *   - 扫描（读盘 / 解析 settings / 技能树及已安装包的扩展）→ `resource-scan.ts`
 *   - 按 cwd 和项目可信状态缓存扫描 → `resource-cache.ts`
 *   - logo 与清单的渲染、`StartupHeader` → `startup-view.ts`
 *
 * 这里只负责：session_start 时拿缓存或触发扫描、把结果喂给 header、reload 时清缓存。
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { cachedStartupData, clearStartupCache, getStartupData } from "./resource-cache.ts";
import type { StartupData } from "./resource-scan.ts";
import { StartupHeader } from "./startup-view.ts";

function setupStartupHeader(pi: ExtensionAPI): void {
	// 每次 session_start +1：扫描完成时如果会话已经换掉，就别再动 header。
	let generation = 0;

	pi.on("session_start", (_event, ctx: ExtensionContext) => {
		if (ctx.mode !== "tui") return;
		const current = ++generation;

		const cwd = ctx.sessionManager.getCwd() || ctx.cwd;
		const projectTrusted = ctx.isProjectTrusted?.() === true;
		const cached = cachedStartupData(cwd, projectTrusted);
		let header: StartupHeader | undefined;
		let tui: TUI | undefined;
		// 扫描可能先于工厂完成（工厂不一定同步被调）：把最新结果留在闭包里，
		// 工厂真正创建组件时再补一次，不能靠"工厂已经同步跑过"这个隐含前提。
		let latest: StartupData | undefined;
		ctx.ui.setHeader((ui, theme) => {
			tui = ui;
			header = new StartupHeader(theme);
			const initial = cached ?? latest;
			if (initial) header.setData(initial);
			return header;
		});
		if (cached) return;

		void getStartupData(cwd, { projectTrusted })
			.then((data) => {
				if (current !== generation) return;
				latest = data;
				if (header === undefined) return;
				header.setData(data);
				tui?.requestRender();
			})
			.catch(() => {
				// 扫描失败就保持骨架，不影响会话本身。
			});
	});

	pi.on("session_shutdown", (event) => {
		generation++;
		// reload 会重新加载扩展，技能/扩展清单可能变了 → 丢掉缓存
		if (event.reason === "reload") {
			clearStartupCache();
		}
	});
}


export { setupStartupHeader };
