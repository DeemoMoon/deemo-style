/** `/context` 捕获状态机：发送前快照、原始 usage、消息实报与旧会话/失败清理。 */
import { isRecord } from "./pi-shapes.ts";
import {
	calibrateSnapshot,
	parseRequestSnapshot,
	type ContextSnapshot,
	type SnapshotOptions,
} from "./context-snapshot.ts";

export interface ContextModelIdentity {
	provider?: string;
	api?: string;
	id?: string;
}

export interface ContextRequestInput {
	sessionId: string;
	payload: unknown;
	options: SnapshotOptions;
	model?: ContextModelIdentity;
}

export interface ContextMessageInput {
	sessionId: string;
	message: unknown;
	currentModel?: ContextModelIdentity;
}

export interface ContextCaptureView {
	snapshot?: ContextSnapshot;
	reportedInput?: number;
}

interface StoredSnapshot {
	sessionId: string;
	snapshot: ContextSnapshot;
	model?: ContextModelIdentity;
}

interface ReportedInput {
	sessionId: string;
	tokens?: number;
}

function messageInputTokens(usage: unknown): number | undefined {
	if (!isRecord(usage)) return undefined;
	const input = usage.input;
	const cacheRead = usage.cacheRead;
	const cacheWrite = usage.cacheWrite;
	if (typeof input !== "number" || !Number.isFinite(input) || input < 0) return undefined;
	const read = typeof cacheRead === "number" && Number.isFinite(cacheRead) && cacheRead >= 0 ? cacheRead : 0;
	const write = typeof cacheWrite === "number" && Number.isFinite(cacheWrite) && cacheWrite >= 0 ? cacheWrite : 0;
	const total = input + read + write;
	return Number.isSafeInteger(total) ? total : undefined;
}

/** 从服务商流事件读取输入 token 与响应 ID；不同协议字段不同。 */
function streamInputUsage(event: unknown): { input: number; responseId?: string } | undefined {
	if (!isRecord(event)) return undefined;
	const data = event.data;
	if (!isRecord(data)) return undefined;
	if (data.type === "response.completed" && isRecord(data.response) && isRecord(data.response.usage)) {
		const input = data.response.usage.input_tokens;
		if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 0) return undefined;
		return { input, responseId: typeof data.response.id === "string" ? data.response.id : undefined };
	}
	if (isRecord(data.usage)) {
		const input = data.usage.prompt_tokens;
		if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 0) return undefined;
		return { input, responseId: typeof data.id === "string" ? data.id : undefined };
	}
	return undefined;
}

/** 比较 provider/api/model 三字段；缺失字段不拒绝。 */
function matchesModel(expected: ContextModelIdentity | undefined, actual: Record<string, unknown>): boolean {
	if (expected?.provider !== undefined && typeof actual.provider === "string" && actual.provider !== expected.provider) return false;
	if (expected?.api !== undefined && typeof actual.api === "string" && actual.api !== expected.api) return false;
	if (expected?.id !== undefined && typeof actual.model === "string" && actual.model !== expected.id) return false;
	return true;
}

export class ContextCapture {
	private pending: StoredSnapshot | undefined;
	private current: StoredSnapshot | undefined;
	private reported: ReportedInput | undefined;
	private pendingReportedInputTokens: number | undefined;
	private pendingReportedResponseId: string | undefined;

	reset(): void {
		this.pending = undefined;
		this.current = undefined;
		this.reported = undefined;
		this.pendingReportedInputTokens = undefined;
		this.pendingReportedResponseId = undefined;
	}

	beginRequest(input: ContextRequestInput): void {
		const snapshot = parseRequestSnapshot(input.payload, input.options);
		this.pending = snapshot ? {
			sessionId: input.sessionId,
			snapshot,
			model: input.model,
		} : undefined;
		this.current = undefined;
		this.reported = undefined;
		this.pendingReportedInputTokens = undefined;
		this.pendingReportedResponseId = undefined;
	}

	observeStreamUsage(event: unknown, currentModel?: ContextModelIdentity): void {
		const usage = streamInputUsage(event);
		if (!usage || !isRecord(event)) return;
		if (this.pending) {
			if (!matchesModel(this.pending.model, event)) return;
		} else if (!matchesModel(currentModel, event)) {
			return;
		}
		this.pendingReportedInputTokens = usage.input;
		this.pendingReportedResponseId = usage.responseId;
	}

	completeMessage(input: ContextMessageInput): void {
		const message = input.message;
		if (!isRecord(message) || message.role !== "assistant") return;
		const sessionId = input.sessionId;
		const failed = message.stopReason === "error" || message.stopReason === "aborted";
		if (failed) {
			this.reset();
			return;
		}
		const pendingMatches = Boolean(this.pending && this.pending.sessionId === sessionId && matchesModel(this.pending.model, message));
		const rawMatches = this.pending
			? pendingMatches && (!this.pendingReportedResponseId || !message.responseId || this.pendingReportedResponseId === message.responseId)
			: true;
		const reportedInput = (rawMatches ? this.pendingReportedInputTokens : undefined) ?? messageInputTokens(message.usage);
		this.reported = { sessionId, tokens: reportedInput };
		if (pendingMatches && this.pending && !this.pending.snapshot.partial) {
			this.current = { sessionId, snapshot: calibrateSnapshot(this.pending.snapshot, reportedInput) };
		} else {
			this.current = undefined;
		}
		this.pending = undefined;
		this.pendingReportedInputTokens = undefined;
		this.pendingReportedResponseId = undefined;
	}

	view(sessionId: string): ContextCaptureView {
		const active = this.pending?.sessionId === sessionId ? this.pending : this.current?.sessionId === sessionId ? this.current : undefined;
		return {
			snapshot: active?.snapshot.partial ? undefined : active?.snapshot,
			reportedInput: this.reported?.sessionId === sessionId ? this.reported.tokens : undefined,
		};
	}
}
