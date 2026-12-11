/**
 * Kifayat Engine — Shared Embedder
 *
 * One lazily-loaded all-MiniLM-L6-v2 pipeline (via @xenova/transformers) shared by
 * the quality scorer and the intent model, so the model is only loaded once.
 * Returns null if the library is unavailable; callers must have a fallback.
 */

type EmbedFn = (texts: string[]) => Promise<number[][]>;

let embedFn: EmbedFn | null = null;
let loadAttempted = false;

export async function getEmbedder(): Promise<EmbedFn | null> {
  if (loadAttempted) return embedFn;
  loadAttempted = true;
  try {
    const { pipeline, env } = await import("@xenova/transformers");
    env.cacheDir = process.env.VERCEL ? "/tmp/models" : "./models";
    const pipe = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2");
    embedFn = async (texts: string[]) => {
      const out: number[][] = [];
      for (const t of texts) {
        const r = await pipe(t, { pooling: "mean", normalize: true });
        out.push(Array.from(r.data) as number[]);
      }
      return out;
    };
    console.log("[embedder] loaded all-MiniLM-L6-v2");
  } catch (err) {
    console.warn("[embedder] unavailable, callers will use fallbacks:", err);
    embedFn = null;
  }
  return embedFn;
}

export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d === 0 ? 0 : dot / d;
}