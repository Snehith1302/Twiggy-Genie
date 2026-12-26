import { GoogleGenAI } from '@google/genai';
import { AppError } from '../lib/errors.ts';

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export interface GeminiFunctionToolDeclaration {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface GeminiCreateInteractionParams {
  model: string;
  input: unknown;
  system_instruction?: string;
  tools?: GeminiFunctionToolDeclaration[];
  previous_interaction_id?: string;
  stream: true;
  store?: boolean;
  generation_config?: Record<string, unknown>;
}

export interface GeminiInteractionsClient {
  interactions: {
    create(params: GeminiCreateInteractionParams): Promise<AsyncIterable<Record<string, any>>>;
  };
}

const RETIRED_MODELS = new Set(['gemini-2.5-flash', 'models/gemini-2.5-flash']);
let warnedRetiredModel = false;

export function getGeminiModel(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (!configured) {
    return DEFAULT_GEMINI_MODEL;
  }
  if (RETIRED_MODELS.has(configured.toLowerCase())) {
    if (!warnedRetiredModel) {
      warnedRetiredModel = true;
      console.warn(
        `[twiggy-gemini] GEMINI_MODEL="${configured}" is unavailable on this API (404). Using "${DEFAULT_GEMINI_MODEL}" instead. Please update GEMINI_MODEL in environment secrets.`,
      );
    }
    return DEFAULT_GEMINI_MODEL;
  }
  return configured;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

/**
 * Shared server-side @google/genai client factory using the modern Interactions API.
 * Always keeps GEMINI_API_KEY strictly on the server and sets the required User-Agent header.
 */
export function createGeminiClient(): GeminiInteractionsClient {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AppError(
      503,
      'AI_UNAVAILABLE',
      'Gemini API key is not configured on the server. Configure GEMINI_API_KEY in environment secrets to enable streaming chat.',
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 35_000,
    },
  }) as unknown as GeminiInteractionsClient;
}
