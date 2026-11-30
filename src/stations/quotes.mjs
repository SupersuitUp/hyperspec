// Station "quotes" (hyperspec 0.6). Every double-quoted span in the draft of 4 or
// more words must appear in a `quote` or `story` segment of a marked material; a quote the draft
// attributes to someone by name must appear in a `quote` segment whose speaker is that someone.
// Pure and deterministic: no model call, no judgment about what counts as quoting, just the closed
// rules below.
//
// What counts as a quoted span: text between a pair of straight double quotes ("...") or a pair of
// curly ones (U+201C ... U+201D), paired left to right WITHIN one paragraph, so a stray quote mark
// can never pair with one in a later paragraph and swallow everything between. Fenced code and
// inline code are masked first (util.mjs's maskCode): a quote inside example syntax is not the
// writer quoting anyone. A span is checked only when it holds 4 or more words (dna.mjs's wordsOf,
// the one word definition every station shares); shorter spans are scare quotes and titles as
// often as they are quotations.
//
// Matching: both sides are normalized the same way (curly quotes and apostrophes to straight,
// whitespace runs to one space, ends trimmed; case is kept, so a changed capital is a changed
// quote). The span also drops trailing commas and periods before matching, because typographic
// convention puts a sentence's own comma or period inside the closing quote ("...at a time," he
// said) whether or not the speaker's sentence ended there. The normalized span must then appear as
// a substring of some quote or story segment's text, in any marked material of the spec.
//
// Attribution: a speaker is any `speaker` value on a quote segment. It is named in the draft
// when the sentence that holds the quote contains, case-insensitively and as whole
// words, EITHER the full value (split on anything that is not a letter, digit or apostrophe, so the
// slug "maria-lopez" reads as "maria lopez", its words joined in the draft by whitespace, hyphens or
// underscores) OR the value's first word alone ("Maria said" names maria-lopez; "Mariana" does not).
// The first word alone counts only when it has 2 or more letters and is not one of dna.mjs's
// STOPWORDS: a speaker recorded as "the manager interviewed" would otherwise be named by every
// sentence holding "the". Such a speaker is still named by its full value. The sentence is read
// with the quote itself blanked out (a name inside the quoted words is what was said, not who said it). A named speaker
// means the span must be in a quote segment with that speaker; matching only some other speaker's
// quote, or only a story, is `station-quotes-misattributed`. With no speaker named, any quote or
// story segment is enough. Sentences come from splitSegments(text, { by: "sentence" }), and every
// sentence the span overlaps is read, so a curly quote the splitter cuts in two still keeps its
// attribution.
//
// Example phrasings (hyperspec 0.9). A primer shows the reader what to type or say: "write the
// update for Dana" is an example, not a quotation, and no material holds it. writing.quotes.examples
// says which quoted spans are examples. `true` makes every span whose sentence names no known
// speaker an example: it passes unmatched, and a quotation that names its speaker is still held to
// the materials. A list names the example phrasings themselves, compared the way a span is matched,
// so every other span is still checked. The list is the stricter choice: under `true`, an invented
// quotation that names no one passes too.

import { splitSegments } from "../segments.mjs";
import { STOPWORDS, wordsOf } from "../dna.mjs";
import { str } from "../placeholder.mjs";
import { lineAt, maskCode, markedSegments, truncate } from "./util.mjs";

export const name = "quotes";

const QUOTE_RE = /"([^"]*)"|“([^“”]*)”/g;
const WORD_CLASS = "\\p{L}\\p{N}'’";

function normalize(text) {
  return String(text)
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

// What a quoted span is matched on: normalized, then trailing commas and periods dropped.
// Typographic convention puts the writer's own comma or period inside the closing quote
// ("...at a time," he said) whether or not the speaker's sentence ended there, so keeping them
// would fail nearly every quotation used mid-sentence. "?" and "!" are kept: adding either changes
// what was said.
const matchKey = (inner) => normalize(inner).replace(/[.,]+$/, "").trim();

// Every quoted span in `text`, as { start, end, inner, para }: start/end bound the whole span
// including its quote marks, inner is the text between them, para is { start, end } of the
// paragraph holding it. Paired per paragraph (see the header). Also how the attribution judge
// (src/judges/attribution.mjs) finds a draft's dialogue lines.
export function quotedSpans(text) {
  const spans = [];
  for (const para of splitSegments(text, { by: "paragraph" })) {
    QUOTE_RE.lastIndex = 0;
    let m;
    while ((m = QUOTE_RE.exec(para.text))) {
      spans.push({ start: para.start + m.index, end: para.start + m.index + m[0].length, inner: m[1] ?? m[2] ?? "", para: { start: para.start, end: para.end } });
    }
  }
  return spans;
}

// The spec's example setting: { all: true } for `examples: true`, { phrases } (a Set of match keys)
// for a list, or null when the spec declares none, or `false`.
export function examplesOf(spec) {
  const raw = spec?.data?.writing?.quotes?.examples;
  if (str(raw) === "true") return { all: true };
  if (Array.isArray(raw)) {
    const phrases = new Set(raw.map(str).filter(Boolean).map(matchKey).filter(Boolean));
    return phrases.size ? { phrases } : null;
  }
  return null;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const STOPWORD_SET = new Set(STOPWORDS);

// Whether a speaker's first word may name the speaker on its own: 2 or more letters, and not a
// stopword (compared lowercased, apostrophes as written).
function firstWordNames(word) {
  const letters = word.match(/\p{L}/gu)?.length ?? 0;
  return letters >= 2 && !STOPWORD_SET.has(word.toLowerCase());
}

// A speaker value as a whole-word, case-insensitive pattern matching its full words, or its first
// word alone when firstWordNames allows it; null when it has no words at all.
export function speakerPattern(value) {
  const words = value.split(new RegExp(`[^${WORD_CLASS}]+`, "u")).filter(Boolean);
  if (!words.length) return null;
  const full = words.map(escapeRe).join("[\\s_-]+");
  const alts = firstWordNames(words[0]) && words.length > 1 ? `${full}|${escapeRe(words[0])}` : full;
  return new RegExp(`(?<![${WORD_CLASS}])(?:${alts})(?![${WORD_CLASS}])`, "iu");
}

// The text of every sentence the span overlaps, with the span itself blanked out.
//
// A quote that ends on its own terminal punctuation, followed by a space and a capital, ends its
// sentence for ATTRIBUTION: `Maya says what she wants: "Show me every job." Pluma builds a small
// tracker.` read "Pluma" as the speaker, because the sentence splitter never breaks after a closing
// quote (hyperspec#4). The splitter is left alone on purpose: it also cuts materials into marked
// segments, and moving its boundaries would make every marking on such a material stale. So only
// the context after the span stops there.
function attributionContext(text, sentences, span) {
  const over = sentences.filter((s) => s.start < span.end && s.end > span.start);
  const from = over.length ? Math.min(span.start, over[0].start) : span.start;
  let to = over.length ? Math.max(span.end, over[over.length - 1].end) : span.end;
  if (/[.?!]$/.test(span.inner.trimEnd()) && /^\s+\p{Lu}/u.test(text.slice(span.end, to))) to = span.end;
  return `${text.slice(from, span.start)} ${text.slice(span.end, to)}`;
}

export function run(spec, draft, ctx) {
  // Fiction: a character's line is invented, not quoted from a material, so holding dialogue to
  // the marked quotes would fail every story that uses quotation marks. The character stations of a
  // later release check dialogue against each character's golden and rejected lines instead.
  if (str(spec?.data?.fiction) === "true") {
    return { station: name, status: "skip", findings: [], reason: "fiction dialogue is checked by the character stations in a later release" };
  }
  const text = maskCode(draft.text);
  const spans = quotedSpans(text).filter((s) => wordsOf(s.inner).length >= 4);
  if (!spans.length) return { station: name, status: "pass", findings: [] };

  // Every quote and story segment across every marked material, normalized once. A speaker's key
  // is its value lowercased; shownSpeaker keeps the first spelling the material wrote, for findings.
  const sources = [];
  const shownSpeaker = new Map();
  for (const { segments } of markedSegments(spec, ctx)) {
    for (const seg of segments) {
      if ((seg.label !== "quote" && seg.label !== "story") || typeof seg.text !== "string") continue;
      const speaker = seg.label === "quote" && typeof seg.speaker === "string" ? seg.speaker.trim() : "";
      const key = speaker.toLowerCase();
      if (key && !shownSpeaker.has(key)) shownSpeaker.set(key, speaker);
      sources.push({ label: seg.label, speaker: key, norm: normalize(seg.text) });
    }
  }
  const speakers = [...shownSpeaker.keys()]
    .map((key) => ({ key, re: speakerPattern(key) }))
    .filter((sp) => sp.re);

  const sentences = splitSegments(text, { by: "sentence" });
  const examples = examplesOf(spec);
  const findings = [];
  for (const span of spans) {
    const key = matchKey(span.inner);
    if (!key) continue;
    if (examples?.phrases?.has(key)) continue;
    const shown = truncate(span.inner.replace(/\s+/g, " "), 80);
    const line = lineAt(draft.text, span.start);
    const hits = sources.filter((s) => s.norm.includes(key));
    const around = attributionContext(text, sentences, span);
    const named = speakers.filter((sp) => sp.re.test(around)).map((sp) => sp.key);
    // examples: true reads a span that names no known speaker as an example phrasing.
    if (examples?.all && !named.length) continue;
    if (!hits.length) {
      findings.push({
        station: name,
        id: "station-quotes-unmatched",
        severity: "fail",
        line,
        message: `quoted span "${shown}" does not appear in any quote or story segment of a marked material`,
        fix: "Quote the material verbatim, or drop the quotation marks and paraphrase.",
      });
      continue;
    }
    if (named.length && !hits.some((h) => h.label === "quote" && named.includes(h.speaker))) {
      const who = named.map((k) => shownSpeaker.get(k) ?? k).join(", ");
      findings.push({
        station: name,
        id: "station-quotes-misattributed",
        severity: "fail",
        line,
        message: `quoted span "${shown}" is attributed to ${who} in its sentence, but no quote segment by ${who} contains it`,
        fix: `Attribute the quote to whoever the material records saying it, or quote what ${who} actually said.`,
      });
    }
  }

  return { station: name, status: findings.length ? "fail" : "pass", findings };
}
