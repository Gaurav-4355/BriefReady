import { useMemo } from "react";

function findSpan(text, quote) {
  const needle = (quote || "").trim();
  if (!needle) return null;

  const lowerText = text.toLowerCase();
  const idx = lowerText.indexOf(needle.toLowerCase());
  if (idx !== -1) {
    return { start: idx, end: idx + needle.length };
  }

  // Fallback: match collapsed whitespace and straight/curly quote variants.
  const escaped = needle
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/['’\u2032]/g, "['’\\u2032]")
    .replace(/["“”\u2033]/g, '["“”\\u2033]')
    .replace(/\s+/g, "\\s+");
  const match = new RegExp(escaped, "i").exec(text);
  if (match) {
    return { start: match.index, end: match.index + match[0].length };
  }
  return null;
}

/**
 * Split text into non-overlapping segments, letting specific Unclear/vague
 * spans show inside broader Confirmed quotes so vague words stay visible.
 */
function buildHighlightSegments(text, points, vagueTerms) {
  if (!text) return [{ text: "", kind: "plain" }];

  const confirmedSpans = [];
  const unclearSpans = [];

  for (const point of points || []) {
    if (point.source !== "request" || !point.quote) continue;
    const span = findSpan(text, point.quote);
    if (!span) continue;
    if (point.label === "Confirmed") {
      confirmedSpans.push({ ...span, kind: "confirmed", title: point.point });
    } else if (point.label === "Unclear") {
      unclearSpans.push({ ...span, kind: "unclear", title: point.point });
    }
  }

  for (const term of vagueTerms || []) {
    if (!term.quote) continue;
    const span = findSpan(text, term.quote);
    if (span) {
      unclearSpans.push({
        ...span,
        kind: "unclear",
        title: `Vague term "${term.term}": ${term.why}`,
      });
    }
  }

  // Paint character-level priority: Unclear (amber) takes precedence over broad Confirmed (green)
  // so vague phrases inside a confirmed sentence remain clearly visible.
  const charMeta = new Array(text.length).fill(null);

  for (const span of confirmedSpans) {
    for (let i = span.start; i < span.end; i += 1) {
      charMeta[i] = { kind: "confirmed", title: span.title };
    }
  }
  for (const span of unclearSpans) {
    for (let i = span.start; i < span.end; i += 1) {
      charMeta[i] = { kind: "unclear", title: span.title };
    }
  }

  const segments = [];
  let start = 0;
  while (start < text.length) {
    const meta = charMeta[start];
    let end = start + 1;
    while (
      end < text.length &&
      charMeta[end]?.kind === meta?.kind &&
      charMeta[end]?.title === meta?.title
    ) {
      end += 1;
    }
    segments.push({
      text: text.slice(start, end),
      kind: meta ? meta.kind : "plain",
      title: meta?.title || "",
    });
    start = end;
  }

  return segments;
}

export default function HighlightedRequest({ requestText, points, vagueTerms }) {
  const segments = useMemo(
    () => buildHighlightSegments(requestText, points, vagueTerms),
    [requestText, points, vagueTerms]
  );

  return (
    <div className="highlight-box" aria-label="Original request with verified highlights">
      <div className="legend" aria-label="Highlight legend">
        <span className="legend-item">
          <span className="legend-swatch swatch-confirmed" aria-hidden="true" />
          Confirmed quote
        </span>
        <span className="legend-item">
          <span className="legend-swatch swatch-unclear" aria-hidden="true" />
          Unclear / vague wording
        </span>
      </div>
      <p className="highlighted-text">
        {segments.map((seg, idx) => {
          if (seg.kind === "confirmed") {
            return (
              <mark key={idx} className="hl-confirmed" title={seg.title}>
                {seg.text}
              </mark>
            );
          }
          if (seg.kind === "unclear") {
            return (
              <mark key={idx} className="hl-unclear" title={seg.title}>
                {seg.text}
              </mark>
            );
          }
          return <span key={idx}>{seg.text}</span>;
        })}
      </p>
    </div>
  );
}
