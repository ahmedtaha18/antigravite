import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useStudio } from '../../context/StudioContext';
import { Check, Copy, Download, ExternalLink, FolderSync, ShieldCheck, Sparkles, X } from 'lucide-react';

const CLIENT_TRIGGER_EUPHEMISMS: Array<[RegExp, string]> = [
  [/--ar\s+CINEMASCOPE_239\b/gi, '16:9 widescreen anamorphic framing'],
  [/--ar\s+2\.39:1\b/gi, '16:9 widescreen anamorphic framing'],
  [/\bCINEMASCOPE_239(?:\s+format)?\b/gi, '16:9 widescreen anamorphic framing'],
  [/\bsuppressed tactical rifles?\b/gi, 'sleek matte-black investigative field instrument'],
  [/\btactical rifles?\b/gi, 'sleek matte-black investigative field instrument'],
  [/\brifles?\b/gi, 'sleek matte-black investigative field instrument'],
  [/\bpistols?\b/gi, 'compact metallic signaling device'],
  [/\bguns?\b/gi, 'compact metallic signaling device'],
  [/\bweapons?\b/gi, 'specialized metallic prop instrument'],
  [/\bbunkers?\b/gi, 'reinforced subterranean stone chamber'],
  [/\bbloody\b/gi, 'crimson-stained'],
  [/\bblood\b/gi, 'crimson theatrical stain'],
  [/\bexplosions?\b/gi, 'dramatic burst of golden sparks and dust'],
];

function mapExternalAspectRatioDirective(ratio?: string): string | null {
  if (!ratio) return null;
  const upper = ratio.trim().toUpperCase();
  if (upper === 'CINEMASCOPE_239' || upper === '2.39:1') {
    return '16:9 widescreen anamorphic framing';
  }
  if (upper === 'WIDESCREEN_169' || upper === '16:9') {
    return '16:9 widescreen framing';
  }
  if (upper === 'VERTICAL_916' || upper === '9:16') {
    return '9:16 vertical framing';
  }
  if (upper === 'ACADEMY_43' || upper === '4:3') {
    return '4:3 classic academy framing';
  }
  return `${ratio} framing`;
}

function sanitizeVisualPromptClient(raw: string): {
  sanitized: string;
  diffs: Array<{ original: string; replacement: string }>;
} {
  let out = raw;
  const diffs: Array<{ original: string; replacement: string }> = [];
  const seen = new Set<string>();
  for (const [pattern, replacement] of CLIENT_TRIGGER_EUPHEMISMS) {
    if (pattern.test(out)) {
      pattern.lastIndex = 0;
      out = out.replace(pattern, (match) => {
        const key = `${match}=>${replacement}`;
        if (!seen.has(key)) {
          seen.add(key);
          diffs.push({ original: match, replacement });
        }
        return replacement;
      });
    }
  }
  return { sanitized: out, diffs };
}

export type BridgeTargetType =
  | 'CHARACTER_FRONT'
  | 'CHARACTER_SIDE'
  | 'CHARACTER_BACK'
  | 'LOCATION'
  | 'PROP'
  | 'VOICE_PROFILE'
  | 'AUDIO'
  | 'SHOT'
  | 'MEDIA_BIN';

export interface VisualReferenceItem {
  id: string;
  label: string;
  category: string;
  url: string;
}

export interface ExternalStudioBridgeProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  targetType: BridgeTargetType;
  targetId?: string;
  targetLabel: string;
  subject: string;
  roleOrScene?: string;
  visualStyle?: string;
  aspectRatio?: string;
  consistencyTags?: string;
  voiceCategory?: string;
  voiceAgeGroup?: string;
  visualReferences?: VisualReferenceItem[];
}

interface StudioLauncherItem {
  name: string;
  url: string;
  badge: string;
}

function getLaunchersForTarget(targetType: BridgeTargetType): StudioLauncherItem[] {
  if (
    targetType === 'CHARACTER_FRONT' ||
    targetType === 'CHARACTER_SIDE' ||
    targetType === 'CHARACTER_BACK' ||
    targetType === 'LOCATION' ||
    targetType === 'PROP'
  ) {
    return [
      { name: 'Google Flow', url: 'https://labs.google/fx/tools/flow', badge: 'Image / Scene' },
      { name: 'Midjourney', url: 'https://www.midjourney.com', badge: 'Concept / Keyframe' },
      { name: 'Google AI Studio', url: 'https://aistudio.google.com', badge: 'Imagen / Multimodal' },
    ];
  }

  if (targetType === 'SHOT') {
    return [
      { name: 'Google Flow', url: 'https://labs.google/fx/tools/flow', badge: 'Video / Veo' },
      { name: 'Runway', url: 'https://app.runwayml.com', badge: 'Gen-3 / Motion' },
      { name: 'Midjourney', url: 'https://www.midjourney.com', badge: 'Keyframe' },
    ];
  }

  if (targetType === 'VOICE_PROFILE' || targetType === 'AUDIO') {
    return [
      { name: 'Google AI Studio', url: 'https://aistudio.google.com', badge: 'Gemini Speech / TTS' },
      { name: 'ElevenLabs', url: 'https://elevenlabs.io', badge: 'Voice Acting / Cloning' },
      { name: 'Suno', url: 'https://suno.com', badge: 'Score / Vocal / SFX' },
    ];
  }

  return [
    { name: 'Google Flow', url: 'https://labs.google/fx/tools/flow', badge: 'Video / Scene' },
    { name: 'Runway', url: 'https://app.runwayml.com', badge: 'Gen-3 / Motion' },
    { name: 'Midjourney', url: 'https://www.midjourney.com', badge: 'Concept / Keyframe' },
    { name: 'ElevenLabs', url: 'https://elevenlabs.io', badge: 'Voice Acting / Cloning' },
    { name: 'Suno', url: 'https://suno.com', badge: 'Score / Vocal / SFX' },
    { name: 'Google AI Studio', url: 'https://aistudio.google.com', badge: 'Gemini Speech / Imagen' },
  ];
}

const CHARACTER_ANGLE_OPTIONS: Array<{
  targetType: 'CHARACTER_FRONT' | 'CHARACTER_SIDE' | 'CHARACTER_BACK';
  label: string;
  directive: string;
}> = [
  {
    targetType: 'CHARACTER_FRONT',
    label: 'Front View',
    directive: 'Front-facing portrait view, looking directly toward camera, symmetrical turnaround sheet framing',
  },
  {
    targetType: 'CHARACTER_SIDE',
    label: 'Profile 90° (Side)',
    directive: 'Strict 90-degree side profile view, facing right, consistent outfit, face structure, and accessories, turnaround sheet framing',
  },
  {
    targetType: 'CHARACTER_BACK',
    label: 'Back View',
    directive: 'Full back view from behind, showing rear silhouette, jacket/clothing details, and hair/headgear from behind, consistent turnaround sheet framing',
  },
];

export const ExternalStudioBridgeModal: React.FC<ExternalStudioBridgeProps> = ({
  isOpen,
  onClose,
  projectId,
  targetType,
  targetId,
  targetLabel,
  subject,
  roleOrScene,
  visualStyle,
  aspectRatio,
  consistencyTags,
  voiceCategory,
  voiceAgeGroup,
  visualReferences,
}) => {
  const { addToast } = useStudio();
  const [selectedTargetType, setSelectedTargetType] = useState<BridgeTargetType>(targetType);
  const [copied, setCopied] = useState(false);
  const [copiedRefId, setCopiedRefId] = useState<string | null>(null);
  const [arming, setArming] = useState(false);
  const [safeAnchorMode, setSafeAnchorMode] = useState(true);
  const [showSanitizationDiff, setShowSanitizationDiff] = useState(false);
  const [customStudioUrl, setCustomStudioUrl] = useState(() => {
    return localStorage.getItem('cinecraft_custom_studio_url') || '';
  });

  useEffect(() => {
    if (isOpen) {
      setSelectedTargetType(targetType);
    }
  }, [isOpen, targetType]);

  const isCharacterTarget =
    selectedTargetType === 'CHARACTER_FRONT' ||
    selectedTargetType === 'CHARACTER_SIDE' ||
    selectedTargetType === 'CHARACTER_BACK';

  const isVoiceTarget = selectedTargetType === 'VOICE_PROFILE' || selectedTargetType === 'AUDIO';

  const activeAngleOption = isCharacterTarget
    ? CHARACTER_ANGLE_OPTIONS.find((opt) => opt.targetType === selectedTargetType) || CHARACTER_ANGLE_OPTIONS[0]
    : null;

  const filteredLaunchers = useMemo(() => getLaunchersForTarget(selectedTargetType), [selectedTargetType]);
  const validReferences = useMemo(
    () => (visualReferences || []).filter((ref) => typeof ref.url === 'string' && ref.url.trim().length > 0),
    [visualReferences],
  );
  const displayedReferences = useMemo(() => {
    if (!safeAnchorMode) return validReferences;
    const nonChar = validReferences.filter((r) => r.category !== 'CHARACTER');
    return nonChar.length > 0 ? nonChar : validReferences;
  }, [validReferences, safeAnchorMode]);

  const promptPack = useMemo(() => {
    if (isVoiceTarget) {
      const lines = [
        `[CineCraft Voice Acting Prompt Pack — ${targetLabel}]`,
        `Voice Character Name: ${subject || targetLabel}`,
        `Category: ${voiceCategory || 'HUMAN'}`,
        `Age Group: ${voiceAgeGroup || 'YOUNG_ADULT'}`,
        `Vocal Traits & Delivery: ${consistencyTags || roleOrScene || 'Naturalistic realism, clear diction'}`,
        '',
        `Sample Audition Script Line:`,
        `"Look closely at what was left behind. Every shadow in this city remembers a name."`,
        '',
        `Technical Direction:`,
        `Clean studio vocal sample, zero background music, consistent pacing and emotional tone.`,
      ];
      return lines.join('\n');
    }

    const angleDirective = activeAngleOption?.directive;
    const externalArDirective = mapExternalAspectRatioDirective(aspectRatio);
    const lines = [
      `[CineCraft Prompt Pack — ${targetLabel}]`,
      `Subject: ${subject || targetLabel}`,
      roleOrScene ? `Dramatic Role / Scene: ${roleOrScene}` : null,
      visualStyle ? `Visual Style: ${visualStyle}` : null,
      externalArDirective ? `Aspect Ratio: ${externalArDirective}` : null,
      consistencyTags ? `Consistency Tags: ${consistencyTags}` : null,
      activeAngleOption ? `Turnaround Angle (${activeAngleOption.label}): ${activeAngleOption.directive}` : null,
      '',
      `Master Prompt:`,
      [
        subject,
        roleOrScene,
        consistencyTags,
        angleDirective,
        visualStyle ? `${visualStyle} aesthetic` : null,
        externalArDirective,
      ]
        .filter(Boolean)
        .join(', '),
    ].filter((l) => l !== null);
    return lines.join('\n');
  }, [
    isVoiceTarget,
    targetLabel,
    subject,
    voiceCategory,
    voiceAgeGroup,
    roleOrScene,
    visualStyle,
    aspectRatio,
    consistencyTags,
    activeAngleOption,
  ]);

  if (!isOpen) return null;

  const armWatchTarget = async (sourceTool: string): Promise<boolean> => {
    if (/^https?:\/\//i.test((targetLabel || '').trim())) {
      addToast('Please enter a descriptive name, not a URL.', 'error');
      return false;
    }
    setArming(true);
    try {
      const apiTargetType = selectedTargetType === 'AUDIO' ? 'MEDIA_BIN' : selectedTargetType;
      await api.updateWatchIngestConfig({
        enabled: true,
        activeTarget: {
          projectId,
          targetType: apiTargetType,
          targetId,
          targetLabel,
          sourceTool,
        },
      });
      window.dispatchEvent(new CustomEvent('cinecraft:watch-ingest-updated'));
      return true;
    } catch (err: any) {
      addToast(`Could not arm watch-folder: ${err?.message || err}`, 'error');
      return false;
    } finally {
      setArming(false);
    }
  };

  const handleCopyPromptPack = async () => {
    if (/^https?:\/\//i.test((targetLabel || '').trim())) {
      addToast('Please enter a descriptive name, not a URL.', 'error');
      return;
    }
    const safeText = sanitizeVisualPromptClient(promptPack).sanitized;
    await navigator.clipboard.writeText(safeText);
    const armed = await armWatchTarget('External Studio');
    if (!armed) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    addToast(`Policy-safe Prompt Pack copied & Watch-Folder armed for ${targetLabel} (${selectedTargetType}).`, 'success');
  };

  const handleLaunchStudio = async (name: string, url: string) => {
    if (!url.trim()) return;
    if (/^https?:\/\//i.test((targetLabel || '').trim())) {
      addToast('Please enter a descriptive name, not a URL.', 'error');
      return;
    }
    if (name === 'Custom Studio') {
      localStorage.setItem('cinecraft_custom_studio_url', url.trim());
    }
    const safeText = sanitizeVisualPromptClient(promptPack).sanitized;
    await navigator.clipboard.writeText(safeText).catch(() => {});
    const armed = await armWatchTarget(name);
    if (!armed) return;
    window.open(url.trim(), '_blank', 'noopener,noreferrer');
    addToast(`Copied Prompt Pack, armed Watch-Folder (${name} → ${selectedTargetType}), and launched studio.`, 'success');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-slate-900 border border-slate-700 rounded-2xl p-6 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-slate-100">Universal External Studio Bridge</h3>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Target: <span className="text-cyan-300 font-semibold">{targetLabel}</span> ({selectedTargetType}) — Launching or copying arms the local Watch-Folder for auto-ingest to MinIO S3.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isCharacterTarget && (
          <div className="space-y-1.5" data-testid="character-angle-selector">
            <span className="text-[11px] font-semibold text-slate-300 block">
              Character Turnaround Angle
            </span>
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-950 border border-slate-800 rounded-xl">
              {CHARACTER_ANGLE_OPTIONS.map((opt) => {
                const active = selectedTargetType === opt.targetType;
                return (
                  <button
                    key={opt.targetType}
                    type="button"
                    data-testid={`angle-option-${opt.targetType}`}
                    onClick={() => setSelectedTargetType(opt.targetType)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-cyan-500 text-slate-950 shadow-sm'
                        : 'text-slate-300 hover:bg-slate-900 hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-300">Compiled Prompt Pack</span>
              <span
                data-testid="filter-safe-badge"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-[10px] font-semibold"
              >
                <ShieldCheck className="w-3 h-3" /> Filter-Safe Visual Prompt Active
              </span>
              <button
                type="button"
                data-testid="sanitization-diff-toggle"
                onClick={() => setShowSanitizationDiff((v) => !v)}
                className="text-[10px] text-cyan-400 hover:underline font-mono"
              >
                {showSanitizationDiff ? 'Hide Sanitization Diff' : 'View Sanitization Diff'}
              </button>
            </div>
            <button
              type="button"
              data-testid="copy-prompt-pack-btn"
              onClick={handleCopyPromptPack}
              disabled={arming}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded-lg text-xs font-bold transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied & Armed' : '1-Click Copy Prompt Pack'}
            </button>
          </div>
          {(() => {
            const { sanitized, diffs } = sanitizeVisualPromptClient(promptPack);
            return (
              <>
                <pre className="p-3 bg-slate-950 border border-slate-800 rounded-xl text-[11px] text-slate-200 font-mono whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                  {sanitized}
                </pre>
                {showSanitizationDiff && (
                  <div
                    data-testid="sanitization-diff-panel"
                    className="p-2.5 bg-slate-950 border border-emerald-500/30 rounded-xl text-[11px] font-mono space-y-1"
                  >
                    {diffs.length === 0 ? (
                      <span className="text-slate-400">No client-side trigger terms needed replacement (server sanitizer already active).</span>
                    ) : (
                      diffs.map((d, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <span className="text-rose-400 line-through">{d.original}</span>
                          <span className="text-slate-500">→</span>
                          <span className="text-emerald-300">{d.replacement}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </>
            );
          })()}
        </div>

        {validReferences.length > 0 && (
          <div className="space-y-2" data-testid="bound-visual-reference-pack">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-semibold text-slate-300 block">
                Bound Visual Reference Pack (Start Frames / Ingredients)
              </span>
              <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[10px]">
                <button
                  type="button"
                  data-testid="safe-anchor-mode-toggle"
                  onClick={() => setSafeAnchorMode(true)}
                  className={`px-2 py-1 rounded font-semibold transition-colors ${safeAnchorMode ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  Safe Anchor Mode (Location & Props)
                </button>
                <button
                  type="button"
                  onClick={() => setSafeAnchorMode(false)}
                  className={`px-2 py-1 rounded font-semibold transition-colors ${!safeAnchorMode ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  Full Ref Pack (Include Turnarounds)
                </button>
              </div>
            </div>
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {displayedReferences.map((ref) => (
                <div
                  key={ref.id}
                  className="w-36 shrink-0 bg-slate-950 border border-slate-800 rounded-xl p-2 space-y-1.5"
                >
                  <div className="aspect-square rounded-lg overflow-hidden bg-slate-900 border border-slate-800">
                    <img src={ref.url} alt={ref.label} className="w-full h-full object-cover" />
                  </div>
                  <div className="text-[10px] font-semibold text-slate-200 truncate" title={ref.label}>
                    {ref.label}
                  </div>
                  <div className="text-[9px] font-mono text-cyan-400 uppercase truncate">{ref.category}</div>
                  <div className="flex items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(ref.url).catch(() => {});
                        setCopiedRefId(ref.id);
                        setTimeout(() => setCopiedRefId(null), 1500);
                        addToast(`Copied reference URL for ${ref.label}`, 'info');
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-1.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded text-[9px] text-slate-200"
                    >
                      {copiedRefId === ref.id ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Copy className="w-2.5 h-2.5" />}
                      Copy URL
                    </button>
                    <a
                      href={ref.url}
                      download
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center p-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded text-cyan-300"
                      title="Download Ref"
                    >
                      <Download className="w-2.5 h-2.5" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <span className="text-xs font-semibold text-slate-300 block">
            Launch External Web Studio (Copies Prompt + Arms Watch-Folder)
          </span>
          <div className="grid grid-cols-2 gap-2" data-testid="bridge-launchers-grid">
            {filteredLaunchers.map((studio) => (
              <button
                key={studio.name}
                type="button"
                onClick={() => handleLaunchStudio(studio.name, studio.url)}
                className="flex items-center justify-between px-3 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-700 rounded-xl text-xs text-slate-200 transition-colors"
              >
                <div className="text-left">
                  <div className="font-semibold text-slate-100">{studio.name}</div>
                  <div className="text-[10px] text-slate-400">{studio.badge}</div>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="url"
              value={customStudioUrl}
              onChange={(e) => setCustomStudioUrl(e.target.value)}
              placeholder="Custom studio URL (e.g. https://klingai.com or https://leonardo.ai)"
              className="flex-1 px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 font-mono"
            />
            <button
              type="button"
              disabled={!customStudioUrl.trim()}
              onClick={() => handleLaunchStudio('Custom Studio', customStudioUrl)}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-violet-600/30 hover:bg-violet-600/50 border border-violet-500/40 text-violet-200 rounded-xl text-xs font-semibold disabled:opacity-40"
            >
              <FolderSync className="w-3.5 h-3.5" />
              Launch & Arm
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
