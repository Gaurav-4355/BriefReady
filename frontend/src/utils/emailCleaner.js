/**
 * Client-side email and chat thread cleaner.
 * Strips signatures, "On ... wrote:" quoted replies, and mobile footers while
 * returning removed lines so the user can inspect or undo before analysis.
 */

const MOBILE_FOOTER_RE =
  /^(?:sent from my (?:iphone|ipad|android|phone|mobile|samsung|pixel|galaxy)|sent from outlook|get outlook for (?:ios|android))/i;

const SIGNATURE_START_RE =
  /^(?:--\s*$|best regards,?|kind regards,?|warm regards,?|regards,?|thanks\s*(?:&|and)\s*regards,?|sincerely,?|cheers,?)\s*$/i;

const QUOTED_HEADER_RE = /^on .+ wrote:\s*$/i;
const QUOTED_LINE_RE = /^\s*>+/;
const CHAT_PREFIX_RE = /^\[\d{1,2}\/\d{1,2}\/\d{2,4},\s*\d{1,2}:\d{2}(?:\s*[AP]M)?\]\s*[^:]{1,40}:\s*/i;

export function cleanEmailOrChat(rawText) {
  if (!rawText || !rawText.trim()) {
    return { cleanedText: rawText || "", removedLines: [], wasCleaned: false };
  }

  const lines = rawText.split(/\r?\n/);
  const kept = [];
  const removed = [];
  let skippingRest = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (skippingRest) {
      removed.push(line);
      continue;
    }

    if (QUOTED_HEADER_RE.test(trimmed)) {
      skippingRest = true;
      removed.push(line);
      continue;
    }

    if (QUOTED_LINE_RE.test(line)) {
      removed.push(line);
      continue;
    }

    if (MOBILE_FOOTER_RE.test(trimmed)) {
      removed.push(line);
      continue;
    }

    // Only treat signature starters as a cutoff if they appear after meaningful body text
    if (SIGNATURE_START_RE.test(trimmed) && kept.some((k) => k.trim().length > 0)) {
      skippingRest = true;
      removed.push(line);
      continue;
    }

    if (CHAT_PREFIX_RE.test(line)) {
      const stripped = line.replace(CHAT_PREFIX_RE, "");
      kept.push(stripped);
      if (stripped !== line) {
        removed.push(line.slice(0, line.length - stripped.length).trim());
      }
      continue;
    }

    kept.push(line);
  }

  const cleanedText = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const nonEmptyRemoved = removed.filter((l) => l.trim().length > 0);
  const wasCleaned = nonEmptyRemoved.length > 0 && cleanedText !== rawText.trim();

  return {
    cleanedText: wasCleaned ? cleanedText : rawText,
    removedLines: wasCleaned ? nonEmptyRemoved : [],
    wasCleaned,
  };
}
