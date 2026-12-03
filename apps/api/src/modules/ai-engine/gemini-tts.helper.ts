export type GeminiVoiceArchetype =
  | 'DEEP_MALE'
  | 'AGILE_MALE'
  | 'DRAMATIC_FEMALE'
  | 'CREATURE_NARRATOR';

export interface GeminiVoiceCatalogEntry {
  id: string;
  name: string;
  archetype: GeminiVoiceArchetype;
  gender: 'Male' | 'Female' | 'Neutral';
  pitchRegister: string;
  timbreTags: string[];
  bestFor: string;
}

export const GEMINI_VOICE_CATALOG: GeminiVoiceCatalogEntry[] = [
  // Deep / Authoritative / Noir Male (10)
  { id: 'Charon', name: 'Charon', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Bass-Baritone', timbreTags: ['Gravelly', 'Measured', 'Weathered'], bestFor: 'Noir detectives, elder archivists, gravitas' },
  { id: 'Fenrir', name: 'Fenrir', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Low Baritone', timbreTags: ['Fierce', 'Raspy', 'Intense'], bestFor: 'Antagonists, shadowy pursuers, tension' },
  { id: 'Orus', name: 'Orus', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Baritone', timbreTags: ['Firm', 'Commanding', 'Crisp'], bestFor: 'Commanders, investigators, authority' },
  { id: 'Algenib', name: 'Algenib', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Deep Baritone', timbreTags: ['Resonant', 'Stoic', 'Grounded'], bestFor: 'Mentors, patriarchs, documentary' },
  { id: 'Enceladus', name: 'Enceladus', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Mid-Low Baritone', timbreTags: ['Breathy', 'Intimate', 'Cool'], bestFor: 'Secretive allies, late-night monologues' },
  { id: 'Schedar', name: 'Schedar', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Warm Baritone', timbreTags: ['Steady', 'Even', 'Sincere'], bestFor: 'Narrators, seasoned leads' },
  { id: 'Iapetus', name: 'Iapetus', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Low-Mid', timbreTags: ['Clear', 'Direct', 'Dry'], bestFor: 'Tactical briefings, interrogation scenes' },
  { id: 'Sadachbia', name: 'Sadachbia', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Baritone', timbreTags: ['Lively', 'Sharp', 'Persuasive'], bestFor: 'Fixers, fast-talking negotiators' },
  { id: 'Sadaltager', name: 'Sadaltager', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Rich Baritone', timbreTags: ['Knowledgeable', 'Calm', 'Poised'], bestFor: 'Scholars, historians, strategists' },
  { id: 'Algieba', name: 'Algieba', archetype: 'DEEP_MALE', gender: 'Male', pitchRegister: 'Smooth Baritone', timbreTags: ['Velvety', 'Controlled', 'Suave'], bestFor: 'Diplomatic villains, cultured leads' },

  // Agile / Youthful / Character Male (5)
  { id: 'Puck', name: 'Puck', archetype: 'AGILE_MALE', gender: 'Male', pitchRegister: 'Tenor', timbreTags: ['Upbeat', 'Energetic', 'Nimble'], bestFor: 'Youthful leads, street informants, comic relief' },
  { id: 'Achird', name: 'Achird', archetype: 'AGILE_MALE', gender: 'Male', pitchRegister: 'Light Tenor', timbreTags: ['Friendly', 'Open', 'Warm'], bestFor: 'Sincere companions, earnest protagonists' },
  { id: 'Zubenelgenubi', name: 'Zubenelgenubi', archetype: 'AGILE_MALE', gender: 'Male', pitchRegister: 'Mid Tenor', timbreTags: ['Casual', 'Conversational', 'Natural'], bestFor: 'Everyday dialogue, naturalistic realism' },
  { id: 'Alnilam', name: 'Alnilam', archetype: 'AGILE_MALE', gender: 'Male', pitchRegister: 'High-Mid', timbreTags: ['Firm', 'Alert', 'Focused'], bestFor: 'Field agents, urgent radio comms' },
  { id: 'Erinome', name: 'Erinome', archetype: 'AGILE_MALE', gender: 'Male', pitchRegister: 'Mid', timbreTags: ['Clear', 'Articulate', 'Precise'], bestFor: 'Tech specialists, analysts' },

  // Dramatic / Warm / Refined Female (12)
  { id: 'Kore', name: 'Kore', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Mezzo-Soprano', timbreTags: ['Firm', 'Decisive', 'Focused'], bestFor: 'Lead investigators, strong dramatic leads' },
  { id: 'Aoede', name: 'Aoede', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Alto-Mezzo', timbreTags: ['Breezy', 'Warm', 'Lyrical'], bestFor: 'Storytellers, emotive leads' },
  { id: 'Leda', name: 'Leda', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Soprano', timbreTags: ['Youthful', 'Bright', 'Expressive'], bestFor: 'Younger protagonists, vulnerable moments' },
  { id: 'Zephyr', name: 'Zephyr', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Bright Mezzo', timbreTags: ['Crisp', 'Energetic', 'Modern'], bestFor: 'Fast-paced thrillers, journalists' },
  { id: 'Autonoe', name: 'Autonoe', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Warm Alto', timbreTags: ['Bright', 'Assured', 'Poised'], bestFor: 'Confident strategists, leaders' },
  { id: 'Despina', name: 'Despina', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Alto', timbreTags: ['Smooth', 'Silky', 'Composed'], bestFor: 'Femme fatale, high-stakes tension' },
  { id: 'Callirrhoe', name: 'Callirrhoe', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Mezzo', timbreTags: ['Easy-going', 'Natural', 'Fluid'], bestFor: 'Grounded realistic dialogue' },
  { id: 'Laomedeia', name: 'Laomedeia', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Soprano-Mezzo', timbreTags: ['Upbeat', 'Curious', 'Vibrant'], bestFor: 'Explorers, lively dialogue' },
  { id: 'Pulcherrima', name: 'Pulcherrima', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Mezzo', timbreTags: ['Forward', 'Bold', 'Clear'], bestFor: 'Confrontational scenes, proclamations' },
  { id: 'Vindemiatrix', name: 'Vindemiatrix', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Soft Alto', timbreTags: ['Gentle', 'Reflective', 'Tender'], bestFor: 'Intimate confessionals, memory scenes' },
  { id: 'Sulafat', name: 'Sulafat', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Warm Mezzo', timbreTags: ['Warm', 'Empathetic', 'Rich'], bestFor: 'Maternal figures, emotional anchors' },
  { id: 'Achernar', name: 'Achernar', archetype: 'DRAMATIC_FEMALE', gender: 'Female', pitchRegister: 'Light Mezzo', timbreTags: ['Soft', 'Delicate', 'Airy'], bestFor: 'Whispered inner monologue, ghostly presence' },

  // Creature / Ancient / Synthetic / Narrator (3)
  { id: 'Gacrux', name: 'Gacrux', archetype: 'CREATURE_NARRATOR', gender: 'Neutral', pitchRegister: 'Deep Mature', timbreTags: ['Ancient', 'Weathered', 'Mythic'], bestFor: 'Ancient entities, ominous narration' },
  { id: 'Rasalgethi', name: 'Rasalgethi', archetype: 'CREATURE_NARRATOR', gender: 'Neutral', pitchRegister: 'Mid-Low', timbreTags: ['Informative', 'Detached', 'Measured'], bestFor: 'AI systems, omniscient documentary voice' },
  { id: 'Umbriel', name: 'Umbriel', archetype: 'CREATURE_NARRATOR', gender: 'Neutral', pitchRegister: 'Low-Mid', timbreTags: ['Shadowy', 'Calm', 'Enigmatic'], bestFor: 'Mysterious strangers, sci-fi constructs' },
];

export const TTS_ACCENT_PRESETS = [
  { id: 'EGYPTIAN_ARABIC', label: 'العامية المصرية (Egyptian Arabic)', direction: 'Speak in authentic everyday Cairene Egyptian Arabic (عامية مصرية قاهرية طبيعية), natural Cairo street cadence and warm colloquial pronunciation, NOT stiff Classical MSA.' },
  { id: 'EGYPTIAN_ACCENTED_ENGLISH', label: 'إنجليزي بلكنة مصرية (Cairo-Accented English)', direction: 'Speak natural English with an authentic warm Egyptian/Cairo accent, subtle Middle Eastern consonant cadence, grounded and cinematic.' },
  { id: 'MODERN_STANDARD_ARABIC', label: 'العربية الفصحى (Modern Standard Arabic)', direction: 'Speak in crisp cinematic Modern Standard Arabic (فصحى سينمائية), clear articulation and dramatic gravity.' },
  { id: 'LEVANTINE_ARABIC', label: 'شامي (Levantine Arabic)', direction: 'Speak in natural Levantine Arabic (لهجة شامية طبيعية), warm conversational flow.' },
  { id: 'GULF_ARABIC', label: 'خليجي (Gulf Arabic)', direction: 'Speak in authentic Gulf Arabic (لهجة خليجية طبيعية), measured dignified cadence.' },
  { id: 'BRITISH_RP', label: 'British RP', direction: 'Speak in refined British Received Pronunciation, crisp consonants and poised theatrical restraint.' },
  { id: 'AMERICAN_NOIR', label: 'American Noir', direction: 'Speak in classic American film-noir cadence, low-key gritty realism and unhurried weight.' },
  { id: 'CUSTOM', label: 'Custom Dialect / Accent', direction: '' },
] as const;

export const TTS_EMOTION_PRESETS = [
  { id: 'CALM_CONTROLLED', label: 'Calm & Controlled', direction: 'calm, poised, emotionally controlled' },
  { id: 'WHISPERED_TENSE', label: 'Whispered Tense', direction: 'hushed urgent whisper, close-mic tension, restrained breath' },
  { id: 'URGENT_INTENSE', label: 'Urgent & Intense', direction: 'urgent, high-stakes intensity, sharp focus' },
  { id: 'COLD_MENACING', label: 'Cold & Menacing', direction: 'cold, quiet menace, icy deliberate restraint' },
  { id: 'EMOTIONAL_VULNERABLE', label: 'Emotional / Vulnerable', direction: 'raw vulnerability, subtle tremor, heartfelt ache' },
  { id: 'AUTHORITATIVE', label: 'Authoritative', direction: 'commanding authority, resolute conviction' },
] as const;

export const TTS_PACING_PRESETS = [
  { id: 'SLOW_DELIBERATE', label: 'Slow & Deliberate', direction: 'slow deliberate pacing with weighty dramatic pauses' },
  { id: 'NATURAL_CINEMA', label: 'Natural Cinema', direction: 'naturalistic cinematic conversational pacing' },
  { id: 'FAST_URGENT', label: 'Fast & Urgent', direction: 'brisk urgent pacing with tight momentum' },
] as const;

export interface AuditionTakeMetadata {
  id: string;
  s3Key: string;
  audioUrl: string;
  voiceName: string;
  accent?: string;
  emotion?: string;
  pacing?: string;
  durationSec: number;
  waveformBars: number[];
  estimatedWpm: number;
  createdAt?: string;
}

export interface VoxCastingMetadata {
  preferredVoiceName?: string;
  accent?: string;
  customAccent?: string;
  emotion?: string;
  pacing?: string;
  subtextNote?: string;
  auditionHistory?: AuditionTakeMetadata[];
}

export interface PreparedTtsDialogue {
  cleanSpokenText: string;
  actingDirection: string;
}

export interface GeminiTtsVoiceProfileInput {
  id?: string;
  ageGroup?: string | null;
  category?: string | null;
  vocalTraits?: string | null;
  name?: string | null;
  gender?: string | null;
  providerVoiceMappings?: any;
}

export interface GeminiTtsOptions {
  voiceName?: string;
  accent?: string;
  customAccent?: string;
  emotion?: string;
  pacing?: string;
  subtextNote?: string;
}

export interface GeminiTtsSynthesisResult {
  audioBuffer: Buffer;
  mimeType: 'audio/wav';
  voiceName: string;
  durationSec: number;
  modelUsed: string;
  waveformBars: number[];
  estimatedWpm: number;
  accent: string;
  emotion: string;
  pacing: string;
}

const GEMINI_TTS_MODELS = [
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
  'gemini-2.5-flash',
];

const VOX_META_REGEX = /\n?<!--VOX_META:([A-Za-z0-9_-]+)-->\s*$/;

export function parseSampleRateFromMimeType(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  if (!match) return 24000;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed >= 8000 && parsed <= 192000 ? parsed : 24000;
}

/**
 * Normalizes 16-bit signed PCM samples safely to 88% full-scale headroom
 * with soft clamping [-32768, 32767] before WAV encoding and waveform analysis.
 */
export function normalizePcm16StudioLevel(pcmBuffer: Buffer, targetPeak = 0.88): Buffer {
  const alignedLen = pcmBuffer.length - (pcmBuffer.length % 2);
  if (alignedLen < 2) return pcmBuffer.subarray(0, alignedLen);

  let maxAbs = 0;
  for (let i = 0; i < alignedLen; i += 2) {
    const sample = Math.abs(pcmBuffer.readInt16LE(i));
    if (sample > maxAbs) maxAbs = sample;
  }

  if (maxAbs === 0) {
    return Buffer.from(pcmBuffer.subarray(0, alignedLen));
  }

  const targetAmplitude = Math.round(32767 * Math.min(0.98, Math.max(0.1, targetPeak)));
  const gain = targetAmplitude / maxAbs;
  const out = Buffer.allocUnsafe(alignedLen);

  for (let i = 0; i < alignedLen; i += 2) {
    const scaled = Math.round(pcmBuffer.readInt16LE(i) * gain);
    const clamped = Math.max(-32768, Math.min(32767, scaled));
    out.writeInt16LE(clamped, i);
  }
  return out;
}

export function wrapPcm16ToWav(
  pcmBuffer: Buffer,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16,
): Buffer {
  if (pcmBuffer.length >= 4 && pcmBuffer.subarray(0, 4).toString('ascii') === 'RIFF') {
    return pcmBuffer;
  }

  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const blockAlign = numChannels * bytesPerSample;
  const alignedLen = pcmBuffer.length - (pcmBuffer.length % blockAlign);
  const alignedPcm = alignedLen === pcmBuffer.length ? pcmBuffer : pcmBuffer.subarray(0, alignedLen);

  const header = Buffer.alloc(44);
  const byteRate = sampleRate * blockAlign;

  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + alignedPcm.length, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(alignedPcm.length, 40);

  return Buffer.concat([header, alignedPcm]);
}

export function analyzePcmWaveform(
  pcmBuffer: Buffer,
  sampleRate = 24000,
  spokenText = '',
  barCount = 28,
): { waveformBars: number[]; durationSec: number; estimatedWpm: number } {
  const alignedLen = pcmBuffer.length - (pcmBuffer.length % 2);
  const totalSamples = Math.floor(alignedLen / 2);
  const durationSec = Number(Math.max(0.5, totalSamples / Math.max(8000, sampleRate)).toFixed(3));
  const wordCount = (spokenText || '').trim().split(/\s+/).filter(Boolean).length;
  const estimatedWpm = durationSec > 0 ? Math.round((wordCount / durationSec) * 60) : 0;

  if (totalSamples === 0) {
    return { waveformBars: Array.from({ length: barCount }, () => 10), durationSec, estimatedWpm };
  }

  const samplesPerBar = Math.max(1, Math.floor(totalSamples / barCount));
  const rawRms: number[] = [];

  for (let b = 0; b < barCount; b++) {
    const startSample = b * samplesPerBar;
    const endSample = b === barCount - 1 ? totalSamples : Math.min(totalSamples, startSample + samplesPerBar);
    let sumSq = 0;
    let count = 0;
    for (let s = startSample; s < endSample; s++) {
      const val = pcmBuffer.readInt16LE(s * 2) / 32768;
      sumSq += val * val;
      count++;
    }
    rawRms.push(count > 0 ? Math.sqrt(sumSq / count) : 0);
  }

  const peakRms = Math.max(...rawRms, 0.001);
  const waveformBars = rawRms.map((r) => Math.max(8, Math.min(100, Math.round((r / peakRms) * 100))));

  return { waveformBars, durationSec, estimatedWpm };
}

/**
 * Strips leading speaker prefixes (English or Arabic) and extracts parenthetical/bracketed
 * stage directions (e.g. (whispering), (بهمس), [coldly], [بغضب]) into actingDirection.
 */
export function prepareDialogueForTts(
  rawDialogue: string,
  vocalTraits?: string,
): PreparedTtsDialogue {
  let text = (rawDialogue || '').trim();
  const extractedCues: string[] = [];

  // Strip leading speaker prefix e.g. "YOUSSEF:" or "يوسف:" or "SHADOWY PURSUER:"
  text = text.replace(/^(?:[A-Z0-9][A-Z0-9\s"'.-]{0,36}|[\u0600-\u06FF][\u0600-\u06FF\s"'.-]{0,36}):\s*/u, '');

  // Extract parenthetical (...) and bracketed [...] stage directions
  text = text.replace(/\(([^)]+)\)|\[([^\]]+)\]/g, (_, p1, p2) => {
    const cue = (p1 || p2 || '').trim();
    if (cue) extractedCues.push(cue);
    return ' ';
  });

  const cleanSpokenText = text.replace(/\s{2,}/g, ' ').trim();
  const cleanTraits = decodeCastingMetadata(vocalTraits).cleanVocalTraits;
  const directionParts = [
    ...(cleanTraits ? [cleanTraits] : []),
    ...extractedCues,
  ];
  const actingDirection = directionParts.join(', ');

  return { cleanSpokenText, actingDirection };
}

const ARABIC_UNITS = ['صفر', 'واحد', 'اتنين', 'تلاتة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'تمانية', 'تسعة'];
const ARABIC_TEENS = ['عشرة', 'حداشر', 'اتناشر', 'تلتاشر', 'أربعتاشر', 'خمستاشر', 'ستاشر', 'سبعتاشر', 'تمنتاشر', 'تسعتاشر'];
const ARABIC_TENS = ['', '', 'عشرين', 'تلاتين', 'أربعين', 'خمسين', 'ستين', 'سبعين', 'تمانين', 'تسعين'];

const ENGLISH_UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const ENGLISH_TEENS = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const ENGLISH_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function numberToArabicWords(n: number): string {
  if (n < 0 || n > 999) return String(n);
  if (n < 10) return ARABIC_UNITS[n];
  if (n < 20) return ARABIC_TEENS[n - 10];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    return u === 0 ? ARABIC_TENS[t] : `${ARABIC_UNITS[u]} و${ARABIC_TENS[t]}`;
  }
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const hWord = h === 1 ? 'مية' : h === 2 ? 'ميتين' : `${ARABIC_UNITS[h]}مية`;
  return rem === 0 ? hWord : `${hWord} و${numberToArabicWords(rem)}`;
}

function numberToEnglishWords(n: number): string {
  if (n < 0 || n > 999) return String(n);
  if (n < 10) return ENGLISH_UNITS[n];
  if (n < 20) return ENGLISH_TEENS[n - 10];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    return u === 0 ? ENGLISH_TENS[t] : `${ENGLISH_TENS[t]}-${ENGLISH_UNITS[u]}`;
  }
  const h = Math.floor(n / 100);
  const rem = n % 100;
  return rem === 0 ? `${ENGLISH_UNITS[h]} hundred` : `${ENGLISH_UNITS[h]} hundred ${numberToEnglishWords(rem)}`;
}

const ARABIC_DIALECTS = new Set([
  'EGYPTIAN_ARABIC',
  'MODERN_STANDARD_ARABIC',
  'LEVANTINE_ARABIC',
  'GULF_ARABIC',
]);

export function normalizeSpokenTextForDialect(text: string, accent?: string): string {
  if (!text) return '';
  // Normalize Eastern Arabic numerals ٠-٩ to Western 0-9 first
  const westernized = text.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  const useArabic = accent ? ARABIC_DIALECTS.has(accent) : /[\u0600-\u06FF]/.test(westernized);

  // Convert percentages like 50% or 50٪
  let out = westernized.replace(/\b(\d{1,3})\s*[%٪]/g, (_, numStr) => {
    const num = Number.parseInt(numStr, 10);
    return useArabic ? `${numberToArabicWords(num)} في المية` : `${numberToEnglishWords(num)} percent`;
  });

  // Convert standalone 1-3 digit numbers
  out = out.replace(/\b(\d{1,3})\b/g, (_, numStr) => {
    const num = Number.parseInt(numStr, 10);
    return useArabic ? numberToArabicWords(num) : numberToEnglishWords(num);
  });

  return out;
}

export function injectProsodyPauses(text: string, pacing?: string, emotion?: string): string {
  if (!text) return '';
  if (pacing !== 'SLOW_DELIBERATE' && emotion !== 'WHISPERED_TENSE') {
    return text;
  }
  return text
    .replace(/([،,;:])\s+/g, '$1 ... ')
    .replace(/([.!?؟])\s+/g, '$1 ... ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function buildDirectorTtsPrompt(
  rawDialogue: string,
  options: GeminiTtsOptions & { vocalTraits?: string | null } = {},
): { prompt: string; cleanSpokenText: string; actingDirection: string } {
  const { cleanSpokenText, actingDirection } = prepareDialogueForTts(
    rawDialogue,
    options.vocalTraits || undefined,
  );
  const dialectNormalized = normalizeSpokenTextForDialect(cleanSpokenText || rawDialogue.trim(), options.accent);
  const prosodyText = injectProsodyPauses(dialectNormalized, options.pacing, options.emotion);

  const accentPreset = TTS_ACCENT_PRESETS.find((a) => a.id === options.accent);
  const accentDir =
    options.accent === 'CUSTOM'
      ? options.customAccent?.trim()
      : accentPreset?.direction;
  const emotionDir = TTS_EMOTION_PRESETS.find((e) => e.id === options.emotion)?.direction;
  const pacingDir = TTS_PACING_PRESETS.find((p) => p.id === options.pacing)?.direction;

  const directorLines = [
    accentDir ? `Dialect & Accent: ${accentDir}` : '',
    emotionDir ? `Emotional Delivery: ${emotionDir}` : '',
    pacingDir ? `Pacing: ${pacingDir}` : '',
    actingDirection ? `Character & Stage Cues: ${actingDirection}` : '',
    options.subtextNote?.trim() ? `Scene Subtext: ${options.subtextNote.trim()}` : '',
  ].filter(Boolean);

  const prompt =
    directorLines.length > 0
      ? `Director performance notes (DO NOT READ ALOUD): ${directorLines.join(' | ')}\n\nSpeak ONLY the following dialogue verbatim: "${prosodyText}"`
      : `Speak ONLY the following dialogue verbatim: "${prosodyText}"`;

  return { prompt, cleanSpokenText: prosodyText, actingDirection };
}

export function encodeCastingMetadata(
  cleanVocalTraits: string,
  metadata: VoxCastingMetadata,
): string {
  const baseTraits = (cleanVocalTraits || '').replace(VOX_META_REGEX, '').trim();
  const cloned: VoxCastingMetadata = {
    preferredVoiceName: metadata.preferredVoiceName,
    accent: metadata.accent,
    customAccent: metadata.customAccent,
    emotion: metadata.emotion,
    pacing: metadata.pacing,
    subtextNote: metadata.subtextNote,
    auditionHistory: Array.isArray(metadata.auditionHistory)
      ? metadata.auditionHistory.slice(0, 5)
      : [],
  };

  let encodedTag = `<!--VOX_META:${Buffer.from(JSON.stringify(cloned), 'utf8').toString('base64url')}-->`;
  let combined = baseTraits ? `${baseTraits}\n${encodedTag}` : encodedTag;

  // Enforce 1800-char payload budget guard by pruning oldest audition takes first
  while (combined.length > 1800 && cloned.auditionHistory && cloned.auditionHistory.length > 0) {
    cloned.auditionHistory = cloned.auditionHistory.slice(0, cloned.auditionHistory.length - 1);
    encodedTag = `<!--VOX_META:${Buffer.from(JSON.stringify(cloned), 'utf8').toString('base64url')}-->`;
    combined = baseTraits ? `${baseTraits}\n${encodedTag}` : encodedTag;
  }

  return combined;
}

export function decodeCastingMetadata(rawVocalTraits?: string | null): {
  cleanVocalTraits: string;
  metadata: VoxCastingMetadata;
} {
  const raw = rawVocalTraits || '';
  const match = raw.match(VOX_META_REGEX);
  const cleanVocalTraits = raw.replace(VOX_META_REGEX, '').trim();
  if (!match) {
    return { cleanVocalTraits, metadata: {} };
  }
  try {
    const json = Buffer.from(match[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as VoxCastingMetadata;
    return { cleanVocalTraits, metadata: parsed || {} };
  } catch {
    return { cleanVocalTraits, metadata: {} };
  }
}

export function decorateVoiceProfileWithCasting<T extends { vocalTraits?: string | null; providerVoiceMappings?: any }>(
  voice: T,
  resolvePublicUrl?: (s3Key: string) => string,
) {
  const { cleanVocalTraits, metadata } = decodeCastingMetadata(voice.vocalTraits);
  const mappings = (voice.providerVoiceMappings as Record<string, any>) || {};
  const defaultBaseUrl = (process.env.S3_ENDPOINT || 'http://localhost:9000').replace(/\/+$/, '');
  const defaultBucket = process.env.S3_BUCKET_NAME || process.env.S3_BUCKET || 'cinecraft-assets';
  const buildUrlFromKey = (s3Key: string) => {
    if (resolvePublicUrl) return resolvePublicUrl(s3Key);
    const encodedKey = s3Key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${defaultBaseUrl}/${defaultBucket}/${encodedKey}`;
  };

  const refreshedHistory = (metadata.auditionHistory || []).map((take) => ({
    ...take,
    audioUrl: take.s3Key ? buildUrlFromKey(take.s3Key) : take.audioUrl,
  }));

  return {
    ...voice,
    cleanVocalTraits,
    castingConfig: {
      preferredVoiceName: metadata.preferredVoiceName || mappings.geminiVoiceName || selectGeminiVoiceName(voice as any),
      accent: metadata.accent || 'AMERICAN_NOIR',
      customAccent: metadata.customAccent || '',
      emotion: metadata.emotion || 'CALM_CONTROLLED',
      pacing: metadata.pacing || 'NATURAL_CINEMA',
      subtextNote: metadata.subtextNote || '',
    },
    auditionHistory: refreshedHistory,
  };
}

export function resolveVoiceProfileForShot<T extends { id: string; name: string }>(
  shot: {
    voiceProfileId?: string | null;
    spokenDialogue?: string | null;
    characterIds?: string[] | null;
  },
  voiceProfiles: T[],
  characters: Array<{ id: string; name: string; defaultVoiceProfileId?: string | null }> = [],
): T | null {
  if (!voiceProfiles || voiceProfiles.length === 0) return null;

  if (shot.voiceProfileId) {
    const direct = voiceProfiles.find((v) => v.id === shot.voiceProfileId);
    if (direct) return direct;
  }

  if (Array.isArray(shot.characterIds) && shot.characterIds.length > 0) {
    for (const cid of shot.characterIds) {
      const char = characters.find((c) => c.id === cid);
      if (char?.defaultVoiceProfileId) {
        const byDefault = voiceProfiles.find((v) => v.id === char.defaultVoiceProfileId);
        if (byDefault) return byDefault;
      }
      if (char?.name) {
        const firstToken = char.name.split(/\s+/)[0]?.toLowerCase();
        const byName = voiceProfiles.find(
          (v) =>
            v.name.toLowerCase().includes(char.name.toLowerCase()) ||
            (firstToken && firstToken.length >= 3 && v.name.toLowerCase().includes(firstToken)),
        );
        if (byName) return byName;
      }
    }
  }

  const speakerMatch = (shot.spokenDialogue || '').trim().match(/^([A-Z0-9\u0600-\u06FF\s"'.-]{2,36}):/u);
  if (speakerMatch) {
    const speaker = speakerMatch[1].replace(/["']/g, '').trim().toLowerCase();
    const bySpeaker = voiceProfiles.find(
      (v) =>
        v.name.toLowerCase().includes(speaker) ||
        speaker.includes(v.name.split(/[\s(]/)[0].toLowerCase()),
    );
    if (bySpeaker) return bySpeaker;
  }

  return null;
}

export function selectGeminiVoiceName(voiceProfile?: GeminiTtsVoiceProfileInput | null): string {
  if (voiceProfile?.vocalTraits) {
    const decoded = decodeCastingMetadata(voiceProfile.vocalTraits);
    if (decoded.metadata.preferredVoiceName) {
      return decoded.metadata.preferredVoiceName;
    }
  }

  const combined = [
    voiceProfile?.name || '',
    voiceProfile?.vocalTraits ? decodeCastingMetadata(voiceProfile.vocalTraits).cleanVocalTraits : '',
    voiceProfile?.gender || '',
    voiceProfile?.ageGroup || '',
    voiceProfile?.category || '',
  ]
    .join(' ')
    .toLowerCase();

  if (/\b(female|woman|girl|mother|sister|queen|princess|soprano|alto|elena|nadia|layla|maya)\b/.test(combined)) {
    if (/\b(soft|warm|lyrical|melodic|gentle)\b/.test(combined)) return 'Aoede';
    return 'Kore';
  }

  if (/\b(child|youth|teen|young|energetic|playful|boy|bright|fast)\b/.test(combined)) {
    return 'Puck';
  }

  if (/\b(shadowy|gravelly|fierce|raspy|villain|dark|menacing|gruff)\b/.test(combined)) {
    return 'Fenrir';
  }

  if (/\b(elder|weathered|deep|baritone|archivist|scribe|commander|wise|narrator)\b/.test(combined)) {
    return 'Charon';
  }

  return 'Charon';
}

export async function synthesizeWithGeminiTts(
  apiKey: string,
  text: string,
  voiceProfile?: GeminiTtsVoiceProfileInput | null,
  options?: GeminiTtsOptions,
): Promise<GeminiTtsSynthesisResult> {
  const decodedMeta = decodeCastingMetadata(voiceProfile?.vocalTraits).metadata;
  const effectiveOptions: GeminiTtsOptions = {
    voiceName: options?.voiceName || decodedMeta.preferredVoiceName,
    accent: options?.accent || decodedMeta.accent || 'AMERICAN_NOIR',
    customAccent: options?.customAccent ?? decodedMeta.customAccent,
    emotion: options?.emotion || decodedMeta.emotion || 'CALM_CONTROLLED',
    pacing: options?.pacing || decodedMeta.pacing || 'NATURAL_CINEMA',
    subtextNote: options?.subtextNote ?? decodedMeta.subtextNote,
  };

  const voiceName =
    effectiveOptions.voiceName && GEMINI_VOICE_CATALOG.some((v) => v.id === effectiveOptions.voiceName)
      ? effectiveOptions.voiceName
      : selectGeminiVoiceName(voiceProfile);

  const { prompt, cleanSpokenText } = buildDirectorTtsPrompt(text, {
    ...effectiveOptions,
    vocalTraits: voiceProfile?.vocalTraits,
  });

  let lastError = 'No Gemini TTS models succeeded';

  for (const model of GEMINI_TTS_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          }),
          signal: AbortSignal.timeout(30000),
        });

        if (res.status === 429 || res.status === 503) {
          lastError = `HTTP ${res.status} on ${model}`;
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 1500 * attempt));
            continue;
          }
          break;
        }

        if (!res.ok) {
          const errTxt = (await res.text()).slice(0, 240);
          lastError = `HTTP ${res.status} (${model}): ${errTxt}`;
          break;
        }

        const json = (await res.json()) as any;
        const parts: any[] = json?.candidates?.[0]?.content?.parts || [];
        const audioPart = parts.find((p) => p?.inlineData?.data);
        if (!audioPart?.inlineData?.data) {
          lastError = `${model} returned no inlineData audio payload`;
          break;
        }

        const rawBuf = Buffer.from(audioPart.inlineData.data, 'base64');
        if (rawBuf.length < 1000) {
          lastError = `${model} returned empty/corrupt audio (${rawBuf.length} bytes)`;
          break;
        }

        const sampleRate = parseSampleRateFromMimeType(audioPart.inlineData.mimeType);
        const isAlreadyWav = rawBuf.length >= 4 && rawBuf.subarray(0, 4).toString('ascii') === 'RIFF';
        const pcmForAnalysis = isAlreadyWav ? rawBuf.subarray(44) : normalizePcm16StudioLevel(rawBuf, 0.88);
        const wavBuffer = isAlreadyWav ? rawBuf : wrapPcm16ToWav(pcmForAnalysis, sampleRate, 1, 16);
        const { waveformBars, durationSec, estimatedWpm } = analyzePcmWaveform(
          pcmForAnalysis,
          sampleRate,
          cleanSpokenText,
          28,
        );

        return {
          audioBuffer: wavBuffer,
          mimeType: 'audio/wav',
          voiceName,
          durationSec,
          modelUsed: model,
          waveformBars,
          estimatedWpm,
          accent: effectiveOptions.accent || 'AMERICAN_NOIR',
          emotion: effectiveOptions.emotion || 'CALM_CONTROLLED',
          pacing: effectiveOptions.pacing || 'NATURAL_CINEMA',
        };
      } catch (err: any) {
        lastError = `${model}: ${err?.message || String(err)}`;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200));
        }
      }
    }
  }

  throw new Error(`Gemini Native TTS failed across all candidate models: ${lastError}`);
}
