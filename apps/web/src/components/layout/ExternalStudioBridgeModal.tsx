import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useStudio } from '../../context/StudioContext';
import { Check, Copy, Download, ExternalLink, FolderSync, Sparkles, X } from 'lucide-react';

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
    const lines = [
      `[CineCraft Prompt Pack — ${targetLabel}]`,
      `Subject: ${subject || targetLabel}`,
      roleOrScene ? `Dramatic Role / Scene: ${roleOrScene}` : null,
      visualStyle ? `Visual Style: ${visualStyle}` : null,
      aspectRatio ? `Aspect Ratio: ${aspectRatio}` : null,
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
        aspectRatio ? `--ar ${aspectRatio}` : null,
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

  const armWatchTarget = async (sourceTool: string) => {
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
    } catch (err: any) {
      addToast(`Could not arm watch-folder: ${err?.message || err}`, 'error');
    } finally {
      setArming(false);
    }
  };

  const handleCopyPromptPack = async () => {
    await navigator.clipboard.writeText(promptPack);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    await armWatchTarget('External Studio');
    addToast(`Prompt Pack copied & Watch-Folder armed for ${targetLabel} (${selectedTargetType}).`, 'success');
  };

  const handleLaunchStudio = async (name: string, url: string) => {
    if (!url.trim()) return;
    if (name === 'Custom Studio') {
      localStorage.setItem('cinecraft_custom_studio_url', url.trim());
    }
    await navigator.clipboard.writeText(promptPack).catch(() => {});
    await armWatchTarget(name);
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
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300">Compiled Prompt Pack</span>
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
          <pre className="p-3 bg-slate-950 border border-slate-800 rounded-xl text-[11px] text-slate-200 font-mono whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
            {promptPack}
          </pre>
        </div>

        {validReferences.length > 0 && (
          <div className="space-y-2" data-testid="bound-visual-reference-pack">
            <span className="text-xs font-semibold text-slate-300 block">
              Bound Visual Reference Pack (Start Frames / Ingredients)
            </span>
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {validReferences.map((ref) => (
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
