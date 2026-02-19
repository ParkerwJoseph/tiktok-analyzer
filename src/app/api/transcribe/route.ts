import { NextResponse } from "next/server";

import {
  analyzeHooks,
  extractMetricsFromScreenshots,
  fileToImagePayload,
  parseModelProvider,
  transcribeVideoWithOpenAI,
} from "@/lib/llm";
import type { TikTokContextInput } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const provider = parseModelProvider(formData.get("provider"));
    const videoFile = formData.get("video");

    if (!(videoFile instanceof File) || videoFile.size <= 0) {
      return NextResponse.json({ error: "Please upload a video file." }, { status: 400 });
    }

    if (!videoFile.type.startsWith("video/")) {
      return NextResponse.json({ error: "Only video files are supported." }, { status: 400 });
    }

    const maxSizeBytes = 500 * 1024 * 1024;
    if (videoFile.size > maxSizeBytes) {
      return NextResponse.json(
        { error: "Video is larger than 500MB. Upload a smaller file for transcription." },
        { status: 400 },
      );
    }

    const screenshotFiles = formData
      .getAll("screenshots")
      .filter((entry): entry is File => entry instanceof File && entry.size > 0);

    const screenshots = await Promise.all(screenshotFiles.map((file) => fileToImagePayload(file)));
    const extractedMetrics = screenshots.length
      ? await extractMetricsFromScreenshots({ provider, screenshots })
      : null;

    const transcript = await transcribeVideoWithOpenAI(videoFile);

    const context: TikTokContextInput = {
      ...(extractedMetrics?.context ?? {}),
      transcript,
    };

    const hookAnalysis = await analyzeHooks({
      provider,
      transcript,
      context,
    });

    return NextResponse.json({
      provider,
      transcript,
      hookAnalysis,
      extractedMetrics,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to transcribe or analyze hooks.";
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number" &&
      error.status >= 400
        ? error.status
        : 500;

    return NextResponse.json({ error: message }, { status });
  }
}
