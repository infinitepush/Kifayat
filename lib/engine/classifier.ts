/**
 * Kifayat Engine — Classifier
 *
 * Strategy: regex/keyword pass first (zero cost, instant).
 * Falls back to a single cheap-model call ONLY when regex confidence < threshold.
 *
 * DESIGN NOTES:
 * - This is NOT a fixed closed-world task list. Unknown prompts map to "general".
 * - The model-fallback call uses the cheapest possible model to minimise overhead.
 * - The confidence value is for routing purposes only. Do NOT interpret it as
 *   "correctness probability."
 *
 * Inspired by THRIFT's intent classifier but generalised for arbitrary prompts.
 */

import OpenAI from "openai";
import type { ClassificationResult, IntentCategory } from "./types";
import { getIntentModel, type IntentModel } from "./intentmodel";

// ---------------------------------------------------------------------------
// Regex rules — ordered by specificity (most specific first)
// ---------------------------------------------------------------------------

interface RegexRule {
  pattern: RegExp;
  category: IntentCategory;
  confidence: number;
  /** Strong rules are precise enough to trust over the embedding model. */
  strong?: boolean;
}

// NOTE ON ORDER / TIES: on equal confidence the FIRST matching rule wins, so more
// specific intents (creative, sentiment) are listed before broad ones (code, factual).
// The old rules let a bare "write" match code, so "Write a horror story" was routed
// to the code generator. Creative now comes first and tolerates adjectives
// ("write a horror story"), and code needs a real code noun.
const LANGS =
  "french|spanish|german|hindi|japanese|chinese|arabic|portuguese|italian|russian|korean|urdu";

const REGEX_RULES: RegexRule[] = [
  // Pure arithmetic: the WHOLE prompt is an expression ("What is 847 * 23 + 1500?").
  // (The old pattern matched any "3-5" inside a sentence and sent stories to math.)
  {
    pattern:
      /^\s*(?:what(?:'s| is)|calculate|compute|evaluate|solve|find)?\s*[:\s]*[\d(][\d\s+\-*/^%().×÷]*[\d)]\s*[=?]?\s*$/i,
    category: "math",
    confidence: 0.95,
    strong: true,
  },
  // Code fences / explicit languages
  { pattern: /```[\s\S]+```/, category: "code", confidence: 0.95, strong: true },
  {
    pattern:
      /\b(python|javascript|typescript|java|c\+\+|rust|golang|sql|bash|react|node\.?js)\b.*\b(function|script|program|code|query|class|component|snippet)\b|\b(function|script|program|code|query|class|component|snippet)\b.*\b(python|javascript|typescript|java|c\+\+|rust|golang|sql|bash|react|node\.?js)\b/i,
    category: "code",
    confidence: 0.95,
    strong: true,
  },

  // Translation
  {
    pattern: new RegExp(`\\b(translate|translation)\\b|\\binto (${LANGS})\\b`, "i"),
    category: "translation",
    confidence: 0.9,
    strong: true,
  },

  // Creative writing — before code, tolerant of adjectives between verb and noun
  {
    pattern:
      /\b(write|compose|draft|craft|tell me)\b[^.?!]{0,50}\b(poem|story|essay|letter|blog|tweet|caption|joke|lyrics|haiku|limerick|speech|screenplay|monologue|scene|narrative|fiction|song)\b|\b(creative writing|fiction|roleplay|pretend|imagine)\b/i,
    category: "creative",
    confidence: 0.9,
  },

  // Sentiment — needs an explicit sentiment/classification framing
  {
    pattern: /\b(sentiment|polarity)\b/i,
    category: "sentiment",
    confidence: 0.9,
  },
  {
    pattern:
      /\b(classify|analy[sz]e|detect|determine|identify)\b[^.?!]{0,30}\b(tone|emotion|feeling|opinion)\b/i,
    category: "sentiment",
    confidence: 0.85,
  },
  {
    pattern: /\bpositive\b.{0,25}\bor\b.{0,25}\b(negative|neutral)\b/i,
    category: "sentiment",
    confidence: 0.9,
  },

  // Summarization
  {
    pattern:
      /\b(summarize|summarise|summary|tldr|tl;dr|shorten|condense|key points|main points|overview)\b/i,
    category: "summarization",
    confidence: 0.9,
  },

  // Math keywords
  {
    pattern:
      /\b(calculate|compute|solve|simplify|derivative|integral|equation|algebra|geometry|probability|percentage|factorial|sqrt|square root|modulo|logarithm)\b/i,
    category: "math",
    confidence: 0.85,
  },

  // Code — needs a code noun or an unambiguous coding verb (not a bare "write")
  {
    pattern:
      /\b(function|algorithm|script|program|snippet|debug|refactor|implement|regex|stack trace|compile|syntax error)\b|\b(write|create|generate)\b[^.?!]{0,40}\bcode\b|\bexplain (this|the) code\b/i,
    category: "code",
    confidence: 0.85,
  },

  // Extraction
  {
    pattern:
      /\b(extract|parse|pull out|list all|find all|entities|keywords|phone numbers|emails)\b/i,
    category: "extraction",
    confidence: 0.85,
  },

  // Reasoning
  {
    pattern:
      /\b(reasoning|logic|logical|compare|contrast|pros and cons|advantages|disadvantages|critique|argument|debate|think through|step by step|trade-?offs?)\b/i,
    category: "reasoning",
    confidence: 0.8,
  },

  // Factual / Q&A
  {
    pattern:
      /\b(what is|who is|who invented|when was|where is|how does|define|tell me about|what are the|history of|facts about)\b/i,
    category: "factual",
    confidence: 0.75,
  },
];

// Confidence threshold below which we fall back to model classification
const REGEX_CONFIDENCE_THRESHOLD = 0.75;
// Groq model used for the classifier fallback (cheapest available)
const CLASSIFIER_MODEL = "openai/gpt-oss-20b";

// ---------------------------------------------------------------------------
// Regex-first classification
// ---------------------------------------------------------------------------

function classifyWithRegex(prompt: string): {
  category: IntentCategory;
  confidence: number;
  strong: boolean;
} {
  // Trim and normalise whitespace
  const text = prompt.trim().replace(/\s+/g, " ");

  let bestCategory: IntentCategory = "general";
  let bestConfidence = 0;
  let bestStrong = false;

  for (const rule of REGEX_RULES) {
    if (rule.pattern.test(text) && rule.confidence > bestConfidence) {
      bestCategory = rule.category;
      bestConfidence = rule.confidence;
      bestStrong = !!rule.strong;
    }
  }

  return { category: bestCategory, confidence: bestConfidence, strong: bestStrong };
}

// ---------------------------------------------------------------------------
// Model-fallback classification
// ---------------------------------------------------------------------------

import { withRetry } from "./retry";

async function classifyWithModel(
  prompt: string,
  groqClient: OpenAI
): Promise<{ category: IntentCategory; confidence: number }> {
  const systemPrompt = `You are a prompt intent classifier. Classify the user's prompt into exactly ONE of these categories:
math, code, summarization, sentiment, factual, creative, reasoning, extraction, translation, general

Rules:
- Respond with ONLY a JSON object: {"category": "<category>", "confidence": <0.0-1.0>}
- confidence = how sure you are (0.6-1.0 range, never go below 0.6)
- If genuinely unsure, use "general" with confidence 0.65
- No explanation, no other text`;

  try {
    const response = await withRetry(() =>
      groqClient.chat.completions.create({
        model: CLASSIFIER_MODEL,
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `Classify this prompt: "${prompt.slice(0, 500)}"`,
          },
        ],
        max_tokens: 60,
        temperature: 0,
      })
    );

    const text = response.choices[0]?.message?.content?.trim() ?? "";
    // Extract JSON from the response
    const match = text.match(/\{[^}]+\}/);
    if (match) {
      const parsed = JSON.parse(match[0]);
      const category = (parsed.category as IntentCategory) ?? "general";
      const confidence = Math.min(1, Math.max(0.6, parsed.confidence ?? 0.65));
      return { category, confidence };
    }
  } catch (err) {
    // Model call failed — fall back to "general" safely
    console.warn("[classifier] model fallback failed, defaulting to general:", err);
  }

  return { category: "general", confidence: 0.6 };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Classify the intent of a prompt.
 *
 * Order of decision:
 * 1. STRONG regex rules (pure arithmetic, code fences, translate) — precise, free.
 * 2. Confident regular regex rules (>= REGEX_CONFIDENCE_THRESHOLD = 0.75) —
 *    deterministic keyword matches take precedence over weaker embedding guesses.
 * 3. Embedding intent model (semantic; used when regex is < 0.75 / no match).
 * 4. ONE cheap-model call as a last resort.
 *
 * @param prompt - The user prompt to classify.
 * @param groqClient - An OpenAI-compatible client pointed at Groq.
 * @param options - Optional dependency overrides (used by deterministic tests).
 */
export async function classifyIntent(
  prompt: string,
  groqClient: OpenAI,
  options?: { getModel?: () => Promise<IntentModel | null> }
): Promise<ClassificationResult> {
  if (!prompt?.trim()) {
    return { category: "general", confidence: 1.0, usedModelFallback: false };
  }

  const regexResult = classifyWithRegex(prompt);

  // 1. Strong regex wins outright
  if (regexResult.strong) {
    return {
      category: regexResult.category,
      confidence: regexResult.confidence,
      usedModelFallback: false,
      source: "regex",
    };
  }

  // 2. Confident regular regex (>= 0.75) before embedding so explicit keyword
  //    signals (e.g. sentiment, factorial) are not intercepted by embedding drift.
  if (regexResult.confidence >= REGEX_CONFIDENCE_THRESHOLD) {
    return {
      category: regexResult.category,
      confidence: regexResult.confidence,
      usedModelFallback: false,
      source: "regex",
    };
  }

  // 3. Embedding model (null if @xenova/transformers could not load)
  try {
    const model = await (options?.getModel ?? getIntentModel)();
    if (model) {
      const pred = await model.classify(prompt);
      if (model.isConfident(pred)) {
        // Co-training signal: learn only when regex independently agrees.
        const agrees =
          regexResult.confidence >= REGEX_CONFIDENCE_THRESHOLD &&
          regexResult.category === pred.category;
        model.learn(pred, agrees);
        return {
          category: pred.category,
          confidence: Math.min(1, pred.similarity),
          usedModelFallback: false,
          source: "embedding",
        };
      }
      if (pred) model.learn(pred, false); // low fit -> may seed a discovered cluster
    }
  } catch (err) {
    console.warn("[classifier] embedding model failed, using fallback:", err);
  }

  // 4. Cheap-model fallback
  const modelResult = await classifyWithModel(prompt, groqClient);
  return {
    category: modelResult.category,
    confidence: modelResult.confidence,
    usedModelFallback: true,
    source: "model",
  };
}
