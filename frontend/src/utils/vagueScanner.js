/**
 * Deterministic client-side vague-word scanner (no API calls, works offline).
 * Mirrors backend/app/vague_words.py.
 */

export const VAGUE_WORD_RULES = [
  ["user-friendly", "What specific usability goals or user flows matter most?"],
  ["user friendly", "What specific usability goals or user flows matter most?"],
  ["high quality", "What quality standard, benchmark, or reference examples define this?"],
  ["mobile-friendly", "Which screen sizes or mobile browsers must be supported?"],
  ["mobile friendly", "Which screen sizes or mobile browsers must be supported?"],
  ["something like", "Which exact features or style elements from that reference do you want?"],
  ["asap", "What exact calendar date or time window do you need this delivered by?"],
  ["quickly", "What exact target launch date or turnaround timeline do you expect?"],
  ["soon", "What exact target date or week counts as on time?"],
  ["fast", "Are you referring to delivery timeline or page load speed, and what is the target?"],
  ["modern", "Which 2-3 reference websites or visual styles match what 'modern' means to you?"],
  ["simple", "Which pages or features are included vs. intentionally left out?"],
  ["clean", "Do you mean minimal layout, specific colors, or lots of whitespace?"],
  ["minimal", "Which elements should stay on screen and what examples match your taste?"],
  ["minimalist", "Which elements should stay on screen and what examples match your taste?"],
  ["professional", "What tone, brand guidelines, or industry examples feel professional to you?"],
  ["nice", "What visual style, layout, or reference sites match what you have in mind?"],
  ["sleek", "Can you share 1-2 visual examples that feel sleek for your brand?"],
  ["intuitive", "Which primary user actions should require zero explanation?"],
  ["affordable", "What specific budget range are you targeting?"],
  ["cheap", "What maximum budget range are you working within?"],
  ["flexible", "What are the acceptable upper and lower bounds for scope, timeline, or budget?"],
  ["etc", "What exact remaining items belong in that list?"],
];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function scanVagueWords(text) {
  if (!text || !text.trim()) return [];

  const matches = [];
  const occupied = [];

  for (const [term, why] of VAGUE_WORD_RULES) {
    const regex = new RegExp(`(?<!\\w)${escapeRegex(term)}(?!\\w)`, "gi");
    let match;
    while ((match = regex.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      const overlaps = occupied.some(([s, e]) => !(end <= s || start >= e));
      if (!overlaps) {
        occupied.push([start, end]);
        matches.push({
          term,
          quote: text.slice(start, end),
          why,
          start,
          end,
        });
      }
    }
  }

  matches.sort((a, b) => a.start - b.start);
  return matches;
}

export function buildVaguePreviewSegments(text, matches) {
  if (!text) return [];
  const segments = [];
  let cursor = 0;

  for (const m of matches) {
    if (m.start > cursor) {
      segments.push({ text: text.slice(cursor, m.start), vague: false });
    }
    segments.push({
      text: text.slice(m.start, m.end),
      vague: true,
      title: m.why,
    });
    cursor = m.end;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), vague: false });
  }
  return segments;
}
