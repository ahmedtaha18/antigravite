import { sanitizeVisualPromptForSafety, SanitizerCharacterInput } from '../storyboard/prompt-sanitizer';

export type TurnaroundAngle = 'FRONT' | 'SIDE_90' | 'BACK' | 'SCENE';

export type VisualMediumKey =
  | 'LIVE_ACTION'
  | 'PERIOD_DRAMA'
  | 'ANIME'
  | 'ANIMATION_3D'
  | 'GRAPHIC_NOIR';

export interface MediumVisualProfile {
  key: VisualMediumKey;
  prefix: string;
  suffix: string;
  negative: string;
  preferredModels: string[];
}

export interface AetherVisualIdentityMeta {
  origin?: string;
  ageGroup?: string;
  gender?: string;
  medium?: string;
  seed?: number;
  visualSignature?: string;
  backViewSignature?: string;
  frontS3Key?: string;
  sideS3Key?: string;
  backS3Key?: string;
  lastProvider?: string;
  lastModel?: string;
  flowProjectUrl?: string;
  flowCastTag?: string;
}

export interface HeroVisualAnchor {
  hairAndHead: string;
  wardrobeAndCoat: string;
  lightingAndAtmosphere: string;
  consistentOutfitAndSilhouette?: string;
  sideProfilePrompt: string;
  backViewPrompt: string;
  visualSignature: string;
  backViewSignature: string;
}

const ALL_HIDDEN_META_TAG_REGEX = /\n?<!--(?:VOX_META|AETHER_VIS):[A-Za-z0-9_-]+-->/g;
const AETHER_VIS_REGEX = /\n?<!--AETHER_VIS:([A-Za-z0-9_-]+)-->\s*$/;

/**
 * Cleanly strips BOTH <!--VOX_META:...--> and <!--AETHER_VIS:...--> metadata tags
 * before any prompt compilation or UI display so hidden tags never leak.
 */
export function stripAllMetadataTags(raw?: string | null): string {
  if (!raw) return '';
  return String(raw).replace(ALL_HIDDEN_META_TAG_REGEX, '').trim();
}

/**
 * Computes a deterministic positive 32-bit integer visual seed from (projectId + entityName).
 */
export function computeEntityVisualSeed(projectId: string, entityName: string): number {
  const input = `${(projectId || 'global').trim()}::${(entityName || 'entity').trim().toLowerCase()}`;
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  const mixed = (h1 ^ (h2 >>> 13)) >>> 0;
  return (mixed % 2147483646) + 1;
}

const ARABIC_VISUAL_DICTIONARY: Array<[RegExp, string]> = [
  [/القاهرة\s*القديمة|وسط\s*البلد/g, 'historic Old Cairo limestone alleyway'],
  [/القاهرة/g, 'Cairo cityscape'],
  [/ورشة|مكتبة\s*قديمة|أرشيف/g, 'dimly lit antique archival workshop'],
  [/ساعة\s*نحاس(?:ية)?/g, 'ornate antique brass clock'],
  [/محقق|ضابط/g, 'weathered noir detective'],
  [/عالم|أرشيفي/g, 'seasoned scholar archivist'],
  [/شاب|رجل/g, 'cinematic male protagonist'],
  [/امرأة|فتاة|سيدة/g, 'cinematic female protagonist'],
  [/معطف|بالطو/g, 'tailored dark wool trench coat'],
  [/نظارة/g, 'vintage wire-rimmed spectacles'],
  [/ليل|ليلة|ظلام/g, 'moody night, chiaroscuro shadows'],
  [/فجر|صباح/g, 'golden dawn atmospheric light'],
  [/مطر|شتاء/g, 'rain-slicked cobblestone reflections'],
  [/ضباب|دخان/g, 'volumetric mist and haze'],
  [/غاضب|توتر|حذر/g, 'intense focused expression'],
  [/حزين|متعب/g, 'weathered contemplative expression'],
  [/صحراء/g, 'vast windswept desert dunes'],
  [/قصر|قلعة/g, 'ancient stone citadel'],
  [/مقهى|قهوة/g, 'warm tungsten-lit vintage cafe'],
];

/**
 * Detects Arabic script in visual descriptions and translates it into English
 * cinematographic descriptors via fast (8000ms) Gemini 2.5 Flash or deterministic fallback.
 */
export async function translateArabicVisualPrompt(
  rawText: string,
  geminiApiKey?: string | null,
): Promise<string> {
  const cleaned = stripAllMetadataTags(rawText);
  if (!cleaned) return '';
  if (!/[\u0600-\u06FF]/.test(cleaned)) {
    return cleaned;
  }

  const key = (geminiApiKey || '').trim();
  if (key && !key.startsWith('mock_') && !key.startsWith('test_') && process.env.NODE_ENV !== 'test') {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `You are a Hollywood Cinematographer. Translate and expand this Arabic character/location/shot description into concise, vivid English visual image-generation descriptors (wardrobe, facial traits, lighting mood, environment). Output ONLY the English visual prompt, no quotes or commentary:\n\n${cleaned}`,
                },
              ],
            },
          ],
          generationConfig: { maxOutputTokens: 180, temperature: 0.3 },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const json = (await res.json()) as any;
        const translated = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (translated && translated.length > 5 && !/[\u0600-\u06FF]/.test(translated)) {
          return translated;
        }
      }
    } catch {
      // Fall through to deterministic bilingual visual dictionary
    }
  }

  let translated = cleaned;
  for (const [pattern, replacement] of ARABIC_VISUAL_DICTIONARY) {
    translated = translated.replace(pattern, ` ${replacement} `);
  }
  const latinRemainder = translated.replace(/[\u0600-\u06FF\u0660-\u0669]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return latinRemainder || 'cinematic Middle Eastern atmospheric character in dramatic volumetric lighting';
}

const ORIGIN_LEXICON: Record<string, string> = {
  Egyptian:
    'Egyptian facial features, warm olive-brown Mediterranean-Nile complexion, expressive dark brown eyes, natural Middle-Eastern hair texture',
  'Egyptian (Cairo)':
    'authentic Egyptian facial features, warm olive-brown Mediterranean-Nile complexion, expressive dark brown eyes, natural Middle-Eastern hair texture',
  "Upper Egyptian (Sa'idi)":
    'authentic Upper Egyptian Saidi facial features, sun-weathered warm bronze complexion, deep dark eyes, dignified noble bone structure',
  Levantine:
    'authentic Levantine Middle-Eastern features, warm olive Mediterranean complexion, dark expressive eyes',
  'Gulf Arab':
    'authentic Gulf Arab facial features, warm tan desert complexion, dark hair and expressive dark eyes',
  'North African':
    'authentic North African Amazigh-Mediterranean features, warm olive-bronze skin, striking expressive eyes',
  European:
    'authentic European facial features, natural skin undertones, expressive eyes, natural hair texture',
  'East Asian':
    'authentic East Asian facial features, warm natural skin tone, dark hair, expressive almond eyes',
  'Sub-Saharan African':
    'authentic Sub-Saharan African facial features, rich deep melanin skin with warm highlights, natural textured hair',
  'Latin American':
    'authentic Latin American features, warm golden-olive complexion, expressive dark eyes',
};

const AGE_LEXICON: Record<string, string> = {
  Adult: '30-year-old adult',
  'Child (6-12)': '8-year-old child with youthful innocent proportions',
  'Teenager (13-19)': '16-year-old teenager with youthful expressive energy',
  'Young Adult (20s)': 'charismatic 25-year-old young adult',
  'Mid-30s (30-39)': 'seasoned charismatic mid-30s adult with subtle character lines',
  'Middle-Aged (40-55)': 'distinguished middle-aged 48-year-old with weathered gravitas',
  'Senior (60+)': 'elderly 68-year-old with silver hair and deep wisdom lines',
};

const GENDER_LEXICON: Record<string, string> = {
  Male: 'male screen presence',
  Female: 'female screen presence',
  'Non-Binary / Custom': 'androgynous charismatic screen presence',
};

function lookupLexicon(lexicon: Record<string, string>, raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (lexicon[trimmed]) return lexicon[trimmed];
  const lower = trimmed.toLowerCase();
  const match = Object.entries(lexicon).find(([k]) => k.toLowerCase() === lower);
  return match ? match[1] : trimmed;
}

export function resolveMediumProfile(visualStyle?: string | null): MediumVisualProfile {
  const norm = (visualStyle || 'LIVE_ACTION').trim().toUpperCase();
  if (norm === 'ANIME' || norm === 'ANIME_2D' || norm === 'CARTOON_2D') {
    return {
      key: 'ANIME',
      prefix: 'Masterpiece Japanese theatrical anime key visual, expressive 2D cel-shaded character design,',
      suffix:
        'clean crisp ink lineart, Makoto Shinkai and MAPPA inspired lighting, vibrant cinematic anime shading, expressive anime eyes and hair',
      negative: 'no live action photo, no 3D CGI, no photorealistic skin pores, no watermark',
      preferredModels: ['flux', 'turbo', 'realism'],
    };
  }
  if (norm === 'ANIMATION_3D' || norm === 'STOP_MOTION_CLAY') {
    return {
      key: 'ANIMATION_3D',
      prefix: 'High-budget 3D animated feature film character portrait, appealing stylized 3D cinema design,',
      suffix:
        'Pixar and Unreal Engine 5 cinematic lighting, subsurface skin scattering, finely groomed hair strands, expressive charismatic appeal',
      negative: 'no 2D flat sketch, no grainy live action photo, no low-poly, no watermark',
      preferredModels: ['flux', 'realism', 'turbo'],
    };
  }
  if (norm === 'GRAPHIC_NOIR' || norm === 'HYBRID_MIXED') {
    return {
      key: 'GRAPHIC_NOIR',
      prefix:
        'Dramatic neo-noir graphic novel character illustration, bold chiaroscuro ink and painterly cinema lighting,',
      suffix: 'high-contrast shadow play, textured cinematic brushwork, atmospheric rim light',
      negative: 'no flat cartoon, no watermark',
      preferredModels: ['flux', 'realism', 'turbo'],
    };
  }
  if (norm === 'PERIOD_DRAMA') {
    return {
      key: 'PERIOD_DRAMA',
      prefix: 'Full-color period cinema still, historical feature film character portrait,',
      suffix:
        'shot on 35mm vintage anamorphic cinema lens, natural film grain, warm candlelight and natural window lighting, authentic period costume texture, natural warm skin tones, realistic full-color palette',
      negative:
        'no modern clothing, no digital painting, no 3D render, no anime, no plastic skin, no black and white, no monochrome',
      preferredModels: ['realism', 'flux', 'turbo'],
    };
  }
  return {
    key: 'LIVE_ACTION',
    prefix: 'Full-color 35mm movie still, charismatic actor portrait,',
    suffix:
      'shot on ARRI Alexa Mini LF, 50mm Cooke Anamorphic lens, natural skin pores and authentic human texture, unretouched film photography, Kodak Vision3 500T, natural warm skin tones, realistic full-color palette',
    negative:
      'no digital painting, no 3D render, no CGI, no anime, no cartoon, no plastic airbrushed skin, no black and white, no monochrome',
    preferredModels: ['realism', 'flux', 'turbo'],
  };
}

export function sanitizeMediumConflicts(text: string, mediumKey: VisualMediumKey): string {
  if (!text) return '';
  let out = text;
  if (mediumKey === 'LIVE_ACTION' || mediumKey === 'PERIOD_DRAMA') {
    out = out.replace(
      /\b(?:anime|cel-?shaded|cartoon|2d\s+illustration|3d\s+render|cgi|unreal\s+engine|illustration|sketch)\b/gi,
      ' ',
    );
  } else if (mediumKey === 'ANIME') {
    out = out.replace(
      /\b(?:photorealistic|live[\s-]+action|skin\s+pores|kodak\s+vision3?|arri\s+alexa|35mm\s+film\s+still)\b/gi,
      ' ',
    );
  }
  return out.replace(/\s*,\s*,+/g, ',').replace(/\s{2,}/g, ' ').trim();
}

export function sanitizeConflictingGenderTokens(
  tags: string,
  gender?: string | null,
): string {
  if (!tags) return '';
  const g = (gender || '').trim().toLowerCase();
  if (!g) return tags;
  let out = tags;
  if (g === 'male') {
    out = out
      .replace(/\bfemale\s+screen\s+presence\b/gi, ' ')
      .replace(/\b(?:female|woman|girl|she|her)\b/gi, ' ');
  } else if (g === 'female') {
    out = out
      .replace(/\bmale\s+screen\s+presence\b/gi, ' ')
      .replace(/\b(?:male|man|boy|he|his)\b/gi, ' ');
  }
  return out
    .replace(/\s*,\s*,+/g, ',')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Normalizes safety-sensitive tool or weapon terminology into safe cinema-prop descriptors
 * before dispatching prompts to public image generators (Pollinations, Horde, Flow).
 */
export function sanitizeSafetyTriggerTerms(text?: string | null): string {
  const cleaned = stripAllMetadataTags(text);
  if (!cleaned) return '';

  const rules: Array<[RegExp, string]> = [
    [/\b(?:pry[-\s]?lever|pry\s+bar|crowbar)\b/gi, 'ergonomic industrial composite hand tool'],
    [/\bbeveled\s+wedge\s+edge\b/gi, 'precision tapered geometric tip'],
    [/\bwedge\s+edge\b/gi, 'tapered geometric profile'],
    [/\b(?:assault\s+rifle|sniper\s+rifle|shotgun|rifle|pistol|revolver|handgun|firearm|gun)\b/gi, 'futuristic prop replica'],
    [/\b(?:dagger|switchblade|combat\s+knife|knife|blade|sword|machete)\b/gi, 'ornamental sculpted cinema artifact'],
    [/\b(?:bomb|explosive|grenade|dynamite)\b/gi, 'sci-fi canister cinema device'],
  ];

  let out = cleaned;
  for (const [pattern, replacement] of rules) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

export function buildSubjectIdentityClause(opts: {
  origin?: string | null;
  ageGroup?: string | null;
  gender?: string | null;
  angle?: TurnaroundAngle;
}): string {
  const isBack = opts.angle === 'BACK';
  const ageClause = lookupLexicon(AGE_LEXICON, opts.ageGroup);
  const genderClause = lookupLexicon(GENDER_LEXICON, opts.gender);
  let originClause = '';
  if (opts.origin) {
    const rawOrigin = lookupLexicon(ORIGIN_LEXICON, opts.origin);
    originClause = isBack ? stripFacialFeatureTokens(rawOrigin) : rawOrigin;
  }
  return [ageClause, genderClause, originClause].filter(Boolean).join(', ');
}

export interface CompileImagePromptInput {
  rawPrompt: string;
  angle?: TurnaroundAngle;
  visualStyle?: string;
  aspectRatio?: string;
  characterSignature?: string;
  locationSignature?: string;
  origin?: string;
  ageGroup?: string;
  gender?: string;
  charactersForSafety?: SanitizerCharacterInput[];
}

/**
 * Strips facial anatomy descriptors (eyes, jawline, beard, nose, lips, expression, gaze, face)
 * for 180-degree rear turnaround shots while preserving hair, wardrobe, lighting, and backdrop.
 */
export function stripFacialFeatureTokens(raw?: string | null): string {
  const cleaned = stripAllMetadataTags(raw);
  if (!cleaned) return '';

  const phrasePatterns = [
    /\b(?:piercing|sharp|intense|weathered|dark|pale|blue|green|brown|hazel|deep-set|wide)\s+(?:eyes|jawline|beard|mustache|stubble|gaze|face|expression|brow|nose|lips|cheekbones)\b/gi,
    /\b(?:facial\s+features?|facial\s+hair|trimmed\s+beard|heavy\s+stubble|clean-shaven|direct\s+gaze|frontal\s+gaze)\b/gi,
    /\b(?:eyes|eyebrows|eyelashes|jawline|chin|cheekbones|cheeks|beard|mustache|stubble|nose|nostrils|lips|mouth|teeth|forehead|face|gaze|expression|smile|frown|scowl|glare)\b/gi,
  ];

  let out = cleaned;
  for (const pat of phrasePatterns) {
    out = out.replace(pat, ' ');
  }
  return out
    .replace(/\s*,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .trim();
}

/**
 * Extracts a structured HeroVisualAnchor from a selected or uploaded hero image
 * using Gemini 2.5 Flash multimodal vision (10000ms timeout) with deterministic fallback.
 */
export async function extractHeroVisualAnchor(input: {
  imageBuffer?: Buffer | null;
  mimeType?: string;
  heroImageUrl?: string;
  characterName: string;
  dramaticRole?: string;
  consistencyTags?: string;
  geminiApiKey?: string | null;
}): Promise<HeroVisualAnchor> {
  const cleanTags = stripAllMetadataTags(input.consistencyTags || `${input.characterName}, ${input.dramaticRole || ''}`);
  const safeBackFallback =
    stripFacialFeatureTokens(cleanTags) ||
    'dark tailored wool coat collar, structured shoulders, cinematic rim lighting, moody atmospheric backdrop';

  const fallback: HeroVisualAnchor = {
    hairAndHead: 'short textured dark hair seen cleanly',
    wardrobeAndCoat: cleanTags || 'tailored cinematic wardrobe',
    lightingAndAtmosphere: 'moody volumetric rim lighting, 35mm cinema atmosphere',
    sideProfilePrompt: cleanTags,
    backViewPrompt: safeBackFallback,
    visualSignature: cleanTags,
    backViewSignature: safeBackFallback,
  };

  let imgBuf = input.imageBuffer || null;
  let mimeType = input.mimeType || 'image/png';

  if (!imgBuf && input.heroImageUrl && !input.heroImageUrl.startsWith('data:')) {
    try {
      const fetchRes = await fetch(input.heroImageUrl, { signal: AbortSignal.timeout(6000) });
      if (fetchRes.ok) {
        mimeType = (fetchRes.headers.get('content-type') || 'image/png').split(';')[0].trim();
        imgBuf = Buffer.from(await fetchRes.arrayBuffer());
      }
    } catch {
      // Fall back gracefully if image URL cannot be fetched
    }
  } else if (!imgBuf && input.heroImageUrl?.startsWith('data:image/')) {
    const match = input.heroImageUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
    if (match) {
      mimeType = match[1];
      imgBuf = Buffer.from(match[2], 'base64');
    }
  }

  const key = (input.geminiApiKey || '').trim();
  if (imgBuf && imgBuf.length > 0 && key && !key.startsWith('mock_') && !key.startsWith('test_')) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: imgBuf.toString('base64'),
                  },
                },
                {
                  text: `Analyze this hero character portrait for "${input.characterName}" (${input.dramaticRole || 'Character'}). Return strictly valid JSON with exact keys: { "hairAndHead": "...", "wardrobeAndCoat": "...", "lightingAndAtmosphere": "...", "sideProfilePrompt": "...", "backViewPrompt": "..." }. In backViewPrompt include ONLY back of head/hair, coat collar/fabric from behind, lighting colors, and backdrop (NO eyes, beard, nose, lips, or facial descriptors).`,
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            maxOutputTokens: 350,
            temperature: 0.2,
          },
        }),
        signal: AbortSignal.timeout(10000),
      });

      if (res.ok) {
        const json = (await res.json()) as any;
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          const parsed = JSON.parse(text.trim()) as Partial<HeroVisualAnchor>;
          const hairAndHead = (parsed.hairAndHead || fallback.hairAndHead).trim();
          const wardrobeAndCoat = (parsed.wardrobeAndCoat || fallback.wardrobeAndCoat).trim();
          const lightingAndAtmosphere = (parsed.lightingAndAtmosphere || fallback.lightingAndAtmosphere).trim();
          const sideProfilePrompt = (parsed.sideProfilePrompt || `${hairAndHead}, ${wardrobeAndCoat}, ${lightingAndAtmosphere}`).trim();
          const backViewPrompt = stripFacialFeatureTokens(
            parsed.backViewPrompt || `${hairAndHead}, ${wardrobeAndCoat}, ${lightingAndAtmosphere}`,
          ) || safeBackFallback;
          const visualSignature = `${hairAndHead}, ${wardrobeAndCoat}, ${lightingAndAtmosphere}`.slice(0, 420);
          const backViewSignature = backViewPrompt.slice(0, 320);

          return {
            hairAndHead,
            wardrobeAndCoat,
            lightingAndAtmosphere,
            sideProfilePrompt,
            backViewPrompt,
            visualSignature,
            backViewSignature,
          };
        }
      }
    } catch {
      // Deterministic offline fallback
    }
  }

  return fallback;
}

export function compileCinematicImagePrompt(input: CompileImagePromptInput): {
  compiledPrompt: string;
  negativePrompt: string;
  cleanSourcePrompt: string;
  preferredModels: string[];
  mediumKey: VisualMediumKey;
} {
  const profile = resolveMediumProfile(input.visualStyle);
  const isBack = input.angle === 'BACK';
  const rawStripped = sanitizeMediumConflicts(stripAllMetadataTags(input.rawPrompt), profile.key);
  const cleanSourcePrompt = isBack ? stripFacialFeatureTokens(rawStripped) : rawStripped;
  const rawCharSig = sanitizeMediumConflicts(stripAllMetadataTags(input.characterSignature), profile.key);
  const cleanCharSig = isBack ? stripFacialFeatureTokens(rawCharSig) : rawCharSig;
  const cleanLocSig = sanitizeMediumConflicts(stripAllMetadataTags(input.locationSignature), profile.key);

  let anglePrefix = '';
  if (input.angle === 'FRONT') {
    anglePrefix = 'centered eye-level cinema portrait, direct frontal gaze, symmetrical studio key light';
  } else if (input.angle === 'SIDE_90') {
    anglePrefix =
      'strict 90-degree side profile portrait looking directly right, side of head, single ear and nose bridge profile, never looking at camera';
  } else if (isBack) {
    anglePrefix =
      'dramatic 180-degree rear view directly from behind, back of head and hair, back of shoulders and coat collar, facing completely away from camera, face completely hidden';
  }

  const identityClause = buildSubjectIdentityClause({
    origin: input.origin,
    ageGroup: input.ageGroup,
    gender: input.gender,
    angle: input.angle,
  });

  const mediumSuffix = isBack ? stripFacialFeatureTokens(profile.suffix) : profile.suffix;
  const mediumPrefix = isBack ? stripFacialFeatureTokens(profile.prefix) : profile.prefix;

  // Priority-ordered assembly: Angle -> Medium Prefix -> Identity -> Role/Wardrobe -> Environment -> Medium Optics Suffix
  const priorityParts = [
    anglePrefix,
    mediumPrefix.replace(/,\s*$/, ''),
    identityClause,
    cleanCharSig,
    cleanSourcePrompt,
    cleanLocSig ? `Environment: ${cleanLocSig}` : '',
    mediumSuffix,
    input.aspectRatio ? `${input.aspectRatio} composition` : '',
  ]
    .map((p) => p.trim())
    .filter(Boolean);

  const safe = sanitizeVisualPromptForSafety(priorityParts.join(', '), input.charactersForSafety || []);
  // Enforce <= 850 char URL budget guard without chopping mid-word
  let compiledPrompt = safe.sanitizedPrompt;
  if (compiledPrompt.length > 850) {
    compiledPrompt = compiledPrompt.slice(0, 847).replace(/\s+\S*$/, '').trim();
  }

  return {
    compiledPrompt,
    negativePrompt: profile.negative,
    cleanSourcePrompt,
    preferredModels: profile.preferredModels,
    mediumKey: profile.key,
  };
}

/**
 * Encodes deterministic seed, identity attributes, and turnaround S3 keys via Unicode-safe Base64URL
 * with a strict <= 1500 char payload budget guard using compact keys.
 */
export function encodeVisualIdentityMeta(
  cleanPromptTags: string,
  meta: AetherVisualIdentityMeta,
): string {
  const baseTags = stripAllMetadataTags(cleanPromptTags);
  const compact: Record<string, any> = {};
  if (meta.origin) compact.o = meta.origin;
  if (meta.ageGroup) compact.a = meta.ageGroup;
  if (meta.gender) compact.g = meta.gender;
  if (meta.medium) compact.m = meta.medium;
  if (meta.seed) compact.s = meta.seed;
  if (meta.visualSignature) compact.v = meta.visualSignature;
  if (meta.backViewSignature) compact.b = meta.backViewSignature;
  if (meta.frontS3Key) compact.f = meta.frontS3Key;
  if (meta.sideS3Key) compact.i = meta.sideS3Key;
  if (meta.backS3Key) compact.k = meta.backS3Key;
  if (meta.lastProvider) compact.p = meta.lastProvider;
  if (meta.lastModel) compact.l = meta.lastModel;
  if (meta.flowProjectUrl) compact.fp = meta.flowProjectUrl;
  if (meta.flowCastTag) compact.ft = meta.flowCastTag;

  let encodedTag = `<!--AETHER_VIS:${Buffer.from(JSON.stringify(compact), 'utf8').toString('base64url')}-->`;
  let combined = baseTags ? `${baseTags}\n${encodedTag}` : encodedTag;

  // Enforce <= 1500 char budget guard by compacting visual signatures first
  while (combined.length > 1500 && (compact.v || compact.b)) {
    if (compact.b && compact.b.length > 40) {
      compact.b = compact.b.slice(0, Math.max(32, Math.floor(compact.b.length * 0.6)));
    } else if (compact.v && compact.v.length > 40) {
      compact.v = compact.v.slice(0, Math.max(32, Math.floor(compact.v.length * 0.6)));
    } else {
      delete compact.b;
      delete compact.v;
    }
    encodedTag = `<!--AETHER_VIS:${Buffer.from(JSON.stringify(compact), 'utf8').toString('base64url')}-->`;
    combined = baseTags ? `${baseTags}\n${encodedTag}` : encodedTag;
  }

  return combined;
}

export function decodeVisualIdentityMeta(rawPromptTags?: string | null): {
  cleanPromptTags: string;
  metadata: AetherVisualIdentityMeta;
} {
  const raw = rawPromptTags || '';
  const match = raw.match(AETHER_VIS_REGEX);
  const cleanPromptTags = stripAllMetadataTags(raw);
  if (!match) {
    return { cleanPromptTags, metadata: {} };
  }
  try {
    const json = Buffer.from(match[1], 'base64url').toString('utf8');
    const parsed = (JSON.parse(json) as Record<string, any>) || {};
    const metadata: AetherVisualIdentityMeta = {
      origin: parsed.o ?? parsed.origin,
      ageGroup: parsed.a ?? parsed.ageGroup,
      gender: parsed.g ?? parsed.gender,
      medium: parsed.m ?? parsed.medium,
      seed: parsed.s ?? parsed.seed,
      visualSignature: parsed.v ?? parsed.visualSignature,
      backViewSignature: parsed.b ?? parsed.backViewSignature,
      frontS3Key: parsed.f ?? parsed.frontS3Key,
      sideS3Key: parsed.i ?? parsed.sideS3Key,
      backS3Key: parsed.k ?? parsed.backS3Key,
      lastProvider: parsed.p ?? parsed.lastProvider,
      lastModel: parsed.l ?? parsed.lastModel,
      flowProjectUrl: parsed.fp ?? parsed.flowProjectUrl,
      flowCastTag: parsed.ft ?? parsed.flowCastTag,
    };
    return { cleanPromptTags, metadata };
  } catch {
    return { cleanPromptTags, metadata: {} };
  }
}

export function decorateVisualEntityWithIdentity<
  T extends {
    id: string;
    name: string;
    promptTags?: string | null;
    visualStyle?: string | null;
    frontReferenceUrl?: string | null;
    sideReferenceUrl?: string | null;
    backReferenceUrl?: string | null;
    dayVariantUrl?: string | null;
  },
>(entity: T, projectId = 'global', resolvePublicUrl?: (s3Key: string) => string) {
  const { cleanPromptTags, metadata } = decodeVisualIdentityMeta(entity.promptTags);
  const defaultBase = (process.env.S3_ENDPOINT || 'http://localhost:9000').replace(/\/+$/, '');
  const defaultBucket = process.env.S3_BUCKET_NAME || process.env.S3_BUCKET || 'cinecraft-assets';
  const toUrl = (s3Key: string) =>
    resolvePublicUrl
      ? resolvePublicUrl(s3Key)
      : `${defaultBase}/${defaultBucket}/${s3Key.split('/').map(encodeURIComponent).join('/')}`;

  const seed = metadata.seed || computeEntityVisualSeed(projectId, entity.name);
  return {
    ...entity,
    cleanPromptTags,
    origin: metadata.origin || undefined,
    ageGroup: metadata.ageGroup || undefined,
    gender: metadata.gender || undefined,
    visualIdentity: {
      seed,
      visualSignature: metadata.visualSignature || cleanPromptTags,
      origin: metadata.origin || null,
      ageGroup: metadata.ageGroup || null,
      gender: metadata.gender || null,
      medium: metadata.medium || entity.visualStyle || null,
      lastProvider: metadata.lastProvider || null,
      lastModel: metadata.lastModel || null,
    },
    ...(entity.frontReferenceUrl !== undefined || metadata.frontS3Key
      ? {
          frontReferenceUrl: metadata.frontS3Key
            ? toUrl(metadata.frontS3Key)
            : entity.frontReferenceUrl ?? null,
        }
      : {}),
    ...(entity.sideReferenceUrl !== undefined || metadata.sideS3Key
      ? {
          sideReferenceUrl: metadata.sideS3Key
            ? toUrl(metadata.sideS3Key)
            : entity.sideReferenceUrl ?? null,
        }
      : {}),
    ...(entity.backReferenceUrl !== undefined || metadata.backS3Key
      ? {
          backReferenceUrl: metadata.backS3Key
            ? toUrl(metadata.backS3Key)
            : entity.backReferenceUrl ?? null,
        }
      : {}),
    ...(entity.dayVariantUrl !== undefined && metadata.frontS3Key
      ? { dayVariantUrl: toUrl(metadata.frontS3Key) }
      : {}),
  };
}

export interface ResolvedVisualCharacter {
  id: string;
  name: string;
  role?: string | null;
  seed: number;
  visualSignature: string;
  origin?: string;
  ageGroup?: string;
  gender?: string;
  medium?: string;
}

export interface ResolvedVisualLocation {
  id: string;
  name: string;
  seed: number;
  visualSignature: string;
}

export function resolveVisualEntitiesForShot(
  shot: {
    refinedPrompt?: string | null;
    compiledPrompt?: string | null;
    spokenDialogue?: string | null;
    characterIds?: string[] | null;
    locationId?: string | null;
    scene?: { locationId?: string | null; heading?: string | null } | null;
  },
  characters: Array<{ id: string; name: string; role?: string | null; promptTags?: string | null; visualStyle?: string | null }>,
  locations: Array<{ id: string; name: string; atmosphere?: string | null; promptTags?: string | null }>,
  projectId: string,
): {
  characters: ResolvedVisualCharacter[];
  location: ResolvedVisualLocation | null;
  primarySeed: number;
  dominantMedium?: string;
  combinedVisualSignature: string;
} {
  const textCorpus = `${shot.refinedPrompt || ''} ${shot.compiledPrompt || ''} ${shot.spokenDialogue || ''}`.toLowerCase();
  const explicitCharIds = new Set(Array.isArray(shot.characterIds) ? shot.characterIds : []);

  const matchedChars = characters.filter((c) => {
    if (explicitCharIds.has(c.id)) return true;
    const firstToken = c.name.split(/\s+/)[0]?.toLowerCase();
    return (
      textCorpus.includes(c.name.toLowerCase()) ||
      (firstToken && firstToken.length >= 3 && textCorpus.includes(firstToken))
    );
  });

  const resolvedChars: ResolvedVisualCharacter[] = matchedChars.map((c) => {
    const decoded = decodeVisualIdentityMeta(c.promptTags);
    const idClause = buildSubjectIdentityClause({
      origin: decoded.metadata.origin,
      ageGroup: decoded.metadata.ageGroup,
      gender: decoded.metadata.gender,
    });
    const baseSig = decoded.metadata.visualSignature || decoded.cleanPromptTags || c.name;
    return {
      id: c.id,
      name: c.name,
      role: c.role,
      seed: decoded.metadata.seed || computeEntityVisualSeed(projectId, c.name),
      visualSignature: idClause ? `${idClause}, ${baseSig}` : baseSig,
      origin: decoded.metadata.origin,
      ageGroup: decoded.metadata.ageGroup,
      gender: decoded.metadata.gender,
      medium: decoded.metadata.medium || c.visualStyle || undefined,
    };
  });

  // Dominant medium across project cast (useful for environment/establishing shots)
  const mediumCounts = new Map<string, number>();
  for (const c of characters) {
    const m = decodeVisualIdentityMeta(c.promptTags).metadata.medium || c.visualStyle;
    if (m) mediumCounts.set(m, (mediumCounts.get(m) || 0) + 1);
  }
  let dominantMedium: string | undefined = resolvedChars[0]?.medium;
  if (!dominantMedium && mediumCounts.size > 0) {
    dominantMedium = [...mediumCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  }

  const targetLocId = shot.locationId || shot.scene?.locationId || null;
  const sceneHeading = (shot.scene?.heading || '').toLowerCase();
  const matchedLoc =
    (targetLocId ? locations.find((l) => l.id === targetLocId) : null) ||
    locations.find(
      (l) =>
        textCorpus.includes(l.name.toLowerCase()) ||
        sceneHeading.includes(l.name.toLowerCase()),
    ) ||
    null;

  let resolvedLoc: ResolvedVisualLocation | null = null;
  if (matchedLoc) {
    const decodedLoc = decodeVisualIdentityMeta(matchedLoc.promptTags);
    resolvedLoc = {
      id: matchedLoc.id,
      name: matchedLoc.name,
      seed: decodedLoc.metadata.seed || computeEntityVisualSeed(projectId, matchedLoc.name),
      visualSignature:
        decodedLoc.metadata.visualSignature ||
        decodedLoc.cleanPromptTags ||
        stripAllMetadataTags(matchedLoc.atmosphere) ||
        matchedLoc.name,
    };
  }

  const primarySeed =
    resolvedChars[0]?.seed ||
    resolvedLoc?.seed ||
    computeEntityVisualSeed(projectId, shot.refinedPrompt || 'shot');

  let characterBlock = '';
  if (resolvedChars.length >= 2) {
    characterBlock = `Cinematic two-shot framing: on the left ${resolvedChars[0].visualSignature}, on the right ${resolvedChars[1].visualSignature}`;
  } else if (resolvedChars.length === 1) {
    characterBlock = resolvedChars[0].visualSignature;
  }

  const sigParts = [characterBlock, ...(resolvedLoc ? [resolvedLoc.visualSignature] : [])].filter(Boolean);

  return {
    characters: resolvedChars,
    location: resolvedLoc,
    primarySeed,
    dominantMedium,
    combinedVisualSignature: sigParts.join('; '),
  };
}
