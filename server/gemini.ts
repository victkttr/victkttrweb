import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { rankBySimilarity } from '../src/lib/feedOrder';
import type { GroundedSource } from '../src/types/gallery';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const EMBEDDINGS_FILE = path.join(DATA_DIR, 'embeddings.json');

export interface StoredEmbeddingRecord {
  id: string;
  visibility: 'published' | 'draft';
  vector: number[];
  updatedAt: string;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadEmbeddingsIndex(): Record<string, StoredEmbeddingRecord> {
  try {
    if (!fs.existsSync(EMBEDDINGS_FILE)) return {};
    const raw = fs.readFileSync(EMBEDDINGS_FILE, 'utf8');
    return JSON.parse(raw) as Record<string, StoredEmbeddingRecord>;
  } catch {
    return {};
  }
}

function saveEmbeddingsIndex(index: Record<string, StoredEmbeddingRecord>): void {
  ensureDataDir();
  fs.writeFileSync(EMBEDDINGS_FILE, JSON.stringify(index), 'utf8');
}

export function removeEmbeddingRecord(itemId: string): void {
  const index = loadEmbeddingsIndex();
  if (index[itemId]) {
    delete index[itemId];
    saveEmbeddingsIndex(index);
  }
}

export function removeEmbeddingRecords(itemIds: string[]): number {
  const index = loadEmbeddingsIndex();
  let removed = 0;
  for (const id of itemIds) {
    if (index[id]) {
      delete index[id];
      removed += 1;
    }
  }
  if (removed > 0) {
    saveEmbeddingsIndex(index);
  }
  return removed;
}

/**
 * Generates a semantic/multimodal embedding via `gemini-embedding-2` (`ai.models.embedContent`)
 * and stores it in the server-side index for Smart Search & Match.
 */
export async function indexGalleryItemEmbedding(params: {
  id: string;
  visibility: 'published' | 'draft';
  textSummary: string;
  localImagePath?: string;
  imageMimeType?: string;
}): Promise<{ indexed: boolean; dimensions: number }> {
  const ai = getAiClient();
  const contents: Array<string | { inlineData: { data: string; mimeType: string } }> = [
    params.textSummary.slice(0, 2000),
  ];

  if (params.localImagePath && params.imageMimeType && fs.existsSync(params.localImagePath)) {
    const bytes = fs.readFileSync(params.localImagePath);
    if (bytes.byteLength <= 4 * 1024 * 1024) {
      contents.push({
        inlineData: {
          data: bytes.toString('base64'),
          mimeType: params.imageMimeType,
        },
      });
    }
  }

  const result = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents,
  });

  const vector = result.embeddings?.[0]?.values;
  if (!vector || vector.length === 0) {
    throw new Error('Não foi possível gerar o vetor semântico para este item.');
  }

  const index = loadEmbeddingsIndex();
  index[params.id] = {
    id: params.id,
    visibility: params.visibility,
    vector,
    updatedAt: new Date().toISOString(),
  };
  saveEmbeddingsIndex(index);

  return { indexed: true, dimensions: vector.length };
}

/**
 * Searches published gallery items semantically using `gemini-embedding-2` + cosine similarity.
 */
export async function semanticSearchPublishedItems(queryText: string, limit: number = 18) {
  const ai = getAiClient();
  const result = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: [queryText.trim().slice(0, 400)],
  });

  const queryVector = result.embeddings?.[0]?.values;
  if (!queryVector || queryVector.length === 0) {
    return [];
  }

  const index = loadEmbeddingsIndex();
  const publishedCandidates = Object.values(index)
    .filter((entry) => entry.visibility === 'published')
    .map((entry) => ({ id: entry.id, vector: entry.vector }));

  return rankBySimilarity(queryVector, publishedCandidates, limit, 0.28);
}

/**
 * Finds visually and thematically similar published items using stored cosine vectors.
 */
export function findSimilarPublishedItems(itemId: string, limit: number = 6) {
  const index = loadEmbeddingsIndex();
  const target = index[itemId];
  if (!target || target.visibility !== 'published') return [];

  const others = Object.values(index)
    .filter((entry) => entry.id !== itemId && entry.visibility === 'published')
    .map((entry) => ({ id: entry.id, vector: entry.vector }));

  return rankBySimilarity(target.vector, others, limit, 0.35);
}

/**
 * Analyzes an uploaded photograph with Gemini (`gemini-helium`) to suggest minimalist Old-Money
 * editorial caption, concise title, and aesthetic tags.
 */
export async function suggestPhotoEditorialMetadata(params: {
  imageBase64: string;
  mimeType: string;
  existingNotes?: string;
}) {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Você é curador de uma galeria fotográfica pessoal minimalista estilo VSCO e editorial Old Money em português do Brasil. Sugira título curto, legenda discreta e contemplativa (máximo 1 frase, sem clichês, sem hashtags, sem emojis) e de 2 a 5 tags estéticas minimalistas.',
    input: [
      {
        type: 'image',
        mime_type: params.mimeType,
        data: params.imageBase64,
      },
      {
        type: 'text',
        text: params.existingNotes
          ? `Analise esta fotografia considerando estas notas do autor: ${params.existingNotes}`
          : 'Analise esta fotografia e proponha metadados editoriais discretos.',
      },
    ],
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Título editorial curto (até 5 palavras).' },
          caption: { type: 'string', description: 'Legenda contemplativa e minimalista.' },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Lista de 2 a 5 tags estéticas.',
          },
        },
        required: ['title', 'caption', 'tags'],
      },
    },
  });

  const raw = interaction.output_text?.trim() || '{}';
  return JSON.parse(raw) as { title: string; caption: string; tags: string[] };
}

/**
 * High-thinking editorial curatorial critique of the gallery feed rhythm and visual cohesion.
 * Uses `thinking_level: "high"` with no `max_output_tokens`.
 */
export async function runHighThinkingCurationReview(params: {
  summaryItems: Array<{
    type: string;
    title: string;
    caption: string;
    boardName?: string;
    capturedAt: string;
    tags: string[];
  }>;
  question: string;
}) {
  const ai = getAiClient();
  const prompt = [
    'Acervo atual da galeria pessoal victkttr (ordem cronológica):',
    JSON.stringify(params.summaryItems.slice(0, 80), null, 2),
    '',
    `Solicitação do curador: ${params.question}`,
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Você é um diretor de arte editorial especializado em fotografia minimalista, estética Old Money e curadoria de galerias estilo VSCO. Responda em português do Brasil com clareza, sofisticação e recomendações práticas sobre ritmo visual, equilíbrio entre fotografias pessoais e Pins curados do Pinterest, e coesão estética.',
    input: prompt,
    generation_config: {
      thinking_level: 'high',
    },
    store: false,
  });

  let thoughtSummary = '';
  for (const step of interaction.steps ?? []) {
    if (step.type === 'thought' && Array.isArray(step.summary)) {
      const part = step.summary
        .filter((c): c is { type: 'text'; text: string } => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('\n');
      if (part) thoughtSummary += `${part}\n`;
    }
  }

  return {
    analysis: interaction.output_text?.trim() || '',
    thoughtSummary: thoughtSummary.trim(),
  };
}

/**
 * Runs Google Search Grounding via `gemini-helium` + `{ type: "google_search" }`
 * to research real-time cultural references, photographers, film aesthetics, or visual trends with citations.
 */
export async function runGroundedReferenceSearch(query: string): Promise<{
  answer: string;
  sources: GroundedSource[];
}> {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Você é um assistente de pesquisa editorial para a galeria pessoal victkttr. Responda em português do Brasil com fatos atualizados, concisos e verificáveis.',
    input: query.trim().slice(0, 600),
    tools: [{ type: 'google_search' }],
    store: false,
  });

  const sourcesByUrl = new Map<string, GroundedSource>();
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !sourcesByUrl.has(ann.url)) {
              sourcesByUrl.set(ann.url, {
                url: ann.url,
                title: ann.title,
              });
            }
          }
        }
      }
    }
  }

  return {
    answer: interaction.output_text?.trim() || '',
    sources: Array.from(sourcesByUrl.values()),
  };
}

/**
 * Starts an autonomous Deep Research background interaction (`deep-research-preview-04-2026`).
 */
export async function startDeepResearchTask(prompt: string) {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    agent: 'deep-research-preview-04-2026',
    input: prompt.trim().slice(0, 1200),
    agent_config: {
      type: 'deep-research',
      thinking_summaries: 'auto',
    },
    background: true,
  });
  return {
    interactionId: interaction.id,
    status: interaction.status ?? 'in_progress',
  };
}

/**
 * Polls status, live thinking summaries, full combined output text, and citations
 * from a running Deep Research interaction.
 */
export async function getDeepResearchStatus(interactionId: string) {
  const ai = getAiClient();
  const result = await ai.interactions.get(interactionId);

  let fullOutput = '';
  const thoughts: string[] = [];
  const sourcesByUrl = new Map<string, GroundedSource>();

  for (const step of result.steps ?? []) {
    if (step.type === 'thought' && Array.isArray(step.summary)) {
      const text = step.summary
        .filter((c): c is { type: 'text'; text: string } => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('');
      if (text) thoughts.push(text);
    } else if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text' && block.text) {
          fullOutput += block.text;
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !sourcesByUrl.has(ann.url)) {
              sourcesByUrl.set(ann.url, { url: ann.url, title: ann.title });
            }
          }
        }
      }
    }
  }

  return {
    interactionId: result.id,
    status: result.status ?? 'in_progress',
    thoughts,
    report: fullOutput.trim(),
    sources: Array.from(sourcesByUrl.values()),
    error: (result as { error?: unknown }).error ?? null,
  };
}
