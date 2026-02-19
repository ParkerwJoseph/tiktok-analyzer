import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenerativeAI } from "@google/generative-ai";
import ffmpegPath from "ffmpeg-static";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { constants as fsConstants, createReadStream } from "node:fs";
import { createRequire } from "node:module";
import { access, mkdir, open, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, isAbsolute, join, resolve } from "node:path";
import OpenAI from "openai";
import { z } from "zod";

import type {
  ExtractedMetrics,
  HeuristicScore,
  HookAnalysis,
  ImagePayload,
  ModelProvider,
  TikTokContextInput,
  ViralityAnalysis,
} from "@/lib/types";

const viralitySchema = z.object({
  viralityScore: z.coerce.number().min(0).max(100),
  confidence: z.coerce.number().min(0).max(100),
  headline: z.string().min(5).max(180),
  breakdown: z
    .array(
      z.object({
        signal: z.string().min(2).max(60),
        score: z.coerce.number().min(0).max(100),
        impact: z.enum(["High", "Medium", "Low"]),
        why: z.string().min(8).max(240),
      }),
    )
    .min(3)
    .max(8),
  whatIsWorking: z.array(z.string().min(4).max(240)).min(2).max(8),
  whatIsHoldingBack: z.array(z.string().min(4).max(240)).min(2).max(8),
  actions: z.array(z.string().min(6).max(240)).min(3).max(8),
  viralScenarios: z
    .array(
      z.object({
        name: z.string().min(2).max(50),
        probability: z.coerce.number().min(0).max(100),
        expectedOutcome: z.string().min(8).max(220),
      }),
    )
    .min(2)
    .max(4),
  disclaimer: z.string().min(8).max(220),
});

const hookSchema = z.object({
  hookScore: z.coerce.number().min(0).max(100),
  hookDiagnosis: z.array(z.string().min(5).max(220)).min(2).max(8),
  rewriteHooks: z
    .array(
      z.object({
        style: z.string().min(2).max(40),
        hook: z.string().min(6).max(220),
      }),
    )
    .min(4)
    .max(10),
  openingScript: z.string().min(20).max(600),
  editingFixes: z.array(z.string().min(6).max(200)).min(3).max(8),
  cta: z.string().min(4).max(120),
});

const extractionSchema = z.object({
  views: z.coerce.number().nonnegative().nullable().optional(),
  likes: z.coerce.number().nonnegative().nullable().optional(),
  comments: z.coerce.number().nonnegative().nullable().optional(),
  shares: z.coerce.number().nonnegative().nullable().optional(),
  saves: z.coerce.number().nonnegative().nullable().optional(),
  follows: z.coerce.number().nonnegative().nullable().optional(),
  completionRate: z.coerce.number().min(0).max(100).nullable().optional(),
  avgWatchTimeSec: z.coerce.number().nonnegative().nullable().optional(),
  videoLengthSec: z.coerce.number().positive().nullable().optional(),
  retention3s: z.coerce.number().min(0).max(100).nullable().optional(),
  retention5s: z.coerce.number().min(0).max(100).nullable().optional(),
  postedAtMinutesAgo: z.coerce.number().nonnegative().nullable().optional(),
  confidence: z.coerce.number().min(0).max(100),
  notes: z.array(z.string().min(3).max(220)).default([]),
});

const OPENAI_MODEL = process.env.OPENAI_MODEL ?? "gpt-4o-mini";
const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "";
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL ?? "claude-3-5-sonnet-latest";
const OPENAI_TRANSCRIPTION_MODEL = process.env.OPENAI_TRANSCRIPTION_MODEL ?? "gpt-4o-mini-transcribe";
const MAX_TRANSCRIPTION_PART_BYTES = 24 * 1024 * 1024;
const TRANSCRIPTION_SEGMENT_SECONDS = 8 * 60;
const require = createRequire(import.meta.url);
const GEMINI_FALLBACK_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
];

const MIME_TO_EXTENSION: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-matroska": "mkv",
  "video/avi": "avi",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/webm": "webm",
};

const TRACKED_SIGNAL_KEYS: Array<keyof TikTokContextInput> = [
  "views",
  "likes",
  "comments",
  "shares",
  "saves",
  "follows",
  "completionRate",
  "avgWatchTimeSec",
  "videoLengthSec",
  "retention3s",
  "retention5s",
];

function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

function requireProviderKey(provider: ModelProvider): void {
  if (provider === "openai" && !process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is missing.");
  }
  if (provider === "gemini" && !process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is missing.");
  }
  if (provider === "anthropic" && !process.env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY is missing.");
  }
}

function parseJsonLoose<T>(raw: string, schema: z.ZodSchema<T>): T | null {
  const attempts: string[] = [raw.trim()];
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    attempts.push(fenced[1].trim());
  }
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    attempts.push(raw.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of attempts) {
    if (!candidate) {
      continue;
    }
    try {
      const parsed = JSON.parse(candidate);
      return schema.parse(parsed);
    } catch {
      continue;
    }
  }

  return null;
}

function toOptionalNumber(value: number | null | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  return value;
}

function normalizeGeminiModelName(name: string): string {
  return name.startsWith("models/") ? name.slice("models/".length) : name;
}

function looksLikeMissingGeminiModelError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    message.includes("404") &&
    message.includes("model") &&
    (message.includes("not found") || message.includes("not supported for generatecontent"))
  );
}

function rankGeminiModel(name: string): number {
  const lowered = name.toLowerCase();
  if (lowered.includes("2.5") && lowered.includes("flash")) {
    return 100;
  }
  if (lowered.includes("2.0") && lowered.includes("flash")) {
    return 90;
  }
  if (lowered.includes("1.5") && lowered.includes("flash")) {
    return 80;
  }
  if (lowered.includes("1.5") && lowered.includes("pro")) {
    return 70;
  }
  if (lowered.includes("flash")) {
    return 60;
  }
  if (lowered.includes("pro")) {
    return 50;
  }
  return 10;
}

async function fetchGeminiGenerateContentModels(apiKey: string): Promise<string[]> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
    { method: "GET" },
  );

  if (!response.ok) {
    return [];
  }

  const data = (await response.json()) as {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  };

  if (!Array.isArray(data.models)) {
    return [];
  }

  const names = data.models
    .filter((model) => model.supportedGenerationMethods?.includes("generateContent"))
    .map((model) => model.name)
    .filter((name): name is string => typeof name === "string" && name.length > 0)
    .map((name) => normalizeGeminiModelName(name));

  return names.sort((a, b) => rankGeminiModel(b) - rankGeminiModel(a));
}

function getExtensionFromFile(file: File): string {
  const fileExtension = extname(file.name).replace(".", "").toLowerCase();
  if (fileExtension) {
    return fileExtension;
  }

  const mimeExtension = MIME_TO_EXTENSION[file.type.toLowerCase()];
  if (mimeExtension) {
    return mimeExtension;
  }

  return "bin";
}

let cachedFfmpegBinaryPath: string | null = null;
let cachedGeminiModelName: string | null = null;

function canExecuteFromPath(command: string): boolean {
  const result = spawnSync(command, ["-version"], { stdio: "ignore" });
  return result.status === 0;
}

async function fileIsExecutable(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveFfmpegBinaryPath(): Promise<string> {
  if (cachedFfmpegBinaryPath) {
    return cachedFfmpegBinaryPath;
  }

  const dynamicCandidates = new Set<string>();
  if (process.env.FFMPEG_PATH) {
    dynamicCandidates.add(process.env.FFMPEG_PATH);
  }

  try {
    const runtimeStaticPath = require("ffmpeg-static");
    if (typeof runtimeStaticPath === "string" && runtimeStaticPath.length > 0) {
      dynamicCandidates.add(runtimeStaticPath);
    }
  } catch {
    // Fall through to other candidates.
  }

  if (typeof ffmpegPath === "string" && ffmpegPath.length > 0) {
    dynamicCandidates.add(ffmpegPath);
  }

  const expandedCandidates = new Set<string>();
  for (const candidate of dynamicCandidates) {
    expandedCandidates.add(candidate);
    if (candidate.startsWith("/ROOT/")) {
      expandedCandidates.add(candidate.replace(/^\/ROOT/, process.cwd()));
    }
  }

  for (const candidate of expandedCandidates) {
    const absolutePath = isAbsolute(candidate) ? candidate : resolve(candidate);
    if (await fileIsExecutable(absolutePath)) {
      cachedFfmpegBinaryPath = absolutePath;
      return absolutePath;
    }
  }

  if (canExecuteFromPath("ffmpeg")) {
    cachedFfmpegBinaryPath = "ffmpeg";
    return "ffmpeg";
  }

  throw new Error(
    "FFmpeg binary not found. Install ffmpeg or set FFMPEG_PATH to a valid ffmpeg executable.",
  );
}

interface PreparedTranscriptionAudio {
  audioPath: string;
  cleanup: () => Promise<void>;
}

async function runFfmpeg(binaryPath: string, args: string[], errorPrefix: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const ffmpeg = spawn(binaryPath, args);

    let stderr = "";
    ffmpeg.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    ffmpeg.on("error", (error) => {
      reject(error);
    });

    ffmpeg.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`${errorPrefix}. ffmpeg exited with code ${code}: ${stderr}`));
    });
  });
}

async function writeFileFromUpload(file: File, outputPath: string): Promise<void> {
  const fileHandle = await open(outputPath, "w");
  const reader = file.stream().getReader();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      if (value) {
        await fileHandle.write(value);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    await fileHandle.close();
  }
}

async function convertVideoToMp3Path(videoFile: File): Promise<PreparedTranscriptionAudio> {
  const binaryPath = await resolveFfmpegBinaryPath();
  const id = randomUUID();

  const inputPath = join(tmpdir(), `tiktok-video-${id}.${getExtensionFromFile(videoFile)}`);
  const outputPath = join(tmpdir(), `tiktok-audio-${id}.mp3`);

  try {
    await writeFileFromUpload(videoFile, inputPath);
    await runFfmpeg(
      binaryPath,
      [
        "-y",
        "-i",
        inputPath,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-b:a",
        "96k",
        outputPath,
      ],
      "Video to audio conversion failed",
    );
  } catch (error) {
    await Promise.all([
      rm(inputPath, { force: true }).catch(() => undefined),
      rm(outputPath, { force: true }).catch(() => undefined),
    ]);
    throw error;
  }

  return {
    audioPath: outputPath,
    cleanup: async () => {
      await Promise.all([
        rm(inputPath, { force: true }).catch(() => undefined),
        rm(outputPath, { force: true }).catch(() => undefined),
      ]);
    },
  };
}

async function saveAudioUploadToPath(audioFile: File): Promise<PreparedTranscriptionAudio> {
  const id = randomUUID();
  const outputPath = join(tmpdir(), `tiktok-audio-upload-${id}.${getExtensionFromFile(audioFile)}`);

  try {
    await writeFileFromUpload(audioFile, outputPath);
  } catch (error) {
    await rm(outputPath, { force: true }).catch(() => undefined);
    throw error;
  }

  return {
    audioPath: outputPath,
    cleanup: async () => {
      await rm(outputPath, { force: true }).catch(() => undefined);
    },
  };
}

async function prepareTranscriptionAudio(file: File): Promise<PreparedTranscriptionAudio> {
  if (file.type.startsWith("video/")) {
    return convertVideoToMp3Path(file);
  }
  return saveAudioUploadToPath(file);
}

async function splitAudioIntoParts(audioPath: string): Promise<{ parts: string[]; cleanup: () => Promise<void> }> {
  const binaryPath = await resolveFfmpegBinaryPath();
  const segmentsDir = join(tmpdir(), `tiktok-audio-parts-${randomUUID()}`);
  const segmentPattern = join(segmentsDir, "part-%03d.mp3");

  await mkdir(segmentsDir, { recursive: true });

  await runFfmpeg(
    binaryPath,
    [
      "-y",
      "-i",
      audioPath,
      "-f",
      "segment",
      "-segment_time",
      String(TRANSCRIPTION_SEGMENT_SECONDS),
      "-reset_timestamps",
      "1",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-b:a",
      "96k",
      segmentPattern,
    ],
    "Audio segmentation failed",
  );

  const files = await readdir(segmentsDir);
  const parts = files
    .filter((fileName) => fileName.endsWith(".mp3"))
    .sort()
    .map((fileName) => join(segmentsDir, fileName));

  if (!parts.length) {
    await rm(segmentsDir, { recursive: true, force: true }).catch(() => undefined);
    throw new Error("Audio segmentation produced no parts.");
  }

  return {
    parts,
    cleanup: async () => {
      await rm(segmentsDir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

export function parseModelProvider(value: FormDataEntryValue | null): ModelProvider {
  if (value === "openai" || value === "gemini" || value === "anthropic") {
    return value;
  }
  return "openai";
}

export async function fileToImagePayload(file: File): Promise<ImagePayload> {
  if (!file.type.startsWith("image/")) {
    throw new Error(`Unsupported screenshot type: ${file.type || "unknown"}`);
  }
  const arrayBuffer = await file.arrayBuffer();
  return {
    mimeType: file.type,
    base64: Buffer.from(arrayBuffer).toString("base64"),
  };
}

interface CompletionRequest {
  provider: ModelProvider;
  systemPrompt: string;
  userPrompt: string;
  images?: ImagePayload[];
}

async function generateWithProvider({
  provider,
  systemPrompt,
  userPrompt,
  images = [],
}: CompletionRequest): Promise<string> {
  requireProviderKey(provider);

  if (provider === "openai") {
    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const messageContent: Array<Record<string, unknown>> = [
      { type: "text", text: userPrompt },
      ...images.map((image) => ({
        type: "image_url",
        image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
      })),
    ];

    const response = await openai.chat.completions.create({
      model: OPENAI_MODEL,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: messageContent as never,
        },
      ],
    });

    return response.choices[0]?.message?.content ?? "";
  }

  if (provider === "gemini") {
    const apiKey = process.env.GEMINI_API_KEY!;
    const client = new GoogleGenerativeAI(apiKey);
    const parts = [
      { text: `${systemPrompt}\n\n${userPrompt}` },
      ...images.map((image) => ({
        inlineData: {
          mimeType: image.mimeType,
          data: image.base64,
        },
      })),
    ];

    const orderedCandidates = new Set<string>();
    if (cachedGeminiModelName) {
      orderedCandidates.add(cachedGeminiModelName);
    }
    if (GEMINI_MODEL) {
      orderedCandidates.add(normalizeGeminiModelName(GEMINI_MODEL));
    }

    const discoveredModels = await fetchGeminiGenerateContentModels(apiKey);
    for (const modelName of discoveredModels) {
      orderedCandidates.add(normalizeGeminiModelName(modelName));
    }

    for (const fallbackModel of GEMINI_FALLBACK_MODELS) {
      orderedCandidates.add(fallbackModel);
    }

    let firstError: Error | null = null;
    for (const modelName of orderedCandidates) {
      if (!modelName) {
        continue;
      }

      try {
        const model = client.getGenerativeModel({ model: modelName });
        const result = await model.generateContent({
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
          contents: [{ role: "user", parts }],
        });

        cachedGeminiModelName = modelName;
        return result.response.text();
      } catch (error) {
        if (!firstError && error instanceof Error) {
          firstError = error;
        }

        if (looksLikeMissingGeminiModelError(error)) {
          continue;
        }

        throw error;
      }
    }

    if (firstError) {
      throw new Error(
        `No compatible Gemini model for generateContent was found. Original error: ${firstError.message}`,
      );
    }

    throw new Error("No compatible Gemini model for generateContent was found.");
  }

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const content: Array<Record<string, unknown>> = [
    { type: "text", text: userPrompt },
    ...images.map((image) => ({
      type: "image",
      source: {
        type: "base64",
        media_type: image.mimeType,
        data: image.base64,
      },
    })),
  ];

  const message = await anthropic.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 2000,
    temperature: 0.2,
    system: systemPrompt,
    messages: [{ role: "user", content: content as never }],
  });

  return message.content
    .filter((block) => block.type === "text")
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("\n");
}

export async function extractMetricsFromScreenshots(params: {
  provider: ModelProvider;
  screenshots: ImagePayload[];
}): Promise<ExtractedMetrics> {
  const { provider, screenshots } = params;

  if (!screenshots.length) {
    return {
      context: {},
      confidence: 0,
      notes: ["No screenshots provided."],
      missingSignals: TRACKED_SIGNAL_KEYS,
    };
  }

  const systemPrompt =
    "You are a TikTok analytics OCR parser. Read screenshots carefully and return strict JSON only.";
  const userPrompt = `
Extract TikTok metrics from these screenshots.

Return strict JSON in this exact shape:
{
  "views": number | null,
  "likes": number | null,
  "comments": number | null,
  "shares": number | null,
  "saves": number | null,
  "follows": number | null,
  "completionRate": number | null,
  "avgWatchTimeSec": number | null,
  "videoLengthSec": number | null,
  "retention3s": number | null,
  "retention5s": number | null,
  "postedAtMinutesAgo": number | null,
  "confidence": 0-100,
  "notes": ["brief extraction notes"]
}

Rules:
- Parse shorthand like 1.2K, 3M into full numbers.
- Parse percentages as numeric percentages (0-100).
- Parse times in seconds for avgWatchTimeSec and videoLengthSec.
- If a metric is not visible, set it to null.
- If multiple screenshots conflict, pick the most likely value and mention conflict in notes.
- Do not invent values.
`;

  const raw = await generateWithProvider({
    provider,
    systemPrompt,
    userPrompt,
    images: screenshots,
  });

  const parsed = parseJsonLoose(raw, extractionSchema);
  if (!parsed) {
    return {
      context: {},
      confidence: 35,
      notes: ["Automatic OCR parsing failed. Upload clearer screenshots with visible metric labels."],
      missingSignals: TRACKED_SIGNAL_KEYS,
    };
  }

  const context: TikTokContextInput = {
    views: toOptionalNumber(parsed.views),
    likes: toOptionalNumber(parsed.likes),
    comments: toOptionalNumber(parsed.comments),
    shares: toOptionalNumber(parsed.shares),
    saves: toOptionalNumber(parsed.saves),
    follows: toOptionalNumber(parsed.follows),
    completionRate: toOptionalNumber(parsed.completionRate),
    avgWatchTimeSec: toOptionalNumber(parsed.avgWatchTimeSec),
    videoLengthSec: toOptionalNumber(parsed.videoLengthSec),
    retention3s: toOptionalNumber(parsed.retention3s),
    retention5s: toOptionalNumber(parsed.retention5s),
    postedAtMinutesAgo: toOptionalNumber(parsed.postedAtMinutesAgo),
  };

  const missingSignals = TRACKED_SIGNAL_KEYS.filter((key) => typeof context[key] !== "number");
  return {
    context,
    confidence: clamp(parsed.confidence),
    notes: parsed.notes,
    missingSignals,
  };
}

export async function analyzeVirality(params: {
  provider: ModelProvider;
  context: TikTokContextInput;
  heuristic: HeuristicScore;
  screenshots: ImagePayload[];
}): Promise<ViralityAnalysis> {
  const { provider, context, heuristic, screenshots } = params;
  const systemPrompt =
    "You are a senior TikTok growth strategist. Produce strict JSON only and avoid markdown.";
  const userPrompt = `
Analyze this TikTok performance snapshot and estimate viral potential.

Auto-extracted context:
${JSON.stringify(context, null, 2)}

Heuristic baseline:
${JSON.stringify(heuristic, null, 2)}

Return strict JSON with this exact shape:
{
  "viralityScore": 0-100 number,
  "confidence": 0-100 number,
  "headline": "short conclusion",
  "breakdown": [
    {"signal":"Retention","score":0-100,"impact":"High|Medium|Low","why":"reason"}
  ],
  "whatIsWorking": ["bullet"],
  "whatIsHoldingBack": ["bullet"],
  "actions": ["specific fixes"],
  "viralScenarios": [
    {"name":"Base Case","probability":0-100,"expectedOutcome":"..."},
    {"name":"Upside Case","probability":0-100,"expectedOutcome":"..."}
  ],
  "disclaimer": "TikTok ranking is dynamic and probabilistic"
}

Constraints:
- Use available signals only; do not assume missing metrics.
- Ground insights in retention, completion, shares, saves, comments, follows, and hook quality.
- If screenshots show contradictory metrics, lower confidence and explain uncertainty.
- Keep recommendations tactical and executable in the next 24 hours.
`;

  const raw = await generateWithProvider({
    provider,
    systemPrompt,
    userPrompt,
    images: screenshots,
  });

  const parsed = parseJsonLoose(raw, viralitySchema);
  if (parsed) {
    return parsed;
  }

  return {
    viralityScore: clamp(heuristic.totalScore),
    confidence: heuristic.confidence * 0.75,
    headline: "Signal quality is mixed; optimize retention and conversion to improve reach.",
    breakdown: heuristic.signals.slice(0, 5).map((signal) => ({
      signal: signal.signal,
      score: signal.score,
      impact: signal.score >= 70 ? "High" : signal.score >= 45 ? "Medium" : "Low",
      why: signal.reason,
    })),
    whatIsWorking: ["At least one measurable engagement signal is present."],
    whatIsHoldingBack: ["Structured model output failed, so this fallback is heuristic-only."],
    actions: [
      "Tighten first two seconds with a clearer promise.",
      "Add a stronger payoff around the midpoint to lift completion.",
      "Use explicit save/share CTA tied to utility.",
    ],
    viralScenarios: [
      { name: "Base Case", probability: 55, expectedOutcome: "Steady but limited distribution." },
      { name: "Upside Case", probability: 30, expectedOutcome: "Second-wave push if retention improves." },
    ],
    disclaimer: "This estimate is probabilistic and not an official TikTok score.",
  };
}

async function transcribeAudioFilePath(openai: OpenAI, filePath: string): Promise<string> {
  const transcription = await openai.audio.transcriptions.create({
    model: OPENAI_TRANSCRIPTION_MODEL,
    file: createReadStream(filePath),
  });

  return transcription.text.trim();
}

export async function transcribeVideoWithOpenAI(videoFile: File): Promise<string> {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is required for video transcription.");
  }

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const preparedAudio = await prepareTranscriptionAudio(videoFile);

  try {
    const audioStat = await stat(preparedAudio.audioPath);

    if (audioStat.size <= MAX_TRANSCRIPTION_PART_BYTES) {
      return transcribeAudioFilePath(openai, preparedAudio.audioPath);
    }

    const split = await splitAudioIntoParts(preparedAudio.audioPath);
    try {
      const transcriptParts: string[] = [];

      for (const partPath of split.parts) {
        const partStat = await stat(partPath);
        if (partStat.size > MAX_TRANSCRIPTION_PART_BYTES) {
          throw new Error(
            "Converted audio chunks still exceed transcription limits. Try a shorter recording.",
          );
        }

        const partTranscript = await transcribeAudioFilePath(openai, partPath);
        if (partTranscript) {
          transcriptParts.push(partTranscript);
        }
      }

      return transcriptParts.join("\n\n").trim();
    } finally {
      await split.cleanup();
    }
  } finally {
    await preparedAudio.cleanup();
  }
}

export async function analyzeHooks(params: {
  provider: ModelProvider;
  transcript: string;
  context: TikTokContextInput;
}): Promise<HookAnalysis> {
  const { provider, transcript, context } = params;
  const systemPrompt =
    "You are a short-form script and hook specialist. Produce strict JSON only and avoid markdown.";
  const userPrompt = `
Evaluate the transcript below and explain why the hook may or may not hold attention.

Creator context:
${JSON.stringify(context, null, 2)}

Transcript:
${transcript}

Return strict JSON with this exact shape:
{
  "hookScore": 0-100 number,
  "hookDiagnosis": ["clear diagnostic bullets"],
  "rewriteHooks": [
    {"style":"Pattern Interrupt","hook":"new opening line"},
    {"style":"Authority","hook":"new opening line"}
  ],
  "openingScript": "A revised 15-30 second opening script",
  "editingFixes": ["pacing/cut/b-roll/audio guidance"],
  "cta": "single sentence CTA"
}

Constraints:
- Give at least 5 rewritten hooks with distinct styles.
- Keep hooks concise and speakable.
- Focus on curiosity gap, clarity of promise, and speed to payoff.
`;

  const raw = await generateWithProvider({
    provider,
    systemPrompt,
    userPrompt,
  });

  const parsed = parseJsonLoose(raw, hookSchema);
  if (parsed) {
    return parsed;
  }

  return {
    hookScore: 50,
    hookDiagnosis: [
      "Model output could not be parsed into structured JSON.",
      "Default guidance: clarify the promise in the first sentence and cut intro filler.",
    ],
    rewriteHooks: [
      { style: "Curiosity", hook: "I tested this for 7 days and the result surprised me." },
      { style: "Direct Benefit", hook: "If you want faster results, do this before your next post." },
      { style: "Mistake", hook: "Most creators kill retention in the first 2 seconds with this mistake." },
      { style: "Contrarian", hook: "Stop copying viral formats until you fix this one metric first." },
      { style: "Proof", hook: "This tiny script change doubled my watch time in one week." },
    ],
    openingScript:
      "Lead with the result first, then explain the mistake, and immediately preview the exact fix viewers will get in this video.",
    editingFixes: [
      "Cut all dead air before the first strong claim.",
      "Add on-screen text that restates the promise.",
      "Insert a payoff clip before 5 seconds to validate the hook.",
    ],
    cta: "Comment 'hook' and I will share a custom opener template.",
  };
}
