/**
 * Deterministic client-message composer built strictly from verified questions.
 * Checks that every selected question is present and no extra numbers, dates,
 * or prices were injected by templates.
 */

const OPENERS = {
  English: {
    friendly: "Hi! Thanks for sharing your project idea. Before I send a plan, could you confirm these quick points?",
    formal: "Hello, thank you for your project inquiry. Please clarify the following items so I can prepare an accurate brief:",
    short: "Quick questions to finalize your brief:",
  },
  Hinglish: {
    friendly: "Hi! Project details ke liye thanks. Final brief banane se pehle bas ye quick points confirm kar dijiye:",
    formal: "Namaste, project inquiry ke liye dhanyavaad. Sahi brief prepare karne ke liye kripya in points ko confirm karein:",
    short: "Brief finalize karne ke liye quick questions:",
  },
  Hindi: {
    friendly: "नमस्ते! प्रोजेक्ट की जानकारी साझा करने के लिए धन्यवाद। ब्रीफ फाइनल करने से पहले कृपया इन बिंदुओं की पुष्टि करें:",
    formal: "नमस्ते, आपके प्रोजेक्ट संदेश के लिए धन्यवाद। सटीक ब्रीफ तैयार करने हेतु कृपया निम्नलिखित प्रश्नों का उत्तर दें:",
    short: "ब्रीफ पूरा करने के लिए संक्षिप्त प्रश्न:",
  },
};

const CLOSERS = {
  English: {
    friendly: "Feel free to reply with short answers or numbers. Thanks!",
    formal: "Thank you for your time. I look forward to your response.",
    short: "Please reply with your answers.",
  },
  Hinglish: {
    friendly: "Bas number ke saath short reply bhej dijiye. Thanks!",
    formal: "Aapke uttar ki prateeksha rahegi. Dhanyavaad.",
    short: "Kripya short reply bhejein.",
  },
  Hindi: {
    friendly: "कृपया क्रमांक के साथ संक्षिप्त उत्तर भेज दें। धन्यवाद!",
    formal: "आपके उत्तर की प्रतीक्षा रहेगी। धन्यवाद।",
    short: "कृपया उत्तर साझा करें।",
  },
};

function extractFactMarkers(text) {
  return (text.match(/(?:[$€£¥₹]\s*\d[\d,]*|\b\d+(?:[.,/:-]\d+)*\b)/g) || []).map((t) =>
    t.trim()
  );
}

export function verifyComposedMessage(message, selectedQuestions) {
  if (!message || !selectedQuestions?.length) return false;
  for (const q of selectedQuestions) {
    if (!message.includes(q.text)) return false;
  }

  // Strip numbered list prefixes ("1. ", "2. ") before checking for injected numbers/prices.
  const withoutPrefixes = message.replace(/^\d+\.\s+/gm, "");
  const allowedMarkers = new Set(
    selectedQuestions.flatMap((q) => extractFactMarkers(q.text))
  );
  const foundMarkers = extractFactMarkers(withoutPrefixes);
  return foundMarkers.every((token) => allowedMarkers.has(token));
}

export function composeClientMessage(selectedQuestions, tone = "friendly", language = "English") {
  const valid = (selectedQuestions || []).filter((q) => q?.text?.trim());
  if (valid.length === 0) {
    return { message: "", verified: true };
  }

  const langKey = OPENERS[language] ? language : "English";
  const toneKey = OPENERS[langKey][tone] ? tone : "friendly";

  const lines = [
    OPENERS[langKey][toneKey],
    "",
    ...valid.map((q, idx) => `${idx + 1}. ${q.text.trim()}`),
    "",
    CLOSERS[langKey][toneKey],
  ];
  const candidate = lines.join("\n");

  if (verifyComposedMessage(candidate, valid)) {
    return { message: candidate, verified: true };
  }

  // Safe deterministic fallback: plain question list only.
  return {
    message: valid.map((q, idx) => `${idx + 1}. ${q.text.trim()}`).join("\n"),
    verified: false,
  };
}
