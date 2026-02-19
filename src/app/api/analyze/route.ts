import { NextResponse } from "next/server";

import {
  analyzeVirality,
  extractMetricsFromScreenshots,
  fileToImagePayload,
  parseModelProvider,
} from "@/lib/llm";
import { blendScores, calculateHeuristicScore } from "@/lib/scoring";
import type { TikTokContextInput } from "@/lib/types";

export const runtime = "nodejs";

function parseContext(rawContext: FormDataEntryValue | null): TikTokContextInput {
  if (!rawContext || typeof rawContext !== "string") {
    return {};
  }

  try {
    return JSON.parse(rawContext) as TikTokContextInput;
  } catch {
    return {};
  }
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const provider = parseModelProvider(formData.get("provider"));
    const userContext = parseContext(formData.get("context"));

    const screenshotFiles = formData
      .getAll("screenshots")
      .filter((entry): entry is File => entry instanceof File && entry.size > 0);

    if (!screenshotFiles.length) {
      return NextResponse.json(
        { error: "Upload at least one TikTok analytics screenshot." },
        { status: 400 },
      );
    }

    const screenshots = await Promise.all(screenshotFiles.map((file) => fileToImagePayload(file)));
    const extractedMetrics = await extractMetricsFromScreenshots({
      provider,
      screenshots,
    });

    const context: TikTokContextInput = {
      ...extractedMetrics.context,
      transcript: userContext.transcript,
    };

    const heuristic = calculateHeuristicScore(context);
    const analysis = await analyzeVirality({
      provider,
      context,
      screenshots,
      heuristic,
    });

    const blendedScore = blendScores(analysis.viralityScore, heuristic);

    return NextResponse.json({
      provider,
      usedScreenshots: screenshots.length,
      extractedMetrics,
      context,
      heuristic,
      analysis: {
        ...analysis,
        viralityScore: blendedScore,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to analyze virality score.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
