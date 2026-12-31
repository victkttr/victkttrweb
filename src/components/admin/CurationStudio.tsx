import { useEffect, useState } from 'react';
import {
  Brain,
  Database,
  ExternalLink,
  Globe,
  Search,
} from 'lucide-react';
import type { GalleryItem, GroundedSource } from '../../types/gallery';
import { adminFetchJson } from '../../lib/adminApi';

interface CurationStudioProps {
  items: GalleryItem[];
  indexedCount: number;
  onRefreshSession: () => Promise<void>;
}

export function CurationStudio({
  items,
  indexedCount,
  onRefreshSession,
}: CurationStudioProps) {
  // Semantic Indexer (gemini-embedding-2)
  const [isIndexing, setIsIndexing] = useState(false);
  const [indexStatus, setIndexStatus] = useState('');

  // High-Thinking Editorial Critique
  const [curationPrompt, setCurationPrompt] = useState(
    'Analise o equilíbrio visual entre minhas fotografias pessoais e os Pins salvos do Pinterest, sugerindo melhorias de ritmo e coesão estética.'
  );
  const [isCurating, setIsCurating] = useState(false);
  const [curationResult, setCurationResult] = useState('');
  const [curationThoughts, setCurationThoughts] = useState('');
  const [curationError, setCurationError] = useState('');

  // Google Search Grounding (gemini-helium + google_search)
  const [groundingQuery, setGroundingQuery] = useState('');
  const [isGrounding, setIsGrounding] = useState(false);
  const [groundingAnswer, setGroundingAnswer] = useState('');
  const [groundingSources, setGroundingSources] = useState<GroundedSource[]>([]);
  const [groundingError, setGroundingError] = useState('');

  // Deep Research Agent (deep-research-preview-04-2026)
  const [researchPrompt, setResearchPrompt] = useState('');
  const [researchInteractionId, setResearchInteractionId] = useState('');
  const [researchStatus, setResearchStatus] = useState('');
  const [researchThoughts, setResearchThoughts] = useState<string[]>([]);
  const [researchReport, setResearchReport] = useState('');
  const [researchSources, setResearchSources] = useState<GroundedSource[]>([]);
  const [researchError, setResearchError] = useState('');
  const [isStartingResearch, setIsStartingResearch] = useState(false);

  useEffect(() => {
    if (!researchInteractionId || researchStatus === 'completed' || researchStatus === 'failed') {
      return;
    }

    const timer = window.setInterval(async () => {
      try {
        const res = await adminFetchJson<{
          status: string;
          thoughts: string[];
          report: string;
          sources: GroundedSource[];
          error?: unknown;
        }>(`/api/admin/ai/deep-research/${encodeURIComponent(researchInteractionId)}`);
        setResearchStatus(res.status);
        setResearchThoughts(res.thoughts || []);
        if (res.report) setResearchReport(res.report);
        if (res.sources) setResearchSources(res.sources);
        if (res.status === 'failed') {
          setResearchError(
            res.error ? String(res.error) : 'A pesquisa aprofundada falhou.'
          );
        }
      } catch (err) {
        setResearchError(err instanceof Error ? err.message : 'Erro ao consultar progresso.');
        setResearchStatus('failed');
      }
    }, 6000);

    return () => window.clearInterval(timer);
  }, [researchInteractionId, researchStatus]);

  async function handleReindexAll() {
    if (items.length === 0) {
      setIndexStatus('Adicione fotografias ou Pins do Pinterest antes de indexar.');
      return;
    }
    setIsIndexing(true);
    setIndexStatus('');
    let ok = 0;
    let failed = 0;

    for (const item of items) {
      const summary = [
        item.title,
        item.caption,
        item.location,
        item.cameraInfo,
        item.boardName,
        item.tags.join(' '),
        item.type === 'photo' ? 'fotografia pessoal' : 'pin pinterest',
      ]
        .filter(Boolean)
        .join(' — ');

      try {
        await adminFetchJson('/api/admin/ai/index-item', {
          method: 'POST',
          body: {
            id: item.id,
            visibility: item.visibility,
            textSummary: summary || item.id,
            imageUrl: item.type === 'photo' ? item.imageUrl : '',
          },
        });
        ok += 1;
      } catch {
        failed += 1;
      }
    }

    await onRefreshSession();
    setIndexStatus(
      `Indexação semântica finalizada: ${ok} itens vetorizados com gemini-embedding-2${
        failed > 0 ? ` (${failed} falharam)` : ''
      }.`
    );
    setIsIndexing(false);
  }

  async function handleRunCuration(e: React.FormEvent) {
    e.preventDefault();
    setIsCurating(true);
    setCurationError('');
    setCurationResult('');
    setCurationThoughts('');

    try {
      const summaryItems = items.map((i) => ({
        type: i.type,
        title: i.title,
        caption: i.caption,
        boardName: i.boardName,
        capturedAt: i.capturedAt,
        tags: i.tags,
      }));
      const res = await adminFetchJson<{ analysis: string; thoughtSummary: string }>(
        '/api/admin/ai/curate',
        {
          method: 'POST',
          body: { items: summaryItems, question: curationPrompt },
        }
      );
      setCurationResult(res.analysis);
      setCurationThoughts(res.thoughtSummary);
    } catch (err) {
      setCurationError(err instanceof Error ? err.message : 'Erro na análise editorial.');
    } finally {
      setIsCurating(false);
    }
  }

  async function handleRunGrounding(e: React.FormEvent) {
    e.preventDefault();
    if (!groundingQuery.trim()) return;
    setIsGrounding(true);
    setGroundingError('');
    setGroundingAnswer('');
    setGroundingSources([]);

    try {
      const res = await adminFetchJson<{ answer: string; sources: GroundedSource[] }>(
        '/api/admin/ai/search-grounding',
        {
          method: 'POST',
          body: { query: groundingQuery },
        }
      );
      setGroundingAnswer(res.answer);
      setGroundingSources(res.sources || []);
    } catch (err) {
      setGroundingError(err instanceof Error ? err.message : 'Erro na pesquisa com Google Search.');
    } finally {
      setIsGrounding(false);
    }
  }

  async function handleStartDeepResearch(e: React.FormEvent) {
    e.preventDefault();
    if (!researchPrompt.trim()) return;
    setIsStartingResearch(true);
    setResearchError('');
    setResearchReport('');
    setResearchThoughts([]);
    setResearchSources([]);

    try {
      const res = await adminFetchJson<{ interactionId: string; status: string }>(
        '/api/admin/ai/deep-research',
        {
          method: 'POST',
          body: { prompt: researchPrompt },
        }
      );
      setResearchInteractionId(res.interactionId);
      setResearchStatus(res.status || 'in_progress');
    } catch (err) {
      setResearchError(err instanceof Error ? err.message : 'Não foi possível iniciar Deep Research.');
    } finally {
      setIsStartingResearch(false);
    }
  }

  return (
    <div className="space-y-12">
      {/* 1. Smart Search & Match Index (gemini-embedding-2) */}
      <section className="border border-neutral-200 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Database className="w-4 h-4 stroke-[1.5]" />
            <h2 className="text-sm uppercase tracking-[0.14em] font-medium">
              Índice Semântico · Busca e Afinidades (gemini-embedding-2)
            </h2>
          </div>
          <span className="text-xs text-neutral-500 tabular-nums">
            {indexedCount} vetores armazenados
          </span>
        </div>

        <p className="text-xs text-neutral-600 leading-relaxed">
          Gera embeddings multimodais (texto + fotografia) no servidor para alimentar a busca
          semântica pública e o bloco de afinidades visuais no lightbox.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleReindexAll}
            disabled={isIndexing}
            className="px-5 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 disabled:opacity-35 transition-colors cursor-pointer"
          >
            {isIndexing ? 'Indexando acervo...' : 'Sincronizar índice semântico'}
          </button>
          {indexStatus && <span className="text-xs text-neutral-700">{indexStatus}</span>}
        </div>
      </section>

      {/* 2. High-Thinking Editorial Critique */}
      <section className="border border-neutral-200 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Brain className="w-4 h-4 stroke-[1.5]" />
          <h2 className="text-sm uppercase tracking-[0.14em] font-medium">
            Curadoria Editorial (High Thinking)
          </h2>
        </div>

        <form onSubmit={handleRunCuration} className="space-y-3">
          <textarea
            rows={3}
            value={curationPrompt}
            onChange={(e) => setCurationPrompt(e.target.value)}
            className="w-full p-3 text-sm border border-neutral-200 focus:border-black focus:outline-none"
          />
          <button
            type="submit"
            disabled={isCurating}
            className="px-5 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 disabled:opacity-35 transition-colors cursor-pointer"
          >
            {isCurating ? 'Analisando curadoria...' : 'Executar análise editorial'}
          </button>
        </form>

        {curationError && (
          <p role="alert" className="text-xs text-red-700 bg-red-50 px-3 py-2 border border-red-200">
            {curationError}
          </p>
        )}
        {curationThoughts && (
          <details className="border border-neutral-100 bg-neutral-50 p-3 text-xs text-neutral-600">
            <summary className="cursor-pointer uppercase tracking-[0.12em] text-[11px] text-neutral-500">
              Resumo do raciocínio
            </summary>
            <p className="mt-2 whitespace-pre-wrap leading-relaxed">{curationThoughts}</p>
          </details>
        )}
        {curationResult && (
          <div className="pt-3 border-t border-neutral-100 text-sm text-neutral-800 whitespace-pre-wrap leading-relaxed">
            {curationResult}
          </div>
        )}
      </section>

      {/* 3. Google Search Grounding */}
      <section className="border border-neutral-200 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Globe className="w-4 h-4 stroke-[1.5]" />
          <h2 className="text-sm uppercase tracking-[0.14em] font-medium">
            Pesquisa de Referências com Google Search
          </h2>
        </div>

        <form onSubmit={handleRunGrounding} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={groundingQuery}
            onChange={(e) => setGroundingQuery(e.target.value)}
            placeholder="Ex: Referências de fotografia monocromática 35mm ou contexto de um criador..."
            className="flex-1 px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none"
          />
          <button
            type="submit"
            disabled={isGrounding || !groundingQuery.trim()}
            className="px-5 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 disabled:opacity-35 transition-colors whitespace-nowrap cursor-pointer"
          >
            {isGrounding ? 'Pesquisando...' : 'Pesquisar na web'}
          </button>
        </form>

        {groundingError && (
          <p role="alert" className="text-xs text-red-700 bg-red-50 px-3 py-2 border border-red-200">
            {groundingError}
          </p>
        )}
        {groundingAnswer && (
          <div className="space-y-4 pt-3 border-t border-neutral-100">
            <p className="text-sm text-neutral-800 whitespace-pre-wrap leading-relaxed">
              {groundingAnswer}
            </p>
            {groundingSources.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">Fontes</p>
                <ul className="space-y-1">
                  {groundingSources.map((src) => (
                    <li key={src.url}>
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-black hover:underline underline-offset-4"
                      >
                        <span>{src.title || src.url}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. Deep Research Agent */}
      <section className="border border-neutral-200 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Search className="w-4 h-4 stroke-[1.5]" />
          <h2 className="text-sm uppercase tracking-[0.14em] font-medium">
            Deep Research Autônomo (Estudos Editoriais)
          </h2>
        </div>

        <p className="text-xs text-neutral-600 leading-relaxed">
          Executa investigações autônomas em múltiplas etapas com fontes citadas sobre estética
          fotográfica, direção de arte e movimentos culturais. Requer chave Gemini faturada em
          Settings &gt; Secrets.
        </p>

        <form onSubmit={handleStartDeepResearch} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={researchPrompt}
            onChange={(e) => setResearchPrompt(e.target.value)}
            placeholder="Ex: Estudo sobre a linguagem visual minimalista da fotografia editorial monocromática..."
            className="flex-1 px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none"
          />
          <button
            type="submit"
            disabled={isStartingResearch || !researchPrompt.trim()}
            className="px-5 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 disabled:opacity-35 transition-colors whitespace-nowrap cursor-pointer"
          >
            {isStartingResearch ? 'Iniciando...' : 'Iniciar pesquisa'}
          </button>
        </form>

        {researchError && (
          <p role="alert" className="text-xs text-red-700 bg-red-50 px-3 py-2 border border-red-200">
            {researchError}
          </p>
        )}
        {researchStatus && (
          <div className="space-y-3 pt-3 border-t border-neutral-100">
            <p className="text-xs uppercase tracking-[0.12em] text-neutral-500">
              Estado: {researchStatus}
            </p>
            {researchThoughts.length > 0 && (
              <div className="bg-neutral-50 p-3 text-xs text-neutral-600 space-y-1">
                {researchThoughts.slice(-4).map((thought, idx) => (
                  <p key={idx}>{thought}</p>
                ))}
              </div>
            )}
            {researchReport && (
              <div className="text-sm text-neutral-800 whitespace-pre-wrap leading-relaxed">
                {researchReport}
              </div>
            )}
            {researchSources.length > 0 && (
              <ul className="space-y-1 pt-2">
                {researchSources.map((src) => (
                  <li key={src.url}>
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-black hover:underline"
                    >
                      <span>{src.title || src.url}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
