import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { AuditionTakeItem, VoiceProfile } from '../../types';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Lock,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';

interface CastingBoothPanelProps {
  projectId: string;
  voiceProfile: VoiceProfile | null;
  editingVoiceId: string | null;
  onAuditionSaved: (audioUrl: string, updatedHistory?: AuditionTakeItem[]) => void;
  addToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

const DEFAULT_SCRIPTS: Record<string, string> = {
  EGYPTIAN_ARABIC: 'كل ظل في القاهرة فاكر الاسم ده، والساعة النحاس لسه بتعد لورا.',
  EGYPTIAN_ACCENTED_ENGLISH: 'Listen closely. Every shadow in Old Cairo remembers a name.',
  MODERN_STANDARD_ARABIC: 'كلُّ ظلٍّ في هذه المدينةِ يذكرُ اسماً، والساعةُ النحاسيةُ لا تزالُ تدورُ إلى الوراء.',
  LEVANTINE_ARABIC: 'اسمعني منيح، كل زاوية بهالمدينة بتعرف شو صار بالليل.',
  GULF_ARABIC: 'اسمعني زين، الوقت يمشي بسرعة وما عندنا فرصة ثانية.',
  BRITISH_RP: 'Look closely at what was left behind. Time itself is running in reverse.',
  AMERICAN_NOIR: 'Every shadow in this city remembers a name, and the brass clock is still counting backwards.',
  CUSTOM: 'Every shadow in this city remembers a name, and the brass clock is still counting backwards.',
};

export const CastingBoothPanel: React.FC<CastingBoothPanelProps> = ({
  projectId,
  voiceProfile,
  editingVoiceId,
  onAuditionSaved,
  addToast,
}) => {
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof api.getTtsCatalog>> | null>(null);
  const [archetypeFilter, setArchetypeFilter] = useState<string>('ALL');
  const [selectedVoice, setSelectedVoice] = useState<string>(
    voiceProfile?.castingConfig?.preferredVoiceName || 'Charon',
  );
  const [accent, setAccent] = useState<string>(voiceProfile?.castingConfig?.accent || 'AMERICAN_NOIR');
  const [customAccent, setCustomAccent] = useState<string>(voiceProfile?.castingConfig?.customAccent || '');
  const [emotion, setEmotion] = useState<string>(voiceProfile?.castingConfig?.emotion || 'CALM_CONTROLLED');
  const [pacing, setPacing] = useState<string>(voiceProfile?.castingConfig?.pacing || 'NATURAL_CINEMA');
  const [subtextNote, setSubtextNote] = useState<string>(voiceProfile?.castingConfig?.subtextNote || '');
  const [sampleText, setSampleText] = useState<string>(
    DEFAULT_SCRIPTS[voiceProfile?.castingConfig?.accent || 'AMERICAN_NOIR'] || DEFAULT_SCRIPTS.AMERICAN_NOIR,
  );
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  const [history, setHistory] = useState<AuditionTakeItem[]>(voiceProfile?.auditionHistory || []);
  const [isAuditioning, setIsAuditioning] = useState(false);
  const [isSyncingShots, setIsSyncingShots] = useState(false);
  const [abCompareMode, setAbCompareMode] = useState(false);
  const [playingTakeId, setPlayingTakeId] = useState<string | null>(null);
  const [playProgress, setPlayProgress] = useState<Record<string, number>>({});
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});

  useEffect(() => {
    if (!projectId) return;
    api.getTtsCatalog(projectId).then(setCatalog).catch(() => {});
  }, [projectId]);

  useEffect(() => {
    setSelectedVoice(voiceProfile?.castingConfig?.preferredVoiceName || 'Charon');
    const nextAccent = voiceProfile?.castingConfig?.accent || 'AMERICAN_NOIR';
    setAccent(nextAccent);
    setCustomAccent(voiceProfile?.castingConfig?.customAccent || '');
    setEmotion(voiceProfile?.castingConfig?.emotion || 'CALM_CONTROLLED');
    setPacing(voiceProfile?.castingConfig?.pacing || 'NATURAL_CINEMA');
    setSubtextNote(voiceProfile?.castingConfig?.subtextNote || '');
    setHistory(voiceProfile?.auditionHistory || []);
  }, [voiceProfile?.id]);

  // Stop any active audition playback cleanly when unmounting or switching voice profiles
  useEffect(() => {
    return () => {
      for (const el of Object.values(audioRefs.current)) {
        if (el) {
          el.pause();
          el.currentTime = 0;
        }
      }
      setPlayingTakeId(null);
    };
  }, [voiceProfile?.id]);

  const filteredVoices = useMemo(() => {
    const voices = catalog?.voices || [];
    if (archetypeFilter === 'ALL') return voices;
    return voices.filter((v) => v.archetype === archetypeFilter);
  }, [catalog, archetypeFilter]);

  const handleStepVoice = (dir: -1 | 1) => {
    if (filteredVoices.length === 0) return;
    const idx = filteredVoices.findIndex((v) => v.id === selectedVoice);
    const nextIdx = idx < 0 ? 0 : (idx + dir + filteredVoices.length) % filteredVoices.length;
    setSelectedVoice(filteredVoices[nextIdx].id);
  };

  const handleAccentChange = (nextAccent: string) => {
    setAccent(nextAccent);
    if (Object.values(DEFAULT_SCRIPTS).includes(sampleText)) {
      setSampleText(DEFAULT_SCRIPTS[nextAccent] || DEFAULT_SCRIPTS.AMERICAN_NOIR);
    }
  };

  const pauseAllExcept = (activeId: string | null) => {
    for (const [id, el] of Object.entries(audioRefs.current)) {
      if (el && id !== activeId && !el.paused) {
        el.pause();
      }
    }
  };

  const togglePlayTake = (takeId: string) => {
    const el = audioRefs.current[takeId];
    if (!el) return;
    if (el.paused) {
      pauseAllExcept(takeId);
      el.play().catch(() => {});
      setPlayingTakeId(takeId);
    } else {
      el.pause();
      setPlayingTakeId(null);
    }
  };

  const handleRunAudition = async (lockAsDefault = false) => {
    if (!editingVoiceId) return;
    setIsAuditioning(true);
    try {
      const res = await api.generateVoiceAudition(projectId, editingVoiceId, {
        sampleText,
        voiceName: selectedVoice,
        accent,
        customAccent,
        emotion,
        pacing,
        subtextNote,
        lockAsDefault,
      });
      const nextHistory: AuditionTakeItem[] = res.auditionHistory || history;
      setHistory(nextHistory);
      onAuditionSaved(res.audioUrl, nextHistory);
      window.dispatchEvent(new CustomEvent('cinecraft:project-updated'));
      addToast(
        `${lockAsDefault ? 'Locked' : 'Auditioned'} ${res.voiceName} (${res.accent}, ${res.estimatedWpm} WPM).`,
        'success',
      );
    } catch (err: any) {
      addToast(`Audition failed: ${err?.message || String(err)}`, 'error');
    } finally {
      setIsAuditioning(false);
    }
  };

  const handleDeleteTake = async (takeId: string) => {
    if (!editingVoiceId) return;
    try {
      const updated = await api.deleteVoiceAuditionTake(projectId, editingVoiceId, takeId);
      setHistory(updated.auditionHistory || []);
      addToast('Audition take removed.', 'info');
    } catch (err: any) {
      addToast(`Delete failed: ${err?.message || String(err)}`, 'error');
    }
  };

  const handleSyncShots = async () => {
    if (!editingVoiceId) return;
    setIsSyncingShots(true);
    try {
      const res = await api.syncCharacterShots(projectId, editingVoiceId);
      window.dispatchEvent(new CustomEvent('cinecraft:project-updated'));
      addToast(
        `Synced ${res.syncedShots}/${res.matchedShots} dialogue shot(s) with ${selectedVoice}.`,
        'success',
      );
    } catch (err: any) {
      addToast(`Sync shots failed: ${err?.message || String(err)}`, 'error');
    } finally {
      setIsSyncingShots(false);
    }
  };

  const displayedHistory = abCompareMode ? history.slice(0, 2) : history;

  return (
    <div
      data-testid="casting-booth-panel"
      className="p-3.5 bg-slate-950/90 border border-violet-500/30 rounded-xl space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-violet-300 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5" /> Vox-Absolute-Zenith Casting Booth (30 Gemini Voices)
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="prev-voice-btn"
            onClick={() => handleStepVoice(-1)}
            className="px-2 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded text-[10px] text-slate-300 flex items-center gap-0.5"
          >
            <ChevronLeft className="w-3 h-3" /> Prev Voice
          </button>
          <button
            type="button"
            data-testid="next-voice-btn"
            onClick={() => handleStepVoice(1)}
            className="px-2 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded text-[10px] text-slate-300 flex items-center gap-0.5"
          >
            Next Voice <ChevronRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Archetype Filter Pills */}
      <div className="flex flex-wrap gap-1 text-[10px]">
        {[
          { id: 'ALL', label: `All (${catalog?.voices?.length || 30})` },
          { id: 'DEEP_MALE', label: 'Deep Male (10)' },
          { id: 'AGILE_MALE', label: 'Agile Male (5)' },
          { id: 'DRAMATIC_FEMALE', label: 'Female (12)' },
          { id: 'CREATURE_NARRATOR', label: 'Creature / Narrator (3)' },
        ].map((pill) => (
          <button
            key={pill.id}
            type="button"
            onClick={() => setArchetypeFilter(pill.id)}
            className={`px-2 py-1 rounded-md font-semibold transition-colors ${
              archetypeFilter === pill.id
                ? 'bg-violet-500/30 text-violet-200 border border-violet-500/50'
                : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
            }`}
          >
            {pill.label}
          </button>
        ))}
      </div>

      {/* 30-Voice Actor Roster */}
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 max-h-28 overflow-y-auto pr-1">
        {filteredVoices.map((v) => (
          <button
            key={v.id}
            type="button"
            data-testid={`voice-actor-${v.id}`}
            onClick={() => setSelectedVoice(v.id)}
            className={`p-1.5 rounded-lg border text-left transition-colors ${
              selectedVoice === v.id
                ? 'bg-cyan-950/60 border-cyan-500 text-cyan-200'
                : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700'
            }`}
            title={`${v.pitchRegister} • ${v.timbreTags.join(', ')} — ${v.bestFor}`}
          >
            <div className="text-[11px] font-bold truncate">{v.name}</div>
            <div className="text-[9px] text-slate-400 truncate">{v.pitchRegister}</div>
          </button>
        ))}
      </div>

      {/* Dialect & Accent Studio */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <label className="block text-[10px] text-slate-400 mb-1">Dialect & Accent Studio</label>
          <select
            data-testid="casting-accent-select"
            value={accent}
            onChange={(e) => handleAccentChange(e.target.value)}
            className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-[11px] text-slate-100"
          >
            {(catalog?.accents || [
              { id: 'EGYPTIAN_ARABIC', label: 'العامية المصرية (Egyptian Arabic)' },
              { id: 'EGYPTIAN_ACCENTED_ENGLISH', label: 'إنجليزي بلكنة مصرية (Cairo-Accented English)' },
              { id: 'MODERN_STANDARD_ARABIC', label: 'العربية الفصحى (Modern Standard Arabic)' },
              { id: 'LEVANTINE_ARABIC', label: 'شامي (Levantine Arabic)' },
              { id: 'GULF_ARABIC', label: 'خليجي (Gulf Arabic)' },
              { id: 'BRITISH_RP', label: 'British RP' },
              { id: 'AMERICAN_NOIR', label: 'American Noir' },
              { id: 'CUSTOM', label: 'Custom Dialect / Accent' },
            ]).map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10px] text-slate-400 mb-1">Scene Subtext Note (Silent Director Cue)</label>
          <input
            type="text"
            value={subtextNote}
            onChange={(e) => setSubtextNote(e.target.value)}
            placeholder="e.g. Hiding fear behind calm poise"
            className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-[11px] text-slate-100"
          />
        </div>
      </div>

      {accent === 'CUSTOM' && (
        <input
          type="text"
          value={customAccent}
          onChange={(e) => setCustomAccent(e.target.value)}
          placeholder="Custom dialect / phonetic accent notes..."
          className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-[11px] text-slate-100"
        />
      )}

      {/* Emotion & Pacing Matrix */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] text-slate-400 mr-1">Emotion:</span>
          {[
            { id: 'CALM_CONTROLLED', label: 'Calm' },
            { id: 'WHISPERED_TENSE', label: 'Whispered' },
            { id: 'URGENT_INTENSE', label: 'Urgent' },
            { id: 'COLD_MENACING', label: 'Cold' },
            { id: 'EMOTIONAL_VULNERABLE', label: 'Vulnerable' },
            { id: 'AUTHORITATIVE', label: 'Authoritative' },
          ].map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => setEmotion(e.id)}
              className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                emotion === e.id ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40' : 'bg-slate-900 text-slate-400 border border-slate-800'
              }`}
            >
              {e.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] text-slate-400 mr-1">Pacing:</span>
          {[
            { id: 'SLOW_DELIBERATE', label: 'Slow' },
            { id: 'NATURAL_CINEMA', label: 'Natural' },
            { id: 'FAST_URGENT', label: 'Fast' },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPacing(p.id)}
              className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                pacing === p.id ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'bg-slate-900 text-slate-400 border border-slate-800'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1-Click Dialect Preset Chips & Audition Script */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => {
                setAccent('EGYPTIAN_ARABIC');
                setSampleText('يا باشا الساعة دي مش بتعدي لقدام، دي بترجعنا عشرين سنة لورا.');
              }}
              className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded text-[10px] text-emerald-300"
            >
              دراما مصري
            </button>
            <button
              type="button"
              onClick={() => {
                setAccent('EGYPTIAN_ARABIC');
                setEmotion('WHISPERED_TENSE');
                setSampleText('(بهمس) إقفل الباب بسرعة، هما عرفوا مكاننا خلاص.');
              }}
              className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded text-[10px] text-amber-300"
            >
              توتر مصري
            </button>
            <button
              type="button"
              onClick={() => {
                setAccent('AMERICAN_NOIR');
                setEmotion('COLD_MENACING');
                setSampleText('YOUSSEF: (coldly) Look closely at what was left behind.');
              }}
              className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded text-[10px] text-cyan-300"
            >
              نوار إنجليزي
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowPromptPreview((v) => !v)}
            className="text-[10px] text-slate-400 hover:text-cyan-300 font-mono"
          >
            {showPromptPreview ? 'Hide Director Prompt' : 'Director Prompt Preview'}
          </button>
        </div>

        <textarea
          rows={2}
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-[11px] text-slate-100"
        />
        {showPromptPreview && (
          <pre className="p-2 bg-slate-900 border border-slate-800 rounded text-[10px] font-mono text-slate-400 whitespace-pre-wrap">
            {`[Voice: ${selectedVoice} | Accent: ${accent} | Emotion: ${emotion} | Pacing: ${pacing}${subtextNote ? ` | Subtext: ${subtextNote}` : ''}] -> "${sampleText}"`}
          </pre>
        )}
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="voice-audition-btn"
          disabled={!editingVoiceId || isAuditioning}
          onClick={() => handleRunAudition(false)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-violet-600/30 hover:bg-violet-600/50 border border-violet-500/40 text-violet-200 rounded-lg text-[11px] font-semibold disabled:opacity-40"
        >
          {isAuditioning ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
          Generate AI Audition (.wav)
        </button>

        <button
          type="button"
          data-testid="lock-master-voice-btn"
          disabled={!editingVoiceId || isAuditioning}
          onClick={() => handleRunAudition(true)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/40 text-emerald-200 rounded-lg text-[11px] font-semibold disabled:opacity-40"
        >
          <Lock className="w-3 h-3" /> Lock Master Voice
        </button>

        <button
          type="button"
          data-testid="sync-character-shots-btn"
          disabled={!editingVoiceId || isSyncingShots}
          onClick={handleSyncShots}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-cyan-600/25 hover:bg-cyan-600/40 border border-cyan-500/40 text-cyan-200 rounded-lg text-[11px] font-semibold disabled:opacity-40"
        >
          {isSyncingShots ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
          Re-Sync Character Shots
        </button>

        {history.length >= 2 && (
          <button
            type="button"
            data-testid="ab-compare-toggle-btn"
            onClick={() => setAbCompareMode((v) => !v)}
            className={`ml-auto px-2 py-1 rounded text-[10px] font-mono border ${
              abCompareMode ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-slate-900 text-slate-400 border-slate-700'
            }`}
          >
            {abCompareMode ? 'Showing Top 2 (A/B)' : 'A/B Compare'}
          </button>
        )}
      </div>

      {/* Persistent Audition Comparison Deck */}
      {displayedHistory.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-slate-800/80" data-testid="audition-comparison-deck">
          {displayedHistory.map((take, idx) => {
            const pct = playProgress[take.id] || 0;
            const isPlaying = playingTakeId === take.id;
            return (
              <div key={take.id} className="p-2 bg-slate-900/90 border border-slate-800 rounded-lg space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => togglePlayTake(take.id)}
                      className="p-1 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 rounded"
                    >
                      {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    </button>
                    <span className="font-bold text-slate-100">
                      {abCompareMode ? (idx === 0 ? 'Take A' : 'Take B') : `#${idx + 1}`} • {take.voiceName}
                    </span>
                    <span className="text-violet-300">{take.accent || 'NOIR'}</span>
                    <span className="text-slate-400">{take.durationSec.toFixed(1)}s • {take.estimatedWpm} WPM</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteTake(take.id)}
                    className="text-slate-500 hover:text-rose-400 p-0.5"
                    title="Delete audition take"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>

                {/* Live Interactive Waveform Scrubber */}
                <div
                  className="h-6 flex items-end gap-0.5 cursor-pointer px-1"
                  onClick={(e) => {
                    const el = audioRefs.current[take.id];
                    if (!el || !el.duration) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    el.currentTime = ratio * el.duration;
                  }}
                >
                  {(take.waveformBars || []).map((bar, bIdx) => {
                    const barPct = ((bIdx + 1) / (take.waveformBars?.length || 28)) * 100;
                    const active = barPct <= pct;
                    return (
                      <div
                        key={bIdx}
                        className={`flex-1 rounded-sm transition-colors ${active ? 'bg-cyan-400' : 'bg-slate-700'}`}
                        style={{ height: `${Math.max(15, bar)}%` }}
                      />
                    );
                  })}
                </div>

                <audio
                  ref={(el) => {
                    audioRefs.current[take.id] = el;
                  }}
                  src={take.audioUrl}
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget;
                    if (el.duration > 0) {
                      setPlayProgress((prev) => ({ ...prev, [take.id]: (el.currentTime / el.duration) * 100 }));
                    }
                  }}
                  onEnded={() => setPlayingTakeId(null)}
                  className="hidden"
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
