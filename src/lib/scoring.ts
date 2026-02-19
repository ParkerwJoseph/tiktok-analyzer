import type { HeuristicScore, TikTokContextInput, WeightedSignal } from "@/lib/types";

const WEIGHTS = {
  retention: 0.35,
  completion: 0.2,
  savesAndShares: 0.2,
  comments: 0.1,
  follows: 0.1,
  likes: 0.05,
} as const;

function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

function ratioToPercent(numerator?: number, denominator?: number): number | null {
  if (!numerator || !denominator || denominator <= 0) {
    return null;
  }
  return (numerator / denominator) * 100;
}

function scoreRate(value: number, low: number, mid: number, high: number): number {
  if (value <= 0) {
    return 0;
  }
  if (value <= low) {
    return (value / low) * 40;
  }
  if (value <= mid) {
    return 40 + ((value - low) / (mid - low)) * 30;
  }
  if (value <= high) {
    return 70 + ((value - mid) / (high - mid)) * 25;
  }
  return clamp(95 + Math.log10(value / high + 1) * 5);
}

function average(values: number[]): number | null {
  if (!values.length) {
    return null;
  }
  const total = values.reduce((sum, value) => sum + value, 0);
  return total / values.length;
}

export function calculateHeuristicScore(input: TikTokContextInput): HeuristicScore {
  const views = input.views;
  const likeRate = ratioToPercent(input.likes, views);
  const commentRate = ratioToPercent(input.comments, views);
  const shareRate = ratioToPercent(input.shares, views);
  const saveRate = ratioToPercent(input.saves, views);
  const followRate = ratioToPercent(input.follows, views);

  const retentionSignals: number[] = [];
  if (typeof input.avgWatchTimeSec === "number" && typeof input.videoLengthSec === "number" && input.videoLengthSec > 0) {
    retentionSignals.push((input.avgWatchTimeSec / input.videoLengthSec) * 100);
  }
  if (typeof input.retention3s === "number") {
    retentionSignals.push(input.retention3s);
  }
  if (typeof input.retention5s === "number") {
    retentionSignals.push(input.retention5s);
  }

  const retentionScore = average(retentionSignals);
  const completionScore = typeof input.completionRate === "number" ? input.completionRate : null;

  const normalizedSignals: Array<WeightedSignal | null> = [
    typeof retentionScore === "number"
      ? {
          signal: "Retention",
          weight: WEIGHTS.retention,
          score: scoreRate(retentionScore, 35, 55, 75),
          contribution: 0,
          reason: "Early retention and average watch depth strongly impact distribution.",
        }
      : null,
    typeof completionScore === "number"
      ? {
          signal: "Completion Rate",
          weight: WEIGHTS.completion,
          score: scoreRate(completionScore, 40, 60, 80),
          contribution: 0,
          reason: "More completed views generally expand second-wave recommendations.",
        }
      : null,
    typeof shareRate === "number" || typeof saveRate === "number"
      ? {
          signal: "Shares + Saves",
          weight: WEIGHTS.savesAndShares,
          score: average(
            [
              typeof shareRate === "number" ? scoreRate(shareRate, 0.4, 1, 2) : null,
              typeof saveRate === "number" ? scoreRate(saveRate, 0.3, 0.8, 1.8) : null,
            ].filter((value): value is number => typeof value === "number"),
          ) ?? 0,
          contribution: 0,
          reason: "Shares and saves are high-intent actions that often correlate with virality.",
        }
      : null,
    typeof commentRate === "number"
      ? {
          signal: "Comment Rate",
          weight: WEIGHTS.comments,
          score: scoreRate(commentRate, 0.5, 1.2, 2),
          contribution: 0,
          reason: "Comment velocity can indicate compelling content and improve ranking.",
        }
      : null,
    typeof followRate === "number"
      ? {
          signal: "Follow Conversion",
          weight: WEIGHTS.follows,
          score: scoreRate(followRate, 0.1, 0.3, 0.8),
          contribution: 0,
          reason: "Follow actions signal creator-level value and support recurring distribution.",
        }
      : null,
    typeof likeRate === "number"
      ? {
          signal: "Like Rate",
          weight: WEIGHTS.likes,
          score: scoreRate(likeRate, 3, 6, 10),
          contribution: 0,
          reason: "Likes are useful but generally less predictive than retention and sharing.",
        }
      : null,
  ];

  const activeSignals = normalizedSignals.filter((signal): signal is WeightedSignal => Boolean(signal));
  const activeWeight = activeSignals.reduce((sum, signal) => sum + signal.weight, 0);

  const weightedSignals = activeSignals.map((signal) => {
    const normalizedWeight = signal.weight / activeWeight;
    const contribution = normalizedWeight * signal.score;
    return {
      ...signal,
      weight: Number((normalizedWeight * 100).toFixed(1)),
      contribution: Number(contribution.toFixed(2)),
    };
  });

  const totalScore = clamp(
    weightedSignals.reduce((sum, signal) => sum + signal.contribution, 0),
  );

  const confidence = clamp((weightedSignals.length / 6) * 100);
  const summary =
    weightedSignals.length === 0
      ? "No direct numeric metrics were supplied, so scoring confidence is low."
      : `Calculated from ${weightedSignals.length} measurable TikTok performance signals.`;

  return {
    totalScore: Number(totalScore.toFixed(1)),
    confidence: Number(confidence.toFixed(1)),
    signals: weightedSignals,
    summary,
  };
}

export function blendScores(modelScore: number, heuristicScore: HeuristicScore): number {
  if (!Number.isFinite(modelScore)) {
    return heuristicScore.totalScore;
  }

  const heuristicWeight = heuristicScore.signals.length ? 0.35 : 0;
  const modelWeight = 1 - heuristicWeight;
  return clamp(Number((modelScore * modelWeight + heuristicScore.totalScore * heuristicWeight).toFixed(1)));
}
