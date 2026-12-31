import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Pencil,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { GalleryItem, GalleryVisibility } from '../../types/gallery';
import {
  createGalleryItem,
  deleteGalleryItem,
  updateGalleryItem,
} from '../../lib/galleryService';
import { adminFetchJson, adminUploadImage } from '../../lib/adminApi';
import { formatEditorialDate } from '../../lib/feedOrder';

interface PhotoManagerProps {
  items: GalleryItem[];
  onChanged: () => Promise<void>;
}

function measureFileAspectRatio(file: File): Promise<number> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const ratio = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 0.75;
      URL.revokeObjectURL(objectUrl);
      resolve(Number(Math.min(3.0, Math.max(0.35, ratio)).toFixed(3)));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(0.75);
    };
    img.src = objectUrl;
  });
}

export function PhotoManager({ items, onChanged }: PhotoManagerProps) {
  const photos = items.filter((item) => item.type === 'photo');
  const [libraryFilter, setLibraryFilter] = useState<'photos' | 'all'>('photos');
  const displayedItems = libraryFilter === 'all' ? items : photos;

  const [uploadedUrl, setUploadedUrl] = useState('');
  const [aspectRatio, setAspectRatio] = useState(0.75);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [location, setLocation] = useState('');
  const [cameraInfo, setCameraInfo] = useState('');
  const [capturedDate, setCapturedDate] = useState(new Date().toISOString().slice(0, 10));
  const [tagsText, setTagsText] = useState('');
  const [visibility, setVisibility] = useState<GalleryVisibility>('published');
  const [sortOrder, setSortOrder] = useState(0);

  const [isUploading, setIsUploading] = useState(false);
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);

  const [editingItem, setEditingItem] = useState<GalleryItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editCamera, setEditCamera] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editVisibility, setEditVisibility] = useState<GalleryVisibility>('published');
  const [editSortOrder, setEditSortOrder] = useState(0);

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage('');
    setStatusMessage('');
    setIsUploading(true);

    try {
      const [ratio, uploaded] = await Promise.all([
        measureFileAspectRatio(file),
        adminUploadImage(file),
      ]);
      setAspectRatio(ratio);
      setUploadedUrl(uploaded.imageUrl);
      setStatusMessage('Fotografia carregada no servidor. Revise o preview antes de publicar.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Falha ao enviar arquivo.');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  }

  async function handleSuggestCaption() {
    if (!uploadedUrl) return;
    setIsSuggesting(true);
    setErrorMessage('');
    try {
      const suggestion = await adminFetchJson<{
        title?: string;
        caption?: string;
        tags?: string[];
      }>('/api/admin/ai/caption', {
        method: 'POST',
        body: {
          imageUrl: uploadedUrl,
          existingNotes: [title, caption, location, cameraInfo].filter(Boolean).join(' · '),
        },
      });
      if (suggestion.title) setTitle(suggestion.title);
      if (suggestion.caption) setCaption(suggestion.caption);
      if (Array.isArray(suggestion.tags) && suggestion.tags.length > 0) {
        setTagsText(suggestion.tags.join(', '));
      }
      setStatusMessage('Sugestão editorial gerada pelo Gemini.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Falha na análise visual.');
    } finally {
      setIsSuggesting(false);
    }
  }

  async function handlePublishPhoto(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadedUrl) {
      setErrorMessage('Envie uma fotografia antes de publicar.');
      return;
    }

    setIsSaving(true);
    setErrorMessage('');
    setStatusMessage('');

    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 10);

      const capturedIso = capturedDate
        ? `${capturedDate}T12:00:00.000Z`
        : new Date().toISOString();

      const created = await createGalleryItem({
        type: 'photo',
        visibility,
        title,
        caption,
        imageUrl: uploadedUrl,
        aspectRatio,
        location,
        cameraInfo,
        capturedAt: capturedIso,
        sortOrder,
        tags,
      });

      // Best-effort semantic indexing
      const summary = [title, caption, location, cameraInfo, tags.join(' ')].filter(Boolean).join(' — ');
      if (summary) {
        void adminFetchJson('/api/admin/ai/index-item', {
          method: 'POST',
          body: {
            id: created.id,
            visibility: created.visibility,
            textSummary: summary,
            imageUrl: created.imageUrl,
          },
        }).catch(() => {});
      }

      setUploadedUrl('');
      setTitle('');
      setCaption('');
      setLocation('');
      setCameraInfo('');
      setTagsText('');
      setSortOrder(0);
      setStatusMessage(
        visibility === 'published'
          ? 'Fotografia publicada na galeria.'
          : 'Fotografia salva como rascunho privado.'
      );
      await onChanged();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao salvar fotografia.');
    } finally {
      setIsSaving(false);
    }
  }

  function startEditing(item: GalleryItem) {
    setEditingItem(item);
    setEditTitle(item.title);
    setEditCaption(item.caption);
    setEditLocation(item.location);
    setEditCamera(item.cameraInfo);
    setEditDate(item.capturedAt.slice(0, 10));
    setEditTags(item.tags.join(', '));
    setEditVisibility(item.visibility);
    setEditSortOrder(item.sortOrder);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingItem) return;
    setIsSaving(true);
    setErrorMessage('');
    try {
      const tags = editTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 10);

      await updateGalleryItem(editingItem.id, {
        title: editTitle,
        caption: editCaption,
        location: editLocation,
        cameraInfo: editCamera,
        capturedAt: editDate ? `${editDate}T12:00:00.000Z` : editingItem.capturedAt,
        tags,
        visibility: editVisibility,
        sortOrder: editSortOrder,
      });

      const summary = [editTitle, editCaption, editLocation, editCamera, tags.join(' ')]
        .filter(Boolean)
        .join(' — ');
      if (summary) {
        void adminFetchJson('/api/admin/ai/index-item', {
          method: 'POST',
          body: {
            id: editingItem.id,
            visibility: editVisibility,
            textSummary: summary,
            imageUrl: editingItem.imageUrl,
          },
        }).catch(() => {});
      }

      setEditingItem(null);
      setStatusMessage('Alterações salvas.');
      await onChanged();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao atualizar item.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleToggleVisibility(item: GalleryItem) {
    const next: GalleryVisibility = item.visibility === 'published' ? 'draft' : 'published';
    await updateGalleryItem(item.id, { visibility: next });
    await onChanged();
  }

  async function handleNudgeOrder(item: GalleryItem, delta: number) {
    const nextOrder = Math.max(0, (item.sortOrder || 0) + delta);
    await updateGalleryItem(item.id, { sortOrder: nextOrder });
    await onChanged();
  }

  async function handleDelete(item: GalleryItem) {
    await deleteGalleryItem(item.id);

    const fileMatch = item.imageUrl.match(/^\/api\/uploads\/([a-f0-9-]{36}\.(jpg|png|webp|avif))$/i);
    if (fileMatch) {
      void adminFetchJson(`/api/admin/upload/${encodeURIComponent(fileMatch[1])}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
    void adminFetchJson(`/api/admin/ai/index-item/${encodeURIComponent(item.id)}`, {
      method: 'DELETE',
    }).catch(() => {});

    setConfirmingDeleteId(null);
    setStatusMessage(
      item.type === 'pinterest_pin'
        ? 'Pin removido apenas da galeria. Sua conta Pinterest não foi alterada.'
        : 'Fotografia removida.'
    );
    await onChanged();
  }

  return (
    <div className="space-y-12">
      {/* Upload & Pre-Publish Preview */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 pb-10 border-b border-neutral-200">
        <form onSubmit={handlePublishPhoto} className="lg:col-span-7 space-y-5">
          <div>
            <h2 className="text-lg font-medium tracking-tight text-black">Nova fotografia</h2>
            <p className="text-xs text-neutral-500 mt-1">
              Envie JPG, PNG, WebP ou AVIF (até 15 MB). Visualize exatamente como aparecerá no feed
              antes de publicar.
            </p>
          </div>

          <div className="border border-dashed border-neutral-300 p-6 bg-neutral-50/70">
            <label className="flex flex-col items-center justify-center gap-2.5 cursor-pointer text-center">
              <Upload className="w-5 h-5 text-neutral-500 stroke-[1.5]" />
              <span className="text-xs uppercase tracking-[0.14em] text-black font-medium">
                {isUploading ? 'Enviando fotografia...' : 'Selecionar fotografia do dispositivo'}
              </span>
              <span className="text-[11px] text-neutral-500">
                Armazenamento persistente no servidor + metadados no Firestore
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                onChange={handleFileSelect}
                disabled={isUploading}
                className="sr-only"
              />
            </label>
          </div>

          {uploadedUrl && (
            <div className="flex items-center justify-between gap-3 py-2 border-y border-neutral-100">
              <span className="text-xs text-neutral-600 truncate">
                Arquivo pronto · proporção {aspectRatio}
              </span>
              <button
                type="button"
                onClick={handleSuggestCaption}
                disabled={isSuggesting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] uppercase tracking-[0.12em] border border-neutral-300 text-black hover:border-black transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40"
              >
                <Sparkles className="w-3.5 h-3.5 stroke-[1.5]" />
                <span>{isSuggesting ? 'Analisando...' : 'Sugerir legenda IA'}</span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Título (opcional)
              </span>
              <input
                type="text"
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Luz de tarde"
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Data da fotografia
              </span>
              <input
                type="date"
                value={capturedDate}
                onChange={(e) => setCapturedDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
              Legenda (opcional)
            </span>
            <textarea
              rows={3}
              maxLength={1000}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Nota curta, referência ou contexto..."
              className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white resize-y"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Local
              </span>
              <input
                type="text"
                maxLength={120}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="São Paulo"
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Câmera / Filme
              </span>
              <input
                type="text"
                maxLength={120}
                value={cameraInfo}
                onChange={(e) => setCameraInfo(e.target.value)}
                placeholder="35mm · Monocromático"
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Prioridade de ordem
              </span>
              <input
                type="number"
                min={0}
                max={9999}
                value={sortOrder}
                onChange={(e) => setSortOrder(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white tabular-nums"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Tags (separadas por vírgula)
              </span>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="minimalismo, arquitetura, pb"
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Visibilidade
              </span>
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as GalleryVisibility)}
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              >
                <option value="published">Publicar imediatamente</option>
                <option value="draft">Salvar como rascunho privado</option>
              </select>
            </label>
          </div>

          {errorMessage && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 px-3 py-2 border border-red-200">
              {errorMessage}
            </p>
          )}
          {statusMessage && (
            <p className="text-xs text-neutral-700 bg-neutral-100 px-3 py-2 border border-neutral-200">
              {statusMessage}
            </p>
          )}

          <button
            type="submit"
            disabled={!uploadedUrl || isSaving}
            className="px-6 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 disabled:opacity-35 transition-colors cursor-pointer"
          >
            {isSaving
              ? 'Salvando...'
              : visibility === 'published'
              ? 'Publicar na galeria'
              : 'Salvar rascunho'}
          </button>
        </form>

        {/* Live Pre-Publication Preview */}
        <div className="lg:col-span-5">
          <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-500 mb-3">
            Pré-visualização na galeria
          </p>
          <div className="border border-neutral-200 p-5 bg-white">
            <div className="w-full bg-neutral-100 overflow-hidden">
              {uploadedUrl ? (
                <img
                  src={uploadedUrl}
                  alt={title || 'Pré-visualização'}
                  className="w-full h-auto block object-cover"
                />
              ) : (
                <div className="aspect-[4/5] flex items-center justify-center text-[11px] uppercase tracking-[0.14em] text-neutral-400">
                  Aguardando imagem
                </div>
              )}
            </div>
            <div className="mt-4 space-y-1">
              <p className="text-sm font-medium text-black">
                {title || 'Sem título'}
              </p>
              {caption && (
                <p className="text-xs text-neutral-600 leading-relaxed">{caption}</p>
              )}
              <p className="text-[11px] text-neutral-400 tabular-nums pt-1">
                {[location, cameraInfo, capturedDate].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Managed Photos & Unified Feed Library */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setLibraryFilter('photos')}
              className={`px-3 py-1.5 text-[11px] uppercase tracking-[0.12em] border transition-colors cursor-pointer ${
                libraryFilter === 'photos'
                  ? 'bg-black text-white border-black'
                  : 'bg-white text-neutral-600 border-neutral-200 hover:border-black hover:text-black'
              }`}
            >
              Fotografias ({photos.length})
            </button>
            <button
              type="button"
              onClick={() => setLibraryFilter('all')}
              className={`px-3 py-1.5 text-[11px] uppercase tracking-[0.12em] border transition-colors cursor-pointer ${
                libraryFilter === 'all'
                  ? 'bg-black text-white border-black'
                  : 'bg-white text-neutral-600 border-neutral-200 hover:border-black hover:text-black'
              }`}
            >
              Feed unificado ({items.length})
            </button>
          </div>
          <p className="text-[11px] text-neutral-500">
            Ordem 0 = cronológica automática · 1+ = fixado no topo
          </p>
        </div>

        {displayedItems.length === 0 ? (
          <p className="text-sm text-neutral-500 py-10 border border-neutral-100 text-center">
            {libraryFilter === 'photos'
              ? 'Nenhuma fotografia enviada ainda.'
              : 'Nenhuma publicação no feed ainda.'}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {displayedItems.map((photo) => (
              <div key={photo.id} className="border border-neutral-200 bg-white flex flex-col">
                <div className="aspect-[4/5] bg-neutral-100 overflow-hidden">
                  <img
                    src={photo.imageUrl}
                    alt={photo.title || 'Publicação'}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-black truncate">
                        {photo.title || photo.boardName || 'Sem título'}
                      </p>
                      <span className="text-[11px] text-neutral-500 whitespace-nowrap">
                        {photo.type === 'pinterest_pin' ? 'Pinterest · ' : ''}
                        {photo.visibility === 'published' ? 'Publicado' : 'Rascunho'}
                      </span>
                    </div>
                    {photo.caption && (
                      <p className="text-xs text-neutral-600 line-clamp-2">{photo.caption}</p>
                    )}
                    <p className="text-[11px] text-neutral-400 tabular-nums">
                      {[formatEditorialDate(photo.capturedAt), `Ordem ${photo.sortOrder}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-neutral-100">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleNudgeOrder(photo, 1)}
                        aria-label={`Aumentar prioridade de ${photo.title || photo.id}`}
                        className="p-2 text-neutral-600 hover:text-black cursor-pointer"
                        title="Aumentar ordem fixa"
                      >
                        <ArrowUp className="w-4 h-4 stroke-[1.5]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleNudgeOrder(photo, -1)}
                        aria-label={`Reduzir prioridade de ${photo.title || photo.id}`}
                        className="p-2 text-neutral-600 hover:text-black cursor-pointer"
                        title="Reduzir ordem fixa"
                      >
                        <ArrowDown className="w-4 h-4 stroke-[1.5]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleVisibility(photo)}
                        aria-label={
                          photo.visibility === 'published'
                            ? `Mover ${photo.title || photo.id} para rascunho`
                            : `Publicar ${photo.title || photo.id}`
                        }
                        className="p-2 text-neutral-600 hover:text-black cursor-pointer"
                        title={photo.visibility === 'published' ? 'Ocultar (Rascunho)' : 'Publicar'}
                      >
                        {photo.visibility === 'published' ? (
                          <Eye className="w-4 h-4 stroke-[1.5]" />
                        ) : (
                          <EyeOff className="w-4 h-4 stroke-[1.5]" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => startEditing(photo)}
                        aria-label={`Editar ${photo.title || photo.id}`}
                        className="p-2 text-neutral-600 hover:text-black cursor-pointer"
                      >
                        <Pencil className="w-4 h-4 stroke-[1.5]" />
                      </button>
                      {confirmingDeleteId === photo.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDelete(photo)}
                            className="px-2 py-1 text-[10px] uppercase tracking-[0.1em] bg-red-700 text-white cursor-pointer"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingDeleteId(null)}
                            className="px-2 py-1 text-[10px] uppercase tracking-[0.1em] text-neutral-500 hover:text-black cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingDeleteId(photo.id)}
                          aria-label={`Excluir ${photo.title || photo.id}`}
                          className="p-2 text-neutral-600 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4 stroke-[1.5]" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Edit Modal */}
      {editingItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Editar fotografia"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveEdit}
            className="bg-white w-full max-w-lg p-6 md:p-8 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-neutral-200">
              <h3 className="text-sm uppercase tracking-[0.14em] font-medium">
                Editar fotografia
              </h3>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                aria-label="Fechar edição"
                className="p-1.5 text-neutral-500 hover:text-black cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">Título</span>
              <input
                type="text"
                maxLength={160}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">Legenda</span>
              <textarea
                rows={3}
                maxLength={1000}
                value={editCaption}
                onChange={(e) => setEditCaption(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">Local</span>
                <input
                  type="text"
                  maxLength={120}
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">Câmera</span>
                <input
                  type="text"
                  maxLength={120}
                  value={editCamera}
                  onChange={(e) => setEditCamera(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">Data</span>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">Ordem</span>
                <input
                  type="number"
                  min={0}
                  value={editSortOrder}
                  onChange={(e) => setEditSortOrder(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none tabular-nums"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">Estado</span>
                <select
                  value={editVisibility}
                  onChange={(e) => setEditVisibility(e.target.value as GalleryVisibility)}
                  className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
                >
                  <option value="published">Publicado</option>
                  <option value="draft">Rascunho</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">Tags</span>
              <input
                type="text"
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none"
              />
            </label>

            <div className="flex justify-end gap-3 pt-4 border-t border-neutral-100">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="px-4 py-2 text-xs uppercase tracking-[0.12em] text-neutral-600 hover:text-black cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-black text-white text-xs uppercase tracking-[0.12em] hover:bg-neutral-800 cursor-pointer"
              >
                Salvar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
