import React, { useState, useEffect } from 'react';
import { useStudio } from '../../context/StudioContext';
import { MediaAsset, AssetType, StemCategory, TrackType, EqPreset } from '../../types';
import { api } from '../../lib/api';
import { X, UploadCloud, Film, Image as ImageIcon, Music, Volume2, Loader2, Copy, Check, Plus } from 'lucide-react';

export const SlideOutMediaDrawer: React.FC = () => {
  const { project, isMediaDrawerOpen, setMediaDrawerOpen, addToast, refreshProject, notifyTimelineChanged, timelineRevision } = useStudio();
  const [mediaList, setMediaList] = useState<MediaAsset[]>([]);
  const [activeFilter, setActiveFilter] = useState<'ALL' | 'VIDEO' | 'IMAGE' | 'AUDIO'>('ALL');
  const [isLoading, setIsLoading] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (isMediaDrawerOpen && project?.id) {
      loadMedia();
    }
  }, [isMediaDrawerOpen, project?.id, timelineRevision]);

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
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        let assetType = 'VIDEO_CLIP';
        let stemCategory = 'VIDEO';
        if (file.type.startsWith('image/')) {
          assetType = 'IMAGE_KEYFRAME';
          stemCategory = 'IMAGE';
        } else if (file.type.startsWith('audio/')) {
          assetType = 'AUDIO_FOLEY';
          stemCategory = 'FOLEY_ACTION';
        }

        await api.uploadFileToMinIO(file, project.id, assetType, stemCategory);
      }
      addToast(`Uploaded ${files.length} asset(s) successfully!`, 'success');
      await loadMedia();
    } catch (err: any) {
      addToast(`Upload failed: ${err.message}`, 'error');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const copyUrl = (url: string, id: string) => {
    navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
    addToast('Asset public URL copied to clipboard!', 'info');
  };

  const handleAddToTimeline = async (item: MediaAsset) => {
    if (!project) return;
    try {
      const isAudio =
        item.assetType === AssetType.AUDIO_VOICEOVER ||
        item.assetType === AssetType.AUDIO_MUSIC ||
        item.assetType === AssetType.AUDIO_FOLEY ||
        item.stemCategory === StemCategory.DIALOGUE_TTS ||
        item.stemCategory === StemCategory.SCORE_MUSIC ||
        item.stemCategory === StemCategory.FOLEY_ACTION;

      // Fetch fresh timeline to get current tracks and clips
      const timeline = await api.getTimeline(project.id);
      const targetTrackType = isAudio ? TrackType.AUDIO_A1 : TrackType.VIDEO_V1;
      let targetTrack = timeline.tracks?.find(
        (t) => t.trackType === targetTrackType || (isAudio ? t.trackType.includes('AUDIO') : t.trackType.includes('VIDEO'))
      );

      if (!targetTrack) {
        targetTrack = await api.createTrack(project.id, {
          trackType: targetTrackType,
          name: isAudio ? 'AUDIO_A1' : 'VIDEO_V1',
          trackGainDb: 0,
          eqPreset: EqPreset.FLAT,
        });
      }

      // Calculate clip start time at the end of current clips on this track
      const existingClips = timeline.clips?.filter((c) => c.trackId === targetTrack!.id) || [];
      const startTimeSec = existingClips.reduce(
        (max: number, c) => Math.max(max, c.endTimelineSec || (c.startTimelineSec + 5)),
        0
      );
      const durationSec = item.durationSec || 5;

      await api.addClip(project.id, {
        trackId: targetTrack.id,
        mediaAssetId: item.id,
        startTimeSec,
        durationSec,
        trimInSec: 0,
        trimOutSec: durationSec,
      });

      addToast(`Added "${item.s3Key.split('/').pop() || 'media'}" to track ${targetTrack.name || targetTrack.trackType}!`, 'success');
      notifyTimelineChanged();
      await refreshProject();
    } catch (err: any) {
      addToast(`Failed to add clip: ${err.message}`, 'error');
    }
  };

  if (!isMediaDrawerOpen) return null;

  const filtered = mediaList.filter((m) => {
    if (activeFilter === 'VIDEO') return m.assetType === AssetType.VIDEO_CLIP || m.stemCategory === StemCategory.VIDEO;
    if (activeFilter === 'IMAGE') return m.assetType === AssetType.IMAGE_KEYFRAME || m.stemCategory === StemCategory.IMAGE;
    if (activeFilter === 'AUDIO')
      return (
        m.assetType === AssetType.AUDIO_VOICEOVER ||
        m.assetType === AssetType.AUDIO_MUSIC ||
        m.assetType === AssetType.AUDIO_FOLEY ||
        m.stemCategory === StemCategory.DIALOGUE_TTS ||
        m.stemCategory === StemCategory.SCORE_MUSIC ||
        m.stemCategory === StemCategory.FOLEY_ACTION
      );
    return true;
  });

  return (
    <div
      data-testid="slideout-media-drawer"
      className="fixed inset-y-0 right-0 w-96 bg-slate-900 border-l border-slate-800 shadow-2xl z-50 flex flex-col backdrop-blur-xl animate-in slide-in-from-right duration-200"
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-950/40">
        <div className="flex items-center gap-2.5">
          <Film className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">Project Media Bin & Vault</h3>
        </div>
        <button
          onClick={() => setMediaDrawerOpen(false)}
          className="text-slate-400 hover:text-slate-200 transition-colors p-1"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1 px-4 py-2.5 border-b border-slate-800/80 bg-slate-950/20 text-xs">
        {(['ALL', 'VIDEO', 'IMAGE', 'AUDIO'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveFilter(tab)}
            className={`px-3 py-1 rounded-md font-medium transition-colors ${
              activeFilter === tab
                ? 'bg-slate-800 text-cyan-400 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Upload Zone */}
      <div className="p-4 border-b border-slate-800/60 bg-slate-950/40">
        <label className="flex flex-col items-center justify-center p-3.5 border-2 border-dashed border-slate-700/80 hover:border-cyan-500/50 rounded-xl cursor-pointer transition-colors group">
          <input
            type="file"
            multiple
            accept="image/*,video/*,audio/*"
            onChange={handleFileUpload}
            disabled={isUploading}
            className="hidden"
          />
          {isUploading ? (
            <div className="flex items-center gap-2 text-xs text-cyan-400 font-medium">
              <Loader2 className="w-4 h-4 animate-spin" /> Uploading to MinIO...
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-400 group-hover:text-cyan-400 transition-colors">
              <UploadCloud className="w-4 h-4" />
              <span>Drag & drop or browse media to upload</span>
            </div>
          )}
        </label>
      </div>

      {/* Media Grid / List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-500 text-xs gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-cyan-500" />
            Loading media items...
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 text-slate-500 text-xs">
            No media found in this filter.
          </div>
        ) : (
          filtered.map((item) => (
            <div
              key={item.id}
              draggable={true}
              onDragStart={(e) => {
                e.dataTransfer.setData(
                  'application/json',
                  JSON.stringify({
                    mediaAssetId: item.id,
                    durationSec: item.durationSec || 5,
                    assetType: item.assetType,
                  })
                );
              }}
              onClick={() => handleAddToTimeline(item)}
              className="group p-2.5 bg-slate-950/60 border border-slate-800 hover:border-cyan-500/50 rounded-xl flex items-center gap-3 transition-colors cursor-pointer"
            >
              <div className="w-14 h-14 bg-slate-900 rounded-lg flex items-center justify-center shrink-0 overflow-hidden border border-slate-800 pointer-events-none">
                {item.assetType === AssetType.IMAGE_KEYFRAME ? (
                  <img src={item.publicUrl} alt="" className="w-full h-full object-cover" />
                ) : item.assetType === AssetType.VIDEO_CLIP ? (
                  <video src={item.publicUrl} className="w-full h-full object-cover" />
                ) : (
                  <Volume2 className="w-5 h-5 text-violet-400" />
                )}
              </div>

              <div className="flex-1 min-w-0 text-xs pointer-events-none">
                <div className="font-medium text-slate-200 truncate">
                  {(() => {
                    const raw = item.s3Key.split('/').pop() || 'media-asset';
                    try {
                      return decodeURIComponent(raw);
                    } catch {
                      return raw;
                    }
                  })()}
                </div>
                <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                  <span className="font-mono">{item.stemCategory}</span>
                  {item.width && item.height ? <span>{item.width}x{item.height}</span> : null}
                  {typeof item.durationSec === 'number' && item.durationSec > 0 ? (
                    <span>{item.durationSec.toFixed(1)}s</span>
                  ) : null}
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAddToTimeline(item);
                  }}
                  className="px-2 py-1 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 rounded-lg text-[10px] font-semibold flex items-center gap-1 transition-colors"
                  title="Insert clip onto timeline"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    copyUrl(item.publicUrl, item.id);
                  }}
                  className="p-1.5 text-slate-400 hover:text-cyan-400 transition-colors rounded-lg hover:bg-slate-800"
                  title="Copy Media URL"
                >
                  {copiedId === item.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
