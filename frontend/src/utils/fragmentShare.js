/**
 * Privacy-preserving URL fragment encoder/decoder for /client answer page.
 * Compresses questions with lightweight LZW + base64url; never hits any server.
 */

export const MAX_FRAGMENT_LENGTH = 2000;

function lzwCompress(input) {
  const dict = new Map();
  const data = Array.from(input);
  let phrase = data[0] || "";
  const out = [];
  let code = 256;

  if (!data.length) return [];

  for (let i = 1; i < data.length; i += 1) {
    const curr = data[i];
    const combined = phrase + curr;
    if (dict.has(combined)) {
      phrase = combined;
    } else {
      out.push(phrase.length > 1 ? dict.get(phrase) : phrase.codePointAt(0));
      dict.set(combined, code);
      code += 1;
      phrase = curr;
    }
  }
  out.push(phrase.length > 1 ? dict.get(phrase) : phrase.codePointAt(0));
  return out;
}

function lzwDecompress(codes) {
  if (!codes.length) return "";
  const dict = new Map();
  let currChar = String.fromCodePoint(codes[0]);
  let oldPhrase = currChar;
  const out = [currChar];
  let code = 256;

  for (let i = 1; i < codes.length; i += 1) {
    const currCode = codes[i];
    let phrase;
    if (currCode < 256) {
      phrase = String.fromCodePoint(currCode);
    } else if (dict.has(currCode)) {
      phrase = dict.get(currCode);
    } else if (currCode === code) {
      phrase = oldPhrase + currChar;
    } else {
      throw new Error("Corrupted compressed payload");
    }
    out.push(phrase);
    currChar = Array.from(phrase)[0];
    dict.set(code, oldPhrase + currChar);
    code += 1;
    oldPhrase = phrase;
  }
  return out.join("");
}

function codesToBase64Url(codes) {
  // Encode each 16-bit integer as 2 bytes (big-endian) when <= 65535, falling back to JSON UTF-8 if needed.
  if (codes.some((c) => c > 65535)) {
    throw new Error("Payload exceeds 16-bit dictionary");
  }
  const bytes = new Uint8Array(codes.length * 2);
  for (let i = 0; i < codes.length; i += 1) {
    bytes[i * 2] = (codes[i] >> 8) & 0xff;
    bytes[i * 2 + 1] = codes[i] & 0xff;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToCodes(b64url) {
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64url.length + 3) % 4);
  const binary = atob(padded);
  if (binary.length % 2 !== 0) {
    throw new Error("Invalid fragment byte length");
  }
  const codes = [];
  for (let i = 0; i < binary.length; i += 2) {
    codes.push((binary.charCodeAt(i) << 8) | binary.charCodeAt(i + 1));
  }
  return codes;
}

export function encodeQuestionsFragment(questions) {
  const compact = (questions || []).map((q) => ({
    i: q.id,
    t: q.text,
    c: Array.isArray(q.choices) ? q.choices.slice(0, 4) : [],
    p: q.priority || 2,
  }));

  if (compact.length === 0) {
    return { fragment: "", error: "No open questions selected to share." };
  }

  try {
    const json = JSON.stringify(compact);
    const utf8 = unescape(encodeURIComponent(json));
    const codes = lzwCompress(utf8);
    const encoded = "q=" + codesToBase64Url(codes);
    if (encoded.length > MAX_FRAGMENT_LENGTH) {
      return {
        fragment: "",
        error: `Too many questions to fit in a share link (${encoded.length}/${MAX_FRAGMENT_LENGTH} chars). Select fewer questions or copy the text message instead.`,
      };
    }
    return { fragment: encoded, error: "" };
  } catch {
    return {
      fragment: "",
      error: "Could not encode questions into a share link. Please copy the text message instead.",
    };
  }
}

export function decodeQuestionsFragment(hash) {
  const cleaned = (hash || "").replace(/^#/, "");
  if (!cleaned) {
    return { questions: [], error: "No questions were found in this link." };
  }
  if (cleaned.length > MAX_FRAGMENT_LENGTH + 200) {
    return { questions: [], error: "This share link is too long to decode safely." };
  }
  if (!cleaned.startsWith("q=")) {
    return { questions: [], error: "Invalid question link format." };
  }

  try {
    const payload = cleaned.slice(2);
    const codes = base64UrlToCodes(payload);
    const utf8 = lzwDecompress(codes);
    const json = decodeURIComponent(escape(utf8));
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) {
      throw new Error("Invalid shape");
    }
    const questions = parsed
      .filter((item) => item && typeof item.t === "string" && item.t.trim())
      .map((item, idx) => ({
        id: typeof item.i === "string" ? item.i : `q-${idx + 1}`,
        text: item.t.trim(),
        choices: Array.isArray(item.c)
          ? item.c.filter((c) => typeof c === "string" && c.trim()).slice(0, 4)
          : [],
        priority: [1, 2, 3].includes(item.p) ? item.p : 2,
      }));
    if (questions.length === 0) {
      return { questions: [], error: "This link does not contain any valid questions." };
    }
    return { questions, error: "" };
  } catch {
    return {
      questions: [],
      error: "Could not read questions from this link — it may be incomplete or corrupted.",
    };
  }
}
