import { useMemo } from "react";

/**
 * Find non-overlapping highlight ranges for verified Confirmed and Unclear quotes.
 */
function buildHighlightSegments(text, points, vagueTerms) {
  if (!text) return [{ text: "", kind: "plain" }];

  const candidates = [];

  for (const point of points || []) {
    if (point.source !== "request" || !point.quote) continue;
    if (point.label === "Confirmed") {
      candidates.push({ quote: point.quote, kind: "confirmed", title: point.point });
    } else if (point.label === "Unclear") {
      candidates.push({ quote: point.quote, kind: "unclear", title: point.point });
    }
  }

  for (const term of vagueTerms || []) {
    if (term.quote) {
      candidates.push({
        quote: term.quote,
        kind: "unclear",
        title: `Vague term "${term.term}": ${term.why}`,
      });
    }
  }

  // Prefer confirmed highlights first, then longer quotes so specific phrases win.
  candidates.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "confirmed" ? -1 : 1;
    return b.quote.length - a.quote.length;
  });

  const spans = [];
  const lowerText = text.toLowerCase();

  for (const item of candidates) {
    const needle = item.quote.trim();
    if (!needle) continue;

    // Try exact case-insensitive match first, then whitespace-flexible regex.
    let start = lowerText.indexOf(needle.toLowerCase());
    let end = start !== -1 ? start + needle.length : -1;

    if (start === -1) {
      const escaped = needle
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\s+/g, "\\s+");
      const match = new RegExp(escaped, "i").exec(text);
      if (match) {
        start = match.index;
        end = match.index + match[0].length;
      }
    }

    if (start === -1 || end <= start) continue;

    const overlaps = spans.some((s) => !(end <= s.start || start >= s.end));
    if (!overlaps) {
      spans.push({ start, end, kind: item.kind, title: item.title });
    }
  }

  spans.sort((a, b) => a.start - b.start);

  const segments = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      segments.push({ text: text.slice(cursor, span.start), kind: "plain" });
    }
    segments.push({
      text: text.slice(span.start, span.end),
      kind: span.kind,
      title: span.title,
    });
    cursor = span.end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), kind: "plain" });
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
