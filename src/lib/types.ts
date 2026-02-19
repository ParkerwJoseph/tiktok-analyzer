export type ModelProvider = "openai" | "gemini" | "anthropic";

export interface TikTokContextInput {
  niche?: string;
  targetAudience?: string;
  caption?: string;
  primaryGoal?: string;
  postedAtMinutesAgo?: number;
  videoLengthSec?: number;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saves?: number;
  follows?: number;
  completionRate?: number;
  avgWatchTimeSec?: number;
  retention3s?: number;
  retention5s?: number;
  transcript?: string;
  notes?: string;
}

export interface ExtractedMetrics {
  context: TikTokContextInput;
  confidence: number;
  notes: string[];
  missingSignals: string[];
}

export interface WeightedSignal {
  signal: string;
  weight: number;
  score: number;
  contribution: number;
  reason: string;
}

export interface HeuristicScore {
  totalScore: number;
  confidence: number;
  signals: WeightedSignal[];
  summary: string;
}

export interface ViralityBreakdownItem {
  signal: string;
  score: number;
  impact: "High" | "Medium" | "Low";
  why: string;
}

export interface ViralScenario {
  name: string;
  probability: number;
  expectedOutcome: string;
}

export interface ViralityAnalysis {
  viralityScore: number;
  confidence: number;
  headline: string;
  breakdown: ViralityBreakdownItem[];
  whatIsWorking: string[];
  whatIsHoldingBack: string[];
  actions: string[];
  viralScenarios: ViralScenario[];
  disclaimer: string;
}

export interface HookRewrite {
  style: string;
  hook: string;
}

export interface HookAnalysis {
  hookScore: number;
  hookDiagnosis: string[];
  rewriteHooks: HookRewrite[];
  openingScript: string;
  editingFixes: string[];
  cta: string;
}

export interface ImagePayload {
  mimeType: string;
  base64: string;
}
