"use client";

import { useEffect, useMemo, useState } from "react";

import type {
  ExtractedMetrics,
  HeuristicScore,
  HookAnalysis,
  ModelProvider,
  TikTokContextInput,
  ViralityAnalysis,
} from "@/lib/types";

const MODEL_OPTIONS: Array<{ id: ModelProvider; label: string; description: string }> = [
  {
    id: "openai",
    label: "OpenAI",
    description: "Balanced reasoning for metric and script analysis.",
  },
  {
    id: "gemini",
    label: "Gemini",
    description: "Strong multimodal reading across uploaded screenshots.",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    description: "Detailed narrative feedback with tactical refinements.",
  },
];

const METRIC_LABELS: Array<{ key: keyof TikTokContextInput; label: string }> = [
  { key: "views", label: "Views" },
  { key: "likes", label: "Likes" },
  { key: "comments", label: "Comments" },
  { key: "shares", label: "Shares" },
  { key: "saves", label: "Saves" },
  { key: "follows", label: "Follows" },
  { key: "completionRate", label: "Completion" },
  { key: "avgWatchTimeSec", label: "Avg Watch Time" },
  { key: "videoLengthSec", label: "Video Length" },
  { key: "retention3s", label: "3s Retention" },
  { key: "retention5s", label: "5s Retention" },
  { key: "postedAtMinutesAgo", label: "Posted" },
];

interface AnalyzeResponse {
  provider: ModelProvider;
  usedScreenshots: number;
  extractedMetrics: ExtractedMetrics;
  context: TikTokContextInput;
  heuristic: HeuristicScore;
  analysis: ViralityAnalysis;
}

interface TranscribeResponse {
  provider: ModelProvider;
  transcript: string;
  hookAnalysis: HookAnalysis;
  extractedMetrics: ExtractedMetrics | null;
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value);
}

function formatMetricValue(key: keyof TikTokContextInput, value: number): string {
  if (key === "completionRate" || key === "retention3s" || key === "retention5s") {
    return `${value.toFixed(1)}%`;
  }
  if (key === "avgWatchTimeSec" || key === "videoLengthSec") {
    return `${value.toFixed(1)}s`;
  }
  if (key === "postedAtMinutesAgo") {
    if (value >= 60) {
      return `${(value / 60).toFixed(1)}h ago`;
    }
    return `${Math.round(value)}m ago`;
  }
  return formatNumber(value);
}

function scoreTone(score: number): { label: string; colorClass: string } {
  if (score >= 75) {
    return { label: "High Viral Potential", colorClass: "text-emerald-700" };
  }
  if (score >= 55) {
    return { label: "Moderate Potential", colorClass: "text-amber-700" };
  }
  return { label: "Low-to-Moderate Potential", colorClass: "text-rose-700" };
}

export default function Home() {
  const [provider, setProvider] = useState<ModelProvider>("openai");
  const [screenshotFiles, setScreenshotFiles] = useState<File[]>([]);
  const [videoFile, setVideoFile] = useState<File | null>(null);

  const [analysisResult, setAnalysisResult] = useState<AnalyzeResponse | null>(null);
  const [transcriptResult, setTranscriptResult] = useState<TranscribeResponse | null>(null);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const screenshotPreviews = useMemo(
    () =>
      screenshotFiles.map((file) => ({
        name: file.name,
        url: URL.createObjectURL(file),
      })),
    [screenshotFiles],
  );

  useEffect(() => {
    return () => {
      screenshotPreviews.forEach((preview) => URL.revokeObjectURL(preview.url));
    };
  }, [screenshotPreviews]);

  const currentTone = analysisResult ? scoreTone(analysisResult.analysis.viralityScore) : null;

  async function runViralityAnalysis() {
    setIsAnalyzing(true);
    setError(null);

    try {
      if (!screenshotFiles.length) {
        throw new Error("Upload at least one TikTok analytics screenshot first.");
      }

      const payload = new FormData();
      payload.append("provider", provider);
      payload.append("context", JSON.stringify({ transcript: transcriptResult?.transcript }));
      screenshotFiles.forEach((file) => payload.append("screenshots", file));

      const response = await fetch("/api/analyze", {
        method: "POST",
        body: payload,
      });

      const data = await response.json();
      if (!response.ok) {
        const message =
          typeof data === "object" &&
          data !== null &&
          "error" in data &&
          typeof data.error === "string"
            ? data.error
            : "Unable to analyze virality right now.";
        throw new Error(message);
      }

      setAnalysisResult(data as AnalyzeResponse);
    } catch (analysisError) {
      setError(analysisError instanceof Error ? analysisError.message : "Analysis failed.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function runTranscriptionAndHooks() {
    setIsTranscribing(true);
    setError(null);

    try {
      if (!videoFile) {
        throw new Error("Upload a video before running transcription.");
      }

      const payload = new FormData();
      payload.append("provider", provider);
      payload.append("video", videoFile);
      screenshotFiles.forEach((file) => payload.append("screenshots", file));

      const response = await fetch("/api/transcribe", {
        method: "POST",
        body: payload,
      });

      const data = await response.json();
      if (!response.ok) {
        const message =
          typeof data === "object" &&
          data !== null &&
          "error" in data &&
          typeof data.error === "string"
            ? data.error
            : "Unable to transcribe video right now.";
        throw new Error(message);
      }

      setTranscriptResult(data as TranscribeResponse);
    } catch (transcriptionError) {
      setError(transcriptionError instanceof Error ? transcriptionError.message : "Transcription failed.");
    } finally {
      setIsTranscribing(false);
    }
  }

  return (
    <div className="mx-auto min-h-screen w-full max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <header className="fade-in-up mb-8 rounded-3xl border border-slate-200/70 bg-white/70 p-6 shadow-[0_24px_70px_-45px_rgba(15,23,42,0.55)] backdrop-blur md:p-8">
        <div className="soft-grid rounded-2xl border border-slate-200/80 bg-white/75 p-6 md:p-8">
          <p className="mb-3 inline-flex items-center rounded-full border border-teal-700/15 bg-teal-50 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-teal-800">
            TikTok Viral Score Studio
          </p>
          <h1 className="max-w-4xl text-3xl font-semibold leading-tight text-slate-900 md:text-5xl">
            Drop in screenshots and let the app auto-read your TikTok metrics.
          </h1>
          <p className="mt-4 max-w-3xl text-sm text-slate-600 md:text-base">
            No manual metric entry. Upload TikTok analytics screenshots and optionally a video. The app extracts metrics,
            estimates viral potential, and rewrites weak hooks.
          </p>
        </div>
      </header>

      <main className="grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
        <section className="glass-panel fade-in-up rounded-3xl p-5 md:p-7">
          <h2 className="text-2xl font-semibold text-slate-900">Upload Inputs</h2>
          <p className="mt-1 text-sm text-slate-600">Only uploads required. Metrics are auto-extracted from screenshots.</p>

          <div className="mt-6">
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.15em] text-slate-500">Model</p>
            <div className="grid gap-3 sm:grid-cols-3">
              {MODEL_OPTIONS.map((option) => {
                const active = provider === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setProvider(option.id)}
                    className={`rounded-2xl border px-4 py-3 text-left transition ${
                      active
                        ? "border-teal-700 bg-teal-50 shadow-[0_12px_25px_-20px_rgba(15,118,110,0.9)]"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <p className="font-semibold text-slate-900">{option.label}</p>
                    <p className="mt-1 text-xs text-slate-600">{option.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <label className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-4">
              <p className="text-sm font-semibold text-slate-900">Upload TikTok Analytics Screenshots</p>
              <p className="mt-1 text-xs text-slate-600">PNG, JPG, WEBP. Add multiple screenshots for better extraction.</p>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="mt-3 block w-full text-xs text-slate-600"
                onChange={(event) => setScreenshotFiles(Array.from(event.target.files || []))}
              />
              <p className="mt-2 text-xs text-slate-500">{screenshotFiles.length} screenshot(s) selected</p>
            </label>

            <label className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-4">
              <p className="text-sm font-semibold text-slate-900">Upload Video for Hook Analysis</p>
              <p className="mt-1 text-xs text-slate-600">MP4/MOV/WEBM up to 500MB for transcription.</p>
              <input
                type="file"
                accept="video/mp4,video/mov,video/quicktime,video/webm"
                className="mt-3 block w-full text-xs text-slate-600"
                onChange={(event) => setVideoFile(event.target.files?.[0] ?? null)}
              />
              <p className="mt-2 truncate text-xs text-slate-500">{videoFile ? videoFile.name : "No video selected"}</p>
            </label>
          </div>

          {screenshotPreviews.length > 0 && (
            <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4">
              {screenshotPreviews.map((preview) => (
                <div key={preview.url} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={preview.url} alt={preview.name} className="h-20 w-full object-cover" />
                </div>
              ))}
            </div>
          )}

          {error && <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={runViralityAnalysis}
              className="rounded-2xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isAnalyzing ? "Analyzing..." : "Analyze Virality Score"}
            </button>
            <button
              type="button"
              disabled={isTranscribing}
              onClick={runTranscriptionAndHooks}
              className="rounded-2xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-teal-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isTranscribing ? "Transcribing..." : "Transcribe + Optimize Hooks"}
            </button>
          </div>
        </section>

        <section className="space-y-6">
          <article className="glass-panel fade-in-up rounded-3xl p-5 md:p-7">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-2xl font-semibold text-slate-900">Virality Breakdown</h2>
              <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {provider}
              </span>
            </div>

            {!analysisResult ? (
              <p className="mt-4 text-sm text-slate-600">
                Upload screenshots and run analysis to get your virality score and auto-extracted metric breakdown.
              </p>
            ) : (
              <div className="mt-5 space-y-5">
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Virality Score</p>
                      <p className="text-4xl font-semibold text-slate-900">{Math.round(analysisResult.analysis.viralityScore)}</p>
                      {currentTone && <p className={`text-sm font-semibold ${currentTone.colorClass}`}>{currentTone.label}</p>}
                    </div>
                    <div className="text-right">
                      <p className="text-xs uppercase tracking-[0.14em] text-slate-500">Confidence</p>
                      <p className="text-xl font-semibold text-slate-800">{Math.round(analysisResult.analysis.confidence)}%</p>
                    </div>
                  </div>
                  <p className="mt-3 text-sm text-slate-700">{analysisResult.analysis.headline}</p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Auto-Extracted Metrics</h3>
                    <p className="text-xs font-semibold text-slate-700">
                      Extraction Confidence: {Math.round(analysisResult.extractedMetrics.confidence)}%
                    </p>
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {METRIC_LABELS.map((metric) => {
                      const value = analysisResult.extractedMetrics.context[metric.key];
                      if (typeof value !== "number") {
                        return null;
                      }

                      return (
                        <div key={metric.key} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{metric.label}</p>
                          <p className="text-sm font-semibold text-slate-900">{formatMetricValue(metric.key, value)}</p>
                        </div>
                      );
                    })}
                  </div>
                  {!!analysisResult.extractedMetrics.notes.length && (
                    <ul className="mt-3 space-y-1 text-xs text-slate-600">
                      {analysisResult.extractedMetrics.notes.map((note, index) => (
                        <li key={`${note}-${index}`}>• {note}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-slate-500">Signal Breakdown</h3>
                  <div className="mt-3 space-y-2">
                    {analysisResult.analysis.breakdown.map((item, index) => (
                      <div key={`${item.signal}-${index}`} className="rounded-xl border border-slate-200 bg-white p-3">
                        <div className="flex items-center justify-between gap-3">
                          <p className="font-semibold text-slate-900">{item.signal}</p>
                          <p className="text-sm font-semibold text-slate-700">
                            {Math.round(item.score)}/100 · {item.impact}
                          </p>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">{item.why}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">What Is Working</h4>
                    <ul className="mt-2 space-y-2 text-sm text-slate-700">
                      {analysisResult.analysis.whatIsWorking.map((item, index) => (
                        <li key={`${item}-${index}`}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">What Is Holding Back</h4>
                    <ul className="mt-2 space-y-2 text-sm text-slate-700">
                      {analysisResult.analysis.whatIsHoldingBack.map((item, index) => (
                        <li key={`${item}-${index}`}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">24-Hour Action Plan</h4>
                  <ul className="mt-2 space-y-2 text-sm text-slate-700">
                    {analysisResult.analysis.actions.map((item, index) => (
                      <li key={`${item}-${index}`}>• {item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Model Scenarios</h4>
                  <div className="mt-2 space-y-2">
                    {analysisResult.analysis.viralScenarios.map((scenario, index) => (
                      <div key={`${scenario.name}-${index}`} className="rounded-lg border border-slate-100 bg-slate-50 p-2">
                        <p className="text-sm font-semibold text-slate-900">
                          {scenario.name} · {Math.round(scenario.probability)}%
                        </p>
                        <p className="text-xs text-slate-600">{scenario.expectedOutcome}</p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-[11px] text-slate-500">{analysisResult.analysis.disclaimer}</p>
                </div>
              </div>
            )}
          </article>

          <article className="glass-panel fade-in-up rounded-3xl p-5 md:p-7">
            <h2 className="text-2xl font-semibold text-slate-900">Transcript + Hook Optimizer</h2>
            {!transcriptResult ? (
              <p className="mt-4 text-sm text-slate-600">
                Upload a video and run transcription to diagnose hook leakage and get rewritten openings.
              </p>
            ) : (
              <div className="mt-5 space-y-4">
                {transcriptResult.extractedMetrics && (
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-slate-500">
                      Screenshot Context Used
                    </h3>
                    <p className="mt-2 text-xs text-slate-600">
                      Hook analysis was informed by auto-extracted metrics (confidence {Math.round(transcriptResult.extractedMetrics.confidence)}%).
                    </p>
                  </div>
                )}

                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-slate-500">Hook Score</h3>
                    <p className="text-lg font-semibold text-slate-900">{Math.round(transcriptResult.hookAnalysis.hookScore)}/100</p>
                  </div>
                  <ul className="mt-2 space-y-2 text-sm text-slate-700">
                    {transcriptResult.hookAnalysis.hookDiagnosis.map((item, index) => (
                      <li key={`${item}-${index}`}>• {item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-slate-500">Rewrite Hooks</h3>
                  <div className="mt-2 space-y-2">
                    {transcriptResult.hookAnalysis.rewriteHooks.map((rewrite, index) => (
                      <div key={`${rewrite.style}-${index}`} className="rounded-lg border border-slate-100 bg-slate-50 p-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{rewrite.style}</p>
                        <p className="mt-1 text-sm text-slate-800">{rewrite.hook}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-slate-500">Reworked Opening Script</h3>
                  <p className="mt-2 text-sm text-slate-700">{transcriptResult.hookAnalysis.openingScript}</p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-slate-500">Editing Fixes + CTA</h3>
                  <ul className="mt-2 space-y-2 text-sm text-slate-700">
                    {transcriptResult.hookAnalysis.editingFixes.map((item, index) => (
                      <li key={`${item}-${index}`}>• {item}</li>
                    ))}
                  </ul>
                  <p className="mt-3 rounded-lg bg-teal-50 px-3 py-2 text-sm font-semibold text-teal-900">
                    CTA: {transcriptResult.hookAnalysis.cta}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-slate-500">Transcript</h3>
                  <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap text-sm text-slate-700">
                    {transcriptResult.transcript}
                  </p>
                </div>
              </div>
            )}
          </article>
        </section>
      </main>
    </div>
  );
}
