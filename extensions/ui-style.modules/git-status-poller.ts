/**
 * 状态栏的 git 状态轮询：缓存、TTL、失败退避、旧 cwd 回调与 dispose。
 * 不接触 TUI / theme；调用方同步 read 缓存，收到 onUpdate 再重绘。
 */
import { execFile } from "node:child_process";

/** git 状态缓存时长：避免每帧都 fork 一个 git 进程。 */
export const GIT_STATUS_TTL_MS = 4000;
/** git status 失败/超时后的重试间隔（避免大仓库持续 fork+kill 循环）。 */
export const GIT_STATUS_ERROR_TTL_MS = 15_000;

export interface GitStatus {
	changed: number;
	ahead: number;
	behind: number;
}

export type GitStatusExec = (
	cwd: string,
	callback: (error: unknown, stdout: string) => void,
) => void;

export interface GitStatusPollerOptions {
	exec?: GitStatusExec;
	now?: () => number;
	onUpdate?: (status: GitStatus | null) => void;
}

function defaultExec(cwd: string, callback: (error: unknown, stdout: string) => void): void {
	execFile(
		"git",
		["status", "--porcelain=v1", "-b"],
		{ cwd, encoding: "utf8", timeout: 1500, windowsHide: true },
		(error, stdout) => callback(error, stdout),
	);
}

function parseGitStatus(output: string): GitStatus {
	const lines = output.split(/\r?\n/);
	const header = lines[0]?.startsWith("## ") ? lines[0].slice(3) : "";
	const changed = lines.slice(1).filter((line) => line.trim() !== "").length;
	const ahead = Number(/ahead (\d+)/.exec(header)?.[1] ?? 0);
	const behind = Number(/behind (\d+)/.exec(header)?.[1] ?? 0);
	return { changed, ahead, behind };
}

export class GitStatusPoller {
	private value: GitStatus | null | undefined;
	private cwd: string | undefined;
	private at = 0;
	private pending = false;
	/** 飞行中请求的序号：只有"当前这位"回来才允许复位 pending。 */
	private pendingId = 0;
	/** 请求序号自增源。 */
	private seq = 0;
	/** 上一次请求是否失败/超时：失败后用更长的重试间隔。 */
	private failed = false;
	private disposed = false;
	private readonly exec: GitStatusExec;
	private readonly now: () => number;
	private readonly onUpdate: (status: GitStatus | null) => void;

	constructor(options: GitStatusPollerOptions = {}) {
		this.exec = options.exec ?? defaultExec;
		this.now = options.now ?? Date.now;
		this.onUpdate = options.onUpdate ?? (() => {});
	}

	/** 返回当前 cwd 的缓存值；缓存过期时在后台发起一次刷新。 */
	read(cwd: string): GitStatus | null | undefined {
		const now = this.now();
		if (this.cwd !== cwd) {
			this.cwd = cwd;
			this.value = undefined;
			this.at = 0;
			this.failed = false;
			this.pending = false;
			this.pendingId = 0;
		}

		const ttl = this.failed ? GIT_STATUS_ERROR_TTL_MS : GIT_STATUS_TTL_MS;
		const stale = this.value === undefined || now - this.at >= ttl;
		if (!this.disposed && !this.pending && stale) {
			this.pending = true;
			const requestId = ++this.seq;
			this.pendingId = requestId;
			const requestCwd = cwd;
			this.exec(cwd, (error, stdout) => {
				if (this.disposed || this.pendingId !== requestId) return;
				this.pending = false;
				this.pendingId = 0;
				if (this.cwd !== requestCwd) return;
				this.at = this.now();
				this.failed = Boolean(error);
				this.value = error ? null : parseGitStatus(stdout);
				this.onUpdate(this.value);
			});
		}
		return this.value;
	}

	dispose(): void {
		this.disposed = true;
		this.pending = false;
		this.pendingId = 0;
	}
}
