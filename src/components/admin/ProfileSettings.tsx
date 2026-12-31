import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Plus, RotateCcw, Shuffle, Trash2, Upload, X } from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  type FeedColumnPreset,
  type PinOrderMode,
  type ProfileExternalLink,
  type SiteProfile,
} from '../../types/gallery';
import { saveSiteProfile } from '../../lib/galleryService';
import { adminUploadImage } from '../../lib/adminApi';
import {
  generateRandomShuffleSeed,
  getProfileMonogram,
  isSafeHttpUrl,
  sanitizeExternalLinks,
} from '../../lib/profileHelpers';
import { isSafeMediaOrLinkUrl } from '../../lib/feedOrder';
import { resolvePrimarySocialLinks } from '../../lib/socialLinks';
import { SocialIconRow } from '../SocialIcons';
import { VictkttrEmblem } from '../VictkttrEmblem';

interface ProfileSettingsProps {
  profile: SiteProfile;
  onChanged: () => Promise<void>;
}

const GRID_OPTIONS: Array<{ value: FeedColumnPreset; label: string; detail: string; cols: number }> = [
  { value: 'compact', label: 'Padrão VSCO', detail: '4 colunas no desktop · 2 no celular', cols: 4 },
  { value: 'balanced', label: 'Equilibrado', detail: '3 colunas no desktop · 2 no celular', cols: 3 },
  { value: 'editorial', label: 'Editorial amplo', detail: '2 colunas no desktop · 1 no celular', cols: 2 },
];

export function ProfileSettings({ profile, onChanged }: ProfileSettingsProps) {
  const [handle, setHandle] = useState(profile.handle);
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [bio, setBio] = useState(profile.bio);
  const [headerNote, setHeaderNote] = useState(profile.headerNote);
  const [aboutDescription, setAboutDescription] = useState(profile.aboutDescription);
  const [avatarUrl, setAvatarUrl] = useState(profile.avatarUrl);
  const [instagramHandle, setInstagramHandle] = useState(profile.instagramHandle);
  const [pinterestHandle, setPinterestHandle] = useState(profile.pinterestHandle);
  const [externalLinks, setExternalLinks] = useState<ProfileExternalLink[]>(profile.externalLinks);
  const [feedColumns, setFeedColumns] = useState<FeedColumnPreset>(profile.feedColumns);
  const [showHoverTitles, setShowHoverTitles] = useState(profile.showHoverTitles);
  const [showFooterInstagram, setShowFooterInstagram] = useState(profile.showFooterInstagram);
  const [pinOrderMode, setPinOrderMode] = useState<PinOrderMode>(profile.pinOrderMode);
  const [pinShuffleSeed, setPinShuffleSeed] = useState<number>(profile.pinShuffleSeed);

  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [avatarFailed, setAvatarFailed] = useState(false);

  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Keep form synced whenever Firestore profile finishes loading or updates
  useEffect(() => {
    setHandle(profile.handle);
    setDisplayName(profile.displayName);
    setBio(profile.bio);
    setHeaderNote(profile.headerNote);
    setAboutDescription(profile.aboutDescription);
    setAvatarUrl(profile.avatarUrl);
    setInstagramHandle(profile.instagramHandle);
    setPinterestHandle(profile.pinterestHandle);
    setExternalLinks(profile.externalLinks);
    setFeedColumns(profile.feedColumns);
    setShowHoverTitles(profile.showHoverTitles);
    setShowFooterInstagram(profile.showFooterInstagram);
    setPinOrderMode(profile.pinOrderMode);
    setPinShuffleSeed(profile.pinShuffleSeed);
    setAvatarFailed(false);
  }, [profile]);

  const isDirty = useMemo(() => {
    return (
      handle !== profile.handle ||
      displayName !== profile.displayName ||
      bio !== profile.bio ||
      headerNote !== profile.headerNote ||
      aboutDescription !== profile.aboutDescription ||
      avatarUrl !== profile.avatarUrl ||
      instagramHandle !== profile.instagramHandle ||
      pinterestHandle !== profile.pinterestHandle ||
      feedColumns !== profile.feedColumns ||
      showHoverTitles !== profile.showHoverTitles ||
      showFooterInstagram !== profile.showFooterInstagram ||
      pinOrderMode !== profile.pinOrderMode ||
      pinShuffleSeed !== profile.pinShuffleSeed ||
      JSON.stringify(externalLinks) !== JSON.stringify(profile.externalLinks)
    );
  }, [
    handle,
    displayName,
    bio,
    headerNote,
    aboutDescription,
    avatarUrl,
    instagramHandle,
    pinterestHandle,
    externalLinks,
    feedColumns,
    showHoverTitles,
    showFooterInstagram,
    pinOrderMode,
    pinShuffleSeed,
    profile,
  ]);

  const safePreviewAvatar =
    !avatarFailed && isSafeMediaOrLinkUrl(avatarUrl) ? avatarUrl : '';
  const previewMonogram = getProfileMonogram(displayName, handle);
  const previewColCount =
    GRID_OPTIONS.find((opt) => opt.value === feedColumns)?.cols ?? 4;
  const previewSocialLinks = useMemo(
    () =>
      resolvePrimarySocialLinks({
        ...profile,
        instagramHandle,
        pinterestHandle,
        externalLinks,
      }),
    [profile, instagramHandle, pinterestHandle, externalLinks]
  );

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingAvatar(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const uploaded = await adminUploadImage(file);
      setAvatarUrl(uploaded.imageUrl);
      setAvatarFailed(false);
      setStatusMessage('Foto de perfil enviada. Revise a prévia e clique em Salvar alterações.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao enviar avatar.');
    } finally {
      setIsUploadingAvatar(false);
      e.target.value = '';
    }
  }

  function handleAddExternalLink() {
    setErrorMessage('');
    const cleanLabel = newLinkLabel.trim().slice(0, BLUEPRINT_LIMITS.externalLinkLabelMax);
    let cleanUrl = newLinkUrl.trim();
    if (cleanUrl && !/^https?:\/\//i.test(cleanUrl)) {
      cleanUrl = `https://${cleanUrl}`;
    }

    if (!cleanLabel) {
      setErrorMessage('Informe o título do link externo (ex: Spotify, Site, Behance).');
      return;
    }
    if (!isSafeHttpUrl(cleanUrl)) {
      setErrorMessage('Informe uma URL válida iniciando com https:// ou http://.');
      return;
    }
    if (externalLinks.length >= BLUEPRINT_LIMITS.maxExternalLinks) {
      setErrorMessage(`Máximo de ${BLUEPRINT_LIMITS.maxExternalLinks} links externos.`);
      return;
    }

    setExternalLinks((prev) => [...prev, { label: cleanLabel, url: cleanUrl }]);
    setNewLinkLabel('');
    setNewLinkUrl('');
  }

  function handleRemoveExternalLink(index: number) {
    setExternalLinks((prev) => prev.filter((_, idx) => idx !== index));
  }

  function handleResetDraft() {
    setHandle(profile.handle);
    setDisplayName(profile.displayName);
    setBio(profile.bio);
    setHeaderNote(profile.headerNote);
    setAboutDescription(profile.aboutDescription);
    setAvatarUrl(profile.avatarUrl);
    setInstagramHandle(profile.instagramHandle);
    setPinterestHandle(profile.pinterestHandle);
    setExternalLinks(profile.externalLinks);
    setFeedColumns(profile.feedColumns);
    setShowHoverTitles(profile.showHoverTitles);
    setShowFooterInstagram(profile.showFooterInstagram);
    setPinOrderMode(profile.pinOrderMode);
    setPinShuffleSeed(profile.pinShuffleSeed);
    setAvatarFailed(false);
    setErrorMessage('');
    setStatusMessage('Alterações não salvas descartadas.');
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage('');
    setStatusMessage('');

    const cleanHandle = handle.trim();
    if (!BLUEPRINT_LIMITS.handlePattern.test(cleanHandle)) {
      setErrorMessage(
        'O username pode conter apenas letras, números, ponto (.), traço (-) ou sublinhado (_).'
      );
      return;
    }

    const cleanInstagram = instagramHandle.trim().replace(/^@+/, '');
    if (cleanInstagram && !BLUEPRINT_LIMITS.socialHandlePattern.test(cleanInstagram)) {
      setErrorMessage('Usuário do Instagram inválido. Use apenas letras, números, ponto e sublinhado.');
      return;
    }

    const cleanPinterest = pinterestHandle.trim().replace(/^@+/, '');
    if (cleanPinterest && !BLUEPRINT_LIMITS.pinterestHandlePattern.test(cleanPinterest)) {
      setErrorMessage('Usuário do Pinterest inválido.');
      return;
    }

    setIsSaving(true);
    try {
      await saveSiteProfile({
        ...profile,
        handle: cleanHandle,
        displayName: displayName.trim(),
        bio: bio.trim(),
        headerNote: headerNote.trim(),
        aboutDescription: aboutDescription.trim(),
        avatarUrl: avatarUrl.trim(),
        instagramHandle: cleanInstagram,
        pinterestHandle: cleanPinterest,
        externalLinks: sanitizeExternalLinks(externalLinks),
        feedColumns,
        showHoverTitles,
        showFooterInstagram,
        pinOrderMode,
        pinShuffleSeed:
          pinOrderMode === 'random' && pinShuffleSeed === 0
            ? generateRandomShuffleSeed()
            : pinShuffleSeed,
      });
      await onChanged();
      setStatusMessage('Personalização do perfil salva no Firestore e aplicada à galeria pública.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao salvar perfil.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-10 items-start">
      {/* Editable Profile Form */}
      <form onSubmit={handleSave} className="xl:col-span-7 space-y-8">
        {/* 1. Avatar & Basic Identity */}
        <section className="border border-neutral-200 p-6 space-y-6">
          <div>
            <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-500">
              Profile Settings · Identidade
            </p>
            <h2 className="text-lg font-medium tracking-tight text-black mt-0.5">
              Avatar, nome e cabeçalho
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <div className="w-20 h-20 rounded-full overflow-hidden bg-neutral-950 border border-neutral-200 flex items-center justify-center shrink-0">
              {safePreviewAvatar ? (
                <img
                  src={safePreviewAvatar}
                  alt={displayName || handle}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="font-serif text-2xl text-white">{previewMonogram}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-2 px-4 py-2 border border-neutral-300 text-xs uppercase tracking-[0.12em] text-black hover:border-black transition-colors cursor-pointer">
                <Upload className="w-3.5 h-3.5 stroke-[1.5]" />
                <span>{isUploadingAvatar ? 'Enviando...' : 'Enviar avatar'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  onChange={handleAvatarUpload}
                  disabled={isUploadingAvatar}
                  className="sr-only"
                />
              </label>

              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setAvatarUrl('');
                    setAvatarFailed(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 border border-neutral-200 text-xs uppercase tracking-[0.12em] text-neutral-600 hover:border-black hover:text-black transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Remover foto</span>
                </button>
              )}
            </div>
          </div>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
              URL da foto de perfil (opcional)
            </span>
            <input
              type="text"
              maxLength={BLUEPRINT_LIMITS.urlMax}
              value={avatarUrl}
              onChange={(e) => {
                setAvatarUrl(e.target.value);
                setAvatarFailed(false);
              }}
              placeholder="/api/uploads/... ou https://..."
              className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Nome de exibição
              </span>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.displayNameMax}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Username do site
              </span>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.handleMax}
                value={handle}
                onChange={(e) => setHandle(e.target.value.replace(/^@+/, ''))}
                required
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
              Biografia no cabeçalho ({bio.length}/{BLUEPRINT_LIMITS.bioMax})
            </span>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.bioMax}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Frase curta exibida abaixo do seu nome..."
              className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
              Informação complementar no cabeçalho (opcional)
            </span>
            <input
              type="text"
              maxLength={BLUEPRINT_LIMITS.headerNoteMax}
              value={headerNote}
              onChange={(e) => setHeaderNote(e.target.value)}
              placeholder="Ex: Cidade, ano ou nota discreta"
              className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
              Descrição na seção INFO ({aboutDescription.length}/{BLUEPRINT_LIMITS.aboutDescriptionMax})
            </span>
            <textarea
              rows={3}
              maxLength={BLUEPRINT_LIMITS.aboutDescriptionMax}
              value={aboutDescription}
              onChange={(e) => setAboutDescription(e.target.value)}
              placeholder="Texto editorial exibido quando o visitante abre INFO..."
              className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
            />
          </label>
        </section>

        {/* 2. Social & External Links */}
        <section className="border border-neutral-200 p-6 space-y-5">
          <div>
            <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-500">
              Links sociais e externos
            </p>
            <h2 className="text-lg font-medium tracking-tight text-black mt-0.5">
              Perfis e endereços externos
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Instagram (sem @)
              </span>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.socialHandleMax}
                value={instagramHandle}
                onChange={(e) => setInstagramHandle(e.target.value.replace(/^@+/, ''))}
                placeholder="victkttr"
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Pinterest (sem @, opcional)
              </span>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.socialHandleMax}
                value={pinterestHandle}
                onChange={(e) => setPinterestHandle(e.target.value.replace(/^@+/, ''))}
                placeholder="usuario"
                className="w-full px-3 py-2 text-sm border border-neutral-200 focus:border-black focus:outline-none bg-white"
              />
            </label>
          </div>

          <div className="pt-2 border-t border-neutral-100 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Links externos adicionais ({externalLinks.length}/{BLUEPRINT_LIMITS.maxExternalLinks})
              </span>
            </div>

            {externalLinks.length > 0 && (
              <ul className="space-y-2">
                {externalLinks.map((link, idx) => (
                  <li
                    key={`${link.url}-${idx}`}
                    className="flex items-center justify-between gap-3 border border-neutral-200 px-3 py-2 bg-neutral-50/60"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-black truncate">{link.label}</p>
                      <p className="text-[11px] text-neutral-500 truncate">{link.url}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveExternalLink(idx)}
                      aria-label={`Remover link ${link.label}`}
                      className="p-1.5 text-neutral-500 hover:text-red-700 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5 stroke-[1.5]" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {externalLinks.length < BLUEPRINT_LIMITS.maxExternalLinks && (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.externalLinkLabelMax}
                  value={newLinkLabel}
                  onChange={(e) => setNewLinkLabel(e.target.value)}
                  placeholder="Rótulo (ex: Spotify)"
                  className="sm:col-span-4 px-3 py-2 text-xs border border-neutral-200 focus:border-black focus:outline-none bg-white"
                />
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.externalLinkUrlMax}
                  value={newLinkUrl}
                  onChange={(e) => setNewLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="sm:col-span-6 px-3 py-2 text-xs border border-neutral-200 focus:border-black focus:outline-none bg-white"
                />
                <button
                  type="button"
                  onClick={handleAddExternalLink}
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 border border-neutral-300 text-[11px] uppercase tracking-[0.12em] text-black hover:border-black transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            )}
          </div>
        </section>

        {/* 3. Presentation Preferences */}
        <section className="border border-neutral-200 p-6 space-y-5">
          <div>
            <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-500">
              Apresentação pública
            </p>
            <h2 className="text-lg font-medium tracking-tight text-black mt-0.5">
              Grade e detalhes visuais
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {GRID_OPTIONS.map((opt) => {
              const selected = feedColumns === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setFeedColumns(opt.value)}
                  className={`p-3.5 border text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-black bg-neutral-50'
                      : 'border-neutral-200 hover:border-neutral-400 bg-white'
                  }`}
                >
                  <p className="text-xs font-medium text-black">{opt.label}</p>
                  <p className="text-[11px] text-neutral-500 mt-1">{opt.detail}</p>
                </button>
              );
            })}
          </div>

          <div className="space-y-3 pt-2 border-t border-neutral-100">
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <span className="text-[11px] uppercase tracking-[0.12em] text-neutral-500">
                Ordem dos Pins no feed
              </span>
              <button
                type="button"
                onClick={() => {
                  setPinOrderMode('random');
                  setPinShuffleSeed(generateRandomShuffleSeed(pinShuffleSeed));
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-neutral-300 text-[11px] uppercase tracking-[0.12em] text-black hover:border-black transition-colors cursor-pointer"
              >
                <Shuffle className="w-3 h-3 stroke-[1.5]" />
                <span>Aleatorizar Pins</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPinOrderMode('chronological')}
                className={`p-3.5 border text-left transition-colors cursor-pointer ${
                  pinOrderMode === 'chronological'
                    ? 'border-black bg-neutral-50'
                    : 'border-neutral-200 hover:border-neutral-400 bg-white'
                }`}
              >
                <p className="text-xs font-medium text-black">Por data (cronológica)</p>
                <p className="text-[11px] text-neutral-500 mt-1">
                  Exibe os Pins mais recentes primeiro.
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPinOrderMode('random');
                  if (pinShuffleSeed === 0) {
                    setPinShuffleSeed(generateRandomShuffleSeed());
                  }
                }}
                className={`p-3.5 border text-left transition-colors cursor-pointer ${
                  pinOrderMode === 'random'
                    ? 'border-black bg-neutral-50'
                    : 'border-neutral-200 hover:border-neutral-400 bg-white'
                }`}
              >
                <p className="text-xs font-medium text-black">Aleatória (embaralhada)</p>
                <p className="text-[11px] text-neutral-500 mt-1">
                  Mistura os Pins aleatoriamente em vez de ordenar por data.
                </p>
              </button>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <label className="flex items-center gap-3 text-xs text-neutral-800 cursor-pointer">
              <input
                type="checkbox"
                checked={showHoverTitles}
                onChange={(e) => setShowHoverTitles(e.target.checked)}
                className="w-4 h-4 accent-black cursor-pointer"
              />
              <span>Exibir legenda discreta ao passar o mouse sobre as imagens do feed</span>
            </label>

            <label className="flex items-center gap-3 text-xs text-neutral-800 cursor-pointer">
              <input
                type="checkbox"
                checked={showFooterInstagram}
                onChange={(e) => setShowFooterInstagram(e.target.checked)}
                className="w-4 h-4 accent-black cursor-pointer"
              />
              <span>Exibir link discreto do Instagram no rodapé e na barra lateral</span>
            </label>
          </div>
        </section>

        {errorMessage && (
          <p role="alert" className="text-xs text-red-700 bg-red-50 px-4 py-3 border border-red-200">
            {errorMessage}
          </p>
        )}
        {statusMessage && (
          <p className="text-xs text-neutral-800 bg-neutral-100 px-4 py-3 border border-neutral-200">
            {statusMessage}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={isSaving}
            className="px-6 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 disabled:opacity-35 transition-colors cursor-pointer"
          >
            {isSaving ? 'Salvando...' : 'Salvar alterações'}
          </button>

          {isDirty && (
            <button
              type="button"
              onClick={handleResetDraft}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 border border-neutral-300 text-xs uppercase tracking-[0.12em] text-neutral-700 hover:border-black hover:text-black transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Descartar</span>
            </button>
          )}
        </div>
      </form>

      {/* Real-Time Pre-Save VSCO Preview */}
      <aside className="xl:col-span-5 xl:sticky xl:top-8 space-y-3" aria-label="Visualização prévia do perfil">
        <div className="flex items-center justify-between">
          <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-500">
            Visualização prévia ao vivo
          </p>
          {isDirty && (
            <span className="text-[10px] uppercase tracking-[0.12em] text-black">
              Alterações não salvas
            </span>
          )}
        </div>

        <div className="border border-neutral-200 bg-white overflow-hidden">
          {/* Mini VSCO Frame */}
          <div className="flex min-h-[340px]">
            {/* Mini Pure Black Sidebar */}
            <div className="w-24 bg-black text-white p-3.5 flex flex-col justify-between shrink-0">
              <div className="space-y-5">
                <div className="flex items-center gap-1.5">
                  <VictkttrEmblem size={18} className="h-[18px] w-auto" />
                  <span className="text-[9px] uppercase tracking-[0.12em] truncate">
                    {handle || 'victkttr'}
                  </span>
                </div>
                <div className="space-y-2 text-[8px] uppercase tracking-[0.14em] text-neutral-400">
                  <p className="text-white">FEED</p>
                  <p>SEARCH</p>
                  <p>ARCHIVE</p>
                  <p>INFO</p>
                </div>
              </div>
              {showFooterInstagram && instagramHandle && (
                <p className="text-[8px] text-neutral-400 truncate">@{instagramHandle}</p>
              )}
            </div>

            {/* Mini White Canvas */}
            <div className="flex-1 p-5 flex flex-col justify-between min-w-0">
              <div>
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-full overflow-hidden bg-neutral-950 border border-neutral-200 flex items-center justify-center shrink-0">
                    {safePreviewAvatar ? (
                      <img
                        src={safePreviewAvatar}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="font-serif text-lg text-white">{previewMonogram}</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-base font-medium tracking-tight text-black truncate">
                      {displayName || handle || 'victkttr'}
                    </p>
                    <SocialIconRow links={previewSocialLinks} size="sm" className="mt-1.5" />
                    {bio && (
                      <p className="text-[11px] text-neutral-700 leading-snug mt-1 line-clamp-2">
                        {bio}
                      </p>
                    )}
                    {headerNote && (
                      <p className="text-[10px] text-neutral-500 mt-1 truncate">{headerNote}</p>
                    )}
                  </div>
                </div>

                {/* Hairline + RECENT */}
                <div className="mt-5 pt-2.5 border-t border-neutral-200 relative">
                  <span className="absolute -top-[1px] left-0 w-7 h-[2px] bg-black" />
                  <p className="text-[9px] uppercase tracking-[0.14em] text-black">RECENT</p>
                </div>

                {/* Grid Density Preview */}
                <div
                  className="mt-3 grid gap-2"
                  style={{ gridTemplateColumns: `repeat(${previewColCount}, minmax(0, 1fr))` }}
                >
                  {Array.from({ length: previewColCount * 2 }).map((_, i) => (
                    <div
                      key={i}
                      className={`bg-neutral-100 border border-neutral-200/70 ${
                        i % 2 === 0 ? 'aspect-[4/5]' : 'aspect-[1/1]'
                      } relative`}
                    >
                      {showHoverTitles && i === 0 && (
                        <div className="absolute inset-x-0 bottom-0 bg-black/55 px-1.5 py-1">
                          <div className="h-1 w-8 bg-white/80" />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Mini Footer */}
              <div className="mt-5 pt-2.5 border-t border-neutral-100 flex items-center justify-between text-[9px] text-neutral-400">
                <span className="truncate">© {new Date().getFullYear()} {handle || 'victkttr'}</span>
                {showFooterInstagram && instagramHandle && (
                  <span className="truncate">Instagram @{instagramHandle}</span>
                )}
              </div>
            </div>
          </div>

          {/* Mini INFO Drawer Preview */}
          <div className="border-t border-neutral-200 bg-neutral-50/70 p-4 space-y-2.5">
            <p className="text-[10px] uppercase tracking-[0.14em] text-neutral-500">
              Prévia da gaveta INFO & Links
            </p>
            {aboutDescription && (
              <p className="text-xs text-neutral-700 leading-relaxed">{aboutDescription}</p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              {instagramHandle && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 border border-neutral-200 bg-white text-[11px] text-black">
                  Instagram @{instagramHandle}
                  <ExternalLink className="w-2.5 h-2.5 text-neutral-400" />
                </span>
              )}
              {pinterestHandle && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 border border-neutral-200 bg-white text-[11px] text-black">
                  Pinterest @{pinterestHandle}
                  <ExternalLink className="w-2.5 h-2.5 text-neutral-400" />
                </span>
              )}
              {externalLinks.map((link, idx) => (
                <span
                  key={`${link.url}-${idx}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-neutral-200 bg-white text-[11px] text-black"
                >
                  {link.label}
                  <ExternalLink className="w-2.5 h-2.5 text-neutral-400" />
                </span>
              ))}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
