/** 信息条的会话级估算器。不存正文、不读时钟；由消息事件和共享节拍驱动。 */

const SPEED_WINDOW_MS = 3_000;
const STREAM_IDLE_MS = 2_000;
const SPEED_SAMPLE_BUCKET_MS = 100;
const MIN_LIVE_SPAN_MS = 500;
const MIN_AVERAGE_SPAN_MS = 200;
const MIN_CALIBRATION_CHARS = 40;
const MAX_CALIBRATED_MODELS = 16;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u;

interface Sample {
	at: number;
	output: number;
}

interface Stream {
	startedAt: number;
	calibrationKey: string | undefined;
	factor: number;
	chars: number;
	baseEstimate: number;
	pendingEstimate: number;
	reported: number;
	output: number;
	firstAt: number | undefined;
	recent: Sample[];
	speed: number | undefined;
	sampledAt: number | undefined;
}

function reportedCount(output: number | undefined): number {
	return output !== undefined && Number.isFinite(output) && output > 0 ? output : 0;
}

/** 保留窗口边界两侧的采样点，供窗口分母和起始计数对齐。 */
function pruneWindow(recent: Sample[], cutoff: number): void {
	while (recent.length > 1 && recent[1]!.at <= cutoff) recent.shift();
}

/** 除首个基准外，同一 100 ms 桶只留最新累计样本。 */
function recordProgress(stream: Stream, now: number): void {
	const { recent } = stream;
	const last = recent.at(-1);
	if (last && now - last.at >= STREAM_IDLE_MS) {
		recent.length = 0;
		stream.speed = stream.sampledAt = undefined;
	}
	const sample = { at: now, output: stream.output };
	if (last && recent.length > 1 && Math.floor(last.at / SPEED_SAMPLE_BUCKET_MS) === Math.floor(now / SPEED_SAMPLE_BUCKET_MS)) {
		recent[recent.length - 1] = sample;
	} else {
		recent.push(sample);
	}
	pruneWindow(recent, now - SPEED_WINDOW_MS);
}

export class TpsEstimator {
	private stream: Stream | undefined;
	private readonly factors = new Map<string, number>();
	private turnTokens = 0;
	private turnStreamMs = 0;
	private firstOutputLatency: number | undefined;

	get streamStartedAt(): number | undefined { return this.stream?.startedAt; }
	get liveOutput(): number { return this.stream?.output ?? 0; }
	get liveSpeed(): number | undefined { return this.stream?.speed; }
	get ttftMs(): number | undefined { return this.firstOutputLatency; }
	get turnSpeed(): number | undefined {
		return this.turnStreamMs > 0 ? this.turnTokens * 1_000 / this.turnStreamMs : undefined;
	}

	reset(): void {
		this.stream = undefined;
		this.factors.clear();
		this.startTurn();
	}

	startTurn(): void {
		this.firstOutputLatency = undefined;
		this.turnTokens = this.turnStreamMs = 0;
	}

	startMessage(now: number, calibrationKey: string | undefined, output?: number): void {
		const reported = reportedCount(output);
		this.stream = {
			startedAt: now, calibrationKey, factor: this.factors.get(calibrationKey ?? "") ?? 1,
			chars: 0, baseEstimate: 0, pendingEstimate: 0, reported, output: reported,
			firstAt: undefined, recent: [], speed: undefined, sampledAt: undefined,
		};
	}

	/** delta 为 undefined 时只是控制事件：可补计数，但不据此推断生成时刻。 */
	observe(now: number, delta: string | undefined, output: number | undefined, turnStartedAt: number | undefined): void {
		const stream = this.stream;
		if (!stream) return;
		let estimate = 0;
		for (const char of delta ?? "") {
			stream.chars++;
			estimate += char.charCodeAt(0) < 128 ? 0.25 : CJK.test(char) ? 1 : 0.5;
		}
		stream.baseEstimate += estimate;
		const reported = reportedCount(output);
		const advanced = reported > stream.reported;
		if (advanced) {
			stream.reported = reported;
			stream.pendingEstimate = 0;
		} else {
			stream.pendingEstimate += estimate * stream.factor;
		}
		// 稀疏实报只重新锚定计数；实时显示不倒退，结束时才允许修正。
		stream.output = Math.max(stream.output, stream.reported + stream.pendingEstimate);
		if (delta === undefined || (estimate === 0 && !advanced)) return;
		stream.firstAt ??= now;
		if (turnStartedAt !== undefined) this.firstOutputLatency ??= Math.max(0, now - turnStartedAt);
		recordProgress(stream, now);
	}

	/** 只在共享节拍更新平滑值；时间权重不随 provider 的分块次数改变。 */
	sampleSpeed(now: number): void {
		const stream = this.stream;
		if (!stream) return;
		const { recent } = stream;
		const last = recent.at(-1);
		const cutoff = now - SPEED_WINDOW_MS;
		pruneWindow(recent, cutoff);
		const first = recent[0];
		const from = Math.max(first?.at ?? now, cutoff);
		if (!first || !last || last.at - from < MIN_LIVE_SPAN_MS || now - last.at >= STREAM_IDLE_MS) {
			stream.speed = stream.sampledAt = undefined;
			return;
		}
		// 窗口切在两个累计样本之间时，线性估算边界处的计数。
		const next = recent[1];
		const baseline = from > first.at && next
			? first.output + (next.output - first.output) * (from - first.at) / (next.at - first.at)
			: first.output;
		const raw = (last.output - baseline) * 1_000 / (now - from);
		if (raw <= 0) {
			stream.speed = stream.sampledAt = undefined;
			return;
		}
		const weight = stream.sampledAt === undefined ? 1 : 1 - 0.7 ** ((now - stream.sampledAt) / SPEED_SAMPLE_BUCKET_MS);
		stream.speed = (stream.speed ?? raw) * (1 - weight) + raw * weight;
		stream.sampledAt = now;
	}

	/** 实报优先落账；没有可用流式时间的消息只计 token，不计入整轮速度。 */
	endMessage(output: number | undefined, canMeasure: boolean): number {
		const stream = this.stream;
		if (!stream) return 0;
		this.stream = undefined;
		const reported = reportedCount(output);
		const settled = reported || stream.output;
		if (canMeasure) {
			const { firstAt, recent } = stream;
			const last = recent.at(-1);
			if (firstAt !== undefined && last && last.at - firstAt >= MIN_AVERAGE_SPAN_MS && settled > 0) {
				this.turnTokens += settled;
				this.turnStreamMs += last.at - firstAt;
			}
			const { calibrationKey } = stream;
			if (calibrationKey !== undefined && stream.chars >= MIN_CALIBRATION_CHARS && reported > 0) {
				const measured = Math.max(0.4, Math.min(3, reported / stream.baseEstimate));
				const factor = this.factors.has(calibrationKey) ? 0.7 * stream.factor + 0.3 * measured : measured;
				this.factors.delete(calibrationKey);
				this.factors.set(calibrationKey, factor);
				if (this.factors.size > MAX_CALIBRATED_MODELS) this.factors.delete(this.factors.keys().next().value!);
			}
		}
		return settled;
	}

	stopStreaming(): void {
		this.stream = undefined;
	}
}
