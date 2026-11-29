import React, { useState, useEffect } from 'react';
import { useStudio } from '../../context/StudioContext';
import { MediaAsset, AssetType, StemCategory } from '../../types';
import { api } from '../../lib/api';
import { ExternalStudioBridgeModal } from '../layout/ExternalStudioBridgeModal';
import {
  FolderOpen,
  UploadCloud,
  Film,
  Image as ImageIcon,
  Volume2,
  Music,
  ExternalLink,
  Loader2,
  Copy,
  Check,
  Search,
  Globe,
  Trash2,
} from 'lucide-react';

export const MediaBinView: React.FC = () => {
  const { project, addToast, notifyTimelineChanged } = useStudio();
  const [mediaList, setMediaList] = useState<MediaAsset[]>([]);
  const [activeFilter, setActiveFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // External URL ingestion form
  const [showIngestUrl, setShowIngestUrl] = useState(false);
  const [externalUrl, setExternalUrl] = useState('');
  const [externalType, setExternalType] = useState('VIDEO_CLIP');
  const [isIngesting, setIsIngesting] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [isBridgeOpen, setIsBridgeOpen] = useState(false);

  useEffect(() => {
    if (project?.id) {
      loadMedia();
    }
  }, [project?.id]);

  const loadMedia = async () => {
    if (!project?.id) return;
    setIsLoading(true);
    try {
      const items = await api.listProjectMedia(project.id);
      setMediaList(items);
    } catch (err: any) {
      addToast(`Failed to load media bin: ${err.message}`, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !project) return;

    setIsUploading(true);
    setMediaError(null);
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const lower = file.name.toLowerCase();
        const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv)$/.test(lower);
        const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/.test(lower);
        const isAudio = file.type.startsWith('audio/') || /\.(wav|mp3|aac|ogg|m4a)$/.test(lower);

        if (!isVideo && !isImage && !isAudio) {
          throw new Error(
            `Unsupported file format "${file.name}" (${file.type || 'unknown MIME'}). Accepted formats: Video (.mp4, .mov, .webm), Image (.png, .jpg, .webp), Audio (.wav, .mp3, .aac).`,
          );
        }

        let assetType = 'VIDEO_CLIP';
        let stemCategory = 'VIDEO';
        if (isImage) {
          assetType = 'IMAGE_KEYFRAME';
          stemCategory = 'IMAGE';
        } else if (isAudio) {
          assetType = 'AUDIO_FOLEY';
          stemCategory = 'FOLEY_ACTION';
        }

        await api.uploadFileToMinIO(file, project.id, assetType, stemCategory);
      }
      addToast(`Successfully ingested ${files.length} asset(s) to S3 Vault.`, 'success');
      await loadMedia();
      notifyTimelineChanged();
    } catch (err: any) {
      const msg = err?.message || String(err);
      setMediaError(msg);
      addToast(`Upload failed: ${msg}`, 'error');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleIngestExternal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    setMediaError(null);
    if (!externalUrl.trim()) {
      setMediaError('Validation error: Please enter a valid http:// or https:// media URL.');
      return;
    }

    setIsIngesting(true);
    try {
      await api.ingestExternal(project.id, {
        sourceUrl: externalUrl.trim(),
        assetType: externalType,
        stemCategory: externalType.includes('AUDIO') ? 'FOLEY_ACTION' : externalType.includes('IMAGE') ? 'IMAGE' : 'VIDEO',
      });
      addToast('External media successfully ingested to S3 storage.', 'success');
      setExternalUrl('');
      setShowIngestUrl(false);
      await loadMedia();
      notifyTimelineChanged();
    } catch (err: any) {
      const msg = err?.message || String(err);
      setMediaError(msg);
      addToast(`Ingest failed: ${msg}`, 'error');
    } finally {
      setIsIngesting(false);
    }
  };

  const handleDeleteAsset = async (item: MediaAsset) => {
    if (!project) return;
    setMediaError(null);
    try {
      await api.deleteProjectMedia(project.id, item.id);
      addToast('Media asset deleted from PostgreSQL and MinIO S3.', 'success');
      await loadMedia();
      notifyTimelineChanged();
    } catch (err: any) {
      const msg = err?.message || String(err);
      setMediaError(msg);
      addToast(msg, 'error');
    }
  };

  const getAssetDisplayName = (s3Key: string) => {
    const raw = s3Key.split('/').pop() || 'media-asset';
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  };

  const copyUrl = (url: string, id: string) => {
    navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
    addToast('Direct asset URL copied to clipboard.', 'info');
  };

  const filtered = mediaList.filter((m) => {
    const matchesFilter =
      activeFilter === 'ALL' ||
      (activeFilter === 'VIDEO' && (m.assetType === AssetType.VIDEO_CLIP || m.stemCategory === StemCategory.VIDEO)) ||
      (activeFilter === 'IMAGE' && (m.assetType === AssetType.IMAGE_KEYFRAME || m.stemCategory === StemCategory.IMAGE)) ||
      (activeFilter === 'AUDIO' &&
        (m.assetType === AssetType.AUDIO_VOICEOVER ||
          m.assetType === AssetType.AUDIO_MUSIC ||
          m.assetType === AssetType.AUDIO_FOLEY ||
          m.stemCategory === StemCategory.DIALOGUE_TTS ||
          m.stemCategory === StemCategory.SCORE_MUSIC ||
          m.stemCategory === StemCategory.FOLEY_ACTION));

    const decodedKey = getAssetDisplayName(m.s3Key).toLowerCase();
    const matchesSearch =
      !searchQuery.trim() ||
      decodedKey.includes(searchQuery.toLowerCase()) ||
      m.s3Key.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.stemCategory.toLowerCase().includes(searchQuery.toLowerCase());

    return matchesFilter && matchesSearch;
  });

  return (
    <div className="flex-1 flex flex-col bg-[#07090f] overflow-hidden">
      {/* Media Bin Header Toolbar */}
      <div className="px-8 py-4 border-b border-slate-800 bg-slate-950/40 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 p-1 rounded-xl text-xs">
            {['ALL', 'VIDEO', 'IMAGE', 'AUDIO'].map((tab) => (
              <button
                key={tab}
                data-testid={`media-filter-${tab}`}
                onClick={() => setActiveFilter(tab)}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${activeFilter === tab
                  ? 'bg-slate-800 text-cyan-400 border border-slate-700'
                  : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              data-testid="media-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter assets by name or stem..."
              className="pl-8 pr-3 py-1.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 w-56 font-mono"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="media-external-bridge-btn"
            onClick={() => setIsBridgeOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 border border-cyan-500/40 text-cyan-300 rounded-xl text-xs font-semibold transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            External Studio Bridge
          </button>

          <button
            data-testid="ingest-url-toggle-btn"
            onClick={() => setShowIngestUrl(!showIngestUrl)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-slate-100 rounded-xl text-xs font-semibold transition-colors"
          >
            <Globe className="w-3.5 h-3.5 text-violet-400" />
            Ingest URL
          </button>

          <label className="flex items-center gap-1.5 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded-xl text-xs font-bold transition-colors cursor-pointer shadow-lg shadow-cyan-500/10">
            <input
              data-testid="media-upload-input"
              type="file"
              multiple
              accept="image/*,video/*,audio/*"
              onChange={handleFileUpload}
              disabled={isUploading}
              className="hidden"
            />
            {isUploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <UploadCloud className="w-3.5 h-3.5" />
            )}
            Upload Direct (BYO Media)
          </label>
        </div>
      </div>

      {/* Optional Ingest URL Sub-Bar */}
      {showIngestUrl && (
        <form noValidate onSubmit={handleIngestExternal} className="px-8 py-3 bg-slate-950 border-b border-slate-800 flex items-center gap-3 animate-in fade-in duration-100 text-xs">
          <Globe className="w-4 h-4 text-violet-400 shrink-0" />
          <input
            data-testid="ingest-url-input"
            type="url"
            value={externalUrl}
            onChange={(e) => setExternalUrl(e.target.value)}
            placeholder="https://example.com/drone-shot.mp4 or s3 media url..."
            className="flex-1 px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-slate-100 placeholder-slate-500 font-mono"
          />
          <select
            value={externalType}
            onChange={(e) => setExternalType(e.target.value)}
            className="px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-slate-100"
          >
            <option value="VIDEO_CLIP">Video Clip</option>
            <option value="IMAGE_KEYFRAME">Image Keyframe</option>
            <option value="AUDIO_FOLEY">Audio Foley / SFX</option>
            <option value="AUDIO_MUSIC">Music Score Track</option>
          </select>
          <button
            data-testid="ingest-url-submit-btn"
            type="submit"
            disabled={isIngesting}
            className="px-4 py-1.5 bg-violet-600 hover:bg-violet-500 text-white font-semibold rounded-lg disabled:opacity-50"
          >
            {isIngesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Ingest to S3 Vault'}
          </button>
        </form>
      )}

      {mediaError && (
        <div
          data-testid="media-bin-error"
          className="mx-8 mt-4 p-3.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
        >
          {mediaError}
        </div>
      )}

      {/* Media Grid */}
      <div className="flex-1 overflow-y-auto p-8">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500 text-xs gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-cyan-500" />
            Scanning S3 Object Vault...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-24 text-center border-2 border-dashed border-slate-800 rounded-3xl bg-slate-950/30 p-12">
            <FolderOpen className="w-12 h-12 text-slate-600 mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-slate-200">No Media Assets in Bin</h3>
            <p className="text-xs text-slate-400 max-w-sm mx-auto mt-1 mb-4 leading-relaxed">
              Upload external reference clips, background plates, or music stems to use in your storyboard and timeline.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-5">
            {filtered.map((item) => (
              <div
                key={item.id}
                className="group relative bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-2xl overflow-hidden shadow-lg flex flex-col justify-between"
              >
                {/* Media Preview Thumbnail / Player */}
                <div className="aspect-video bg-slate-950 flex items-center justify-center overflow-hidden relative">
                  {item.assetType === AssetType.IMAGE_KEYFRAME ? (
                    <img src={item.publicUrl} alt="" className="w-full h-full object-cover" />
                  ) : item.assetType === AssetType.VIDEO_CLIP ? (
                    <video src={item.publicUrl} controls className="w-full h-full object-cover" />
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-2 text-violet-400 p-4">
                      <Music className="w-8 h-8" />
                      <audio src={item.publicUrl} controls className="w-full max-w-[140px] h-6 mt-1" />
                    </div>
                  )}

                  <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-black/70 text-cyan-400 border border-slate-700/60 backdrop-blur-sm">
                    {item.stemCategory}
                  </span>
                </div>

                <div className="p-3 text-xs space-y-1">
                  <p className="font-semibold text-slate-200 truncate" title={getAssetDisplayName(item.s3Key)}>
                    {getAssetDisplayName(item.s3Key)}
                  </p>
                  <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono gap-2">
                    <span className="truncate">{item.mimeType}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.width && item.height ? (
                        <span className="text-cyan-400">{item.width}x{item.height}</span>
                      ) : null}
                      {typeof item.durationSec === 'number' && item.durationSec > 0 ? (
                        <span className="text-emerald-400">{item.durationSec.toFixed(1)}s</span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="px-3 py-2 border-t border-slate-800/80 bg-slate-950/40 flex items-center justify-between">
                  <span className="text-[10px] text-slate-500 font-mono">
                    {item.origin === 'USER_UPLOAD' ? 'BYO Upload' : 'AI Render'}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => copyUrl(item.publicUrl, item.id)}
                      className="p-1.5 text-slate-400 hover:text-cyan-400 transition-colors"
                      title="Copy Public URL"
                    >
                      {copiedId === item.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <a
                      href={item.publicUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 text-slate-400 hover:text-slate-200 transition-colors"
                      title="Open in new tab"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      data-testid="delete-media-btn"
                      onClick={() => handleDeleteAsset(item)}
                      className="p-1.5 text-slate-400 hover:text-rose-400 transition-colors"
                      title="Delete Media Asset"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {project?.id && (
        <ExternalStudioBridgeModal
          isOpen={isBridgeOpen}
          onClose={() => setIsBridgeOpen(false)}
          projectId={project.id}
          targetType="MEDIA_BIN"
          targetLabel={`${project.title} — Media Bin`}
          subject={project.title}
          roleOrScene={project.genre}
          visualStyle={project.productionMedium}
          aspectRatio={project.aspectRatio}
        />
      )}
    </div>
  );
};
