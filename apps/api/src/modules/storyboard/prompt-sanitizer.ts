export interface SanitizerCharacterInput {
  name: string;
  role?: string | null;
  promptTags?: string | null;
}

export interface PromptReplacement {
  original: string;
  replacement: string;
}

export interface PromptSanitizationResult {
  sanitizedPrompt: string;
  replacements: PromptReplacement[];
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'at', 'by', 'for', 'to', 'from', 'with',
  'and', 'or', 'but', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'he', 'she', 'they', 'him', 'her', 'them', 'his', 'their', 'man', 'woman',
  'boy', 'girl', 'old', 'young', 'dr', 'mr', 'mrs', 'ms', 'sir', 'captain',
  'detective', 'agent', 'master', 'scribe', 'commander', 'general', 'king',
  'queen', 'prince', 'princess', 'lord', 'lady',
]);

const TRIGGER_EUPHEMISMS: Array<[RegExp, string]> = [
  [/--ar\s+CINEMASCOPE_239\b/gi, '16:9 widescreen anamorphic framing'],
  [/--ar\s+2\.39:1\b/gi, '16:9 widescreen anamorphic framing'],
  [/\bCINEMASCOPE_239\s+format\b/gi, '16:9 widescreen anamorphic framing'],
  [/\bCINEMASCOPE_239\b/gi, '16:9 widescreen anamorphic framing'],
  [/\bsuppressed tactical rifles?\b/gi, 'sleek matte-black investigative field instrument'],
  [/\btactical rifles?\b/gi, 'sleek matte-black investigative field instrument'],
  [/\bassault rifles?\b/gi, 'sleek matte-black investigative field instrument'],
  [/\brifles?\b/gi, 'sleek matte-black investigative field instrument'],
  [/\bfirearms?\b/gi, 'sleek matte-black investigative field instrument'],
  [/\bpistols?\b/gi, 'compact metallic signaling device'],
  [/\bguns?\b/gi, 'compact metallic signaling device'],
  [/\bweapons?\b/gi, 'specialized metallic prop instrument'],
  [/\bbunkers?\b/gi, 'reinforced subterranean stone chamber'],
  [/\bbloody\b/gi, 'crimson-stained'],
  [/\bblood\b/gi, 'crimson theatrical stain'],
  [/\bexplosions?\b/gi, 'dramatic burst of golden sparks and dust'],
  [/\bdead bodies\b/gi, 'motionless silhouettes'],
  [/\bdead body\b/gi, 'motionless silhouette'],
  [/\bcorpses?\b/gi, 'motionless silhouette'],
  [/\bkill(?:ing|ed|s)?\b/gi, 'dramatic confrontation'],
  [/\bmurder(?:ing|ed|s)?\b/gi, 'high-stakes mystery'],
  [/\bshoot(?:ing|s)?\b/gi, 'rapidly gesturing'],
];

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildVisualArchetype(char: SanitizerCharacterInput): string {
  const traits = (char.promptTags || '').trim();
  const role = (char.role || '').trim();
  if (traits) {
    return `A fictional character: ${traits}`;
  }
  if (role) {
    return `A fictional character: ${role.toLowerCase()} figure`;
  }
  return 'A fictional character: expressive cinematic protagonist';
}

/**
 * Replaces real character names, quoted nicknames, distinctive name tokens, and
 * high-false-positive trigger words with policy-safe visual descriptions while
 * tracking every replacement for diff preview.
 */
export function sanitizeVisualPromptForSafety(
  prompt: string,
  characters: SanitizerCharacterInput[] = [],
): PromptSanitizationResult {
  if (!prompt) {
    return { sanitizedPrompt: '', replacements: [] };
  }

  let output = prompt;
  const replacements: PromptReplacement[] = [];
  const seen = new Set<string>();

  const recordReplacement = (original: string, replacement: string) => {
    const key = `${original}=>${replacement}`;
    if (!seen.has(key)) {
      seen.add(key);
      replacements.push({ original, replacement });
    }
  };

  for (const char of characters) {
    const rawName = (char.name || '').trim();
    if (!rawName) continue;

    const archetype = buildVisualArchetype(char);
    const shortArchetype = (char.promptTags || char.role || 'fictional figure').trim();

    // 1. Replace quoted nicknames e.g. "The Scribe"
    const quotedNickMatches = rawName.match(/"([^"]+)"|'([^']+)'/g) || [];
    const nicknames = quotedNickMatches.map((m) => m.slice(1, -1).trim()).filter(Boolean);

    // 2. Replace full name first (longest match)
    const fullPattern = new RegExp(`(?<!\\w)${escapeRegex(rawName)}(?!\\w)`, 'gi');
    if (fullPattern.test(output)) {
      output = output.replace(fullPattern, (match) => {
        recordReplacement(match, archetype);
        return archetype;
      });
    }

    // 3. Replace quoted & unquoted nicknames
    for (const nick of nicknames) {
      for (const variant of [`"${nick}"`, `'${nick}'`, nick]) {
        if (variant.length < 3) continue;
        const nickPattern = new RegExp(`\\b${escapeRegex(variant)}\\b`, 'gi');
        if (nickPattern.test(output)) {
          output = output.replace(nickPattern, (match) => {
            recordReplacement(match, shortArchetype);
            return shortArchetype;
          });
        }
      }
    }

    // 4. Replace distinctive individual name tokens (ignoring common English stopwords)
    const strippedName = rawName.replace(/"[^"]+"|'[^']+'/g, ' ');
    const tokens = strippedName
      .split(/[\s,.-]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 3 && !STOPWORDS.has(t.toLowerCase()));

    for (const token of tokens) {
      const tokenPattern = new RegExp(`\\b${escapeRegex(token)}(?:'s)?\\b`, 'gi');
      if (tokenPattern.test(output)) {
        output = output.replace(tokenPattern, (match) => {
          recordReplacement(match, shortArchetype);
          return shortArchetype;
        });
      }
    }
  }

  // 5. Soften high-false-positive trigger terms into policy-safe visual descriptions
  for (const [pattern, safeDesc] of TRIGGER_EUPHEMISMS) {
    if (pattern.test(output)) {
      pattern.lastIndex = 0;
      output = output.replace(pattern, (match) => {
        recordReplacement(match, safeDesc);
        return safeDesc;
      });
    }
  }

  return {
    sanitizedPrompt: output.replace(/\s{2,}/g, ' ').replace(/ \n/g, '\n').trim(),
    replacements,
  };
}
