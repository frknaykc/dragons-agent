import { sessionTitleMode, validateSessionTitleChange } from "./chat-presentation-contracts.js";
import { redactStoredText } from "./runtime-redaction.js";
import type { DragonsSession, SessionMessage } from "./session-store.js";

const MAX_SAMPLE_ROWS = 4;
const MAX_SAMPLE_CHARACTERS = 8_000;
const MAX_TITLE_WORDS = 8;
const MAX_TITLE_CHARACTERS = 100;
type TitleRow = Pick<SessionMessage, "role" | "content">;
const UNSAFE_CONTROLS = /[\p{C}]/u;
// Supplemental conservative exclusions: title extraction is not a secret classifier.
// Opaque tokens, credential assignments and URLs are never useful navigation labels.
const SENSITIVE = /(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+|\b[a-f\d]{24,}\b|\b[A-Za-z\d+/_=-]{32,}\b|\b(?:AIza[\w-]{12,}|gh[pousr]_[\w-]{12,}|github_pat_[\w-]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b|\b(?:password|passwd|secret|token|api[_ -]?key|credential|authorization|cookie|parola|şifre|sifre|anahtar)\s*(?:[:=]|is\b|şu\b|bu\b)|-----BEGIN)/iu;
const FILLER = /^(?:(?:hello|hi|hey|merhaba|selam|please|lütfen|lutfen|thanks|thank you|teşekkürler|tesekkurler)[\s,!.:;-]+|(?:can|could|would) you\s+|(?:help me|i want to|i need to|i would like to|bana|bununla ilgili)\s+|(?:explain|describe|discuss|tell me about)\s+)/iu;
const GENERIC = new Set(["hello", "hi", "hey", "merhaba", "selam", "thanks", "thank", "you", "me", "i", "can", "could", "how", "are", "teşekkürler", "tesekkurler", "please", "lütfen", "lutfen", "help", "yardım", "yardim", "eder", "misin", "mısın", "continue", "devam", "et", "ok", "okay", "tamam", "yes", "no", "evet", "hayır", "hayir", "done", "sure", "olur", "test", "this", "that", "it", "bunu", "şunu", "sunu", "açıkla", "acikla", "anlat", "yap", "fix", "explain"]);
const GREETING = /^(?:how are you|what can you do|good morning|good evening|nasılsın|nasilsin|naber|günaydın|gunaydin|iyi akşamlar|neler yapabilirsin)[.!?\s]*$/iu;
const isGeneric = (word: string): boolean => GENERIC.has(word.toLowerCase()) || GENERIC.has(word.toLocaleLowerCase("tr"));

/** Complete bounded text is checked before any clipping, including manual projection. */
export function isSafeSessionTitle(title: string): boolean {
  if (!title || title.length > MAX_TITLE_CHARACTERS || title.trim() !== title || /[\p{C}]/u.test(title)
    || SENSITIVE.test(title) || redactStoredText(title) !== title) return false;
  try { validateSessionTitleChange({ mode: "manual", title }); return true; } catch { return false; }
}

function topic(text: string): string | undefined {
  if (UNSAFE_CONTROLS.test(text.replace(/[\n\r\t]/gu, "")) || SENSITIVE.test(text) || redactStoredText(text) !== text) return undefined;
  // Discard fenced blocks, including unfinished fences, before considering prose.
  let fence: string | undefined;
  for (const line of text.split(/\r?\n/u)) {
    const marker = /^\s*(`{3,}|~{3,})/u.exec(line)?.[1];
    if (marker) { if (!fence) fence = marker[0]; else if (marker[0] === fence) fence = undefined; continue; }
    if (fence || /^\s{4}|^\t/u.test(line)) continue;
    // Fail closed on code/HTML/paths, rather than turning syntax into a topic.
    if (/[{}=<>\\/;]|^\s*(?:const|let|var|function|import|export|return|class|def|print)\b|\b[\w.]+\s*\([^)]*\)/u.test(line)
      || /^\s*(?:\$|(?:npm|pnpm|yarn|git|curl|node|python|bash|sh)\s|SELECT\s|INSERT\s+INTO\s|DELETE\s+FROM\s)/u.test(line)) continue;
    let phrase = line.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/u, "")
      .replace(/[*_`]/gu, "").trim();
    for (let i = 0; i < 8; i++) {
      const next = phrase.replace(FILLER, "").trim();
      if (next === phrase) break;
      phrase = next;
    }
    if (GREETING.test(phrase) || GREETING.test(phrase.toLocaleLowerCase("tr"))) continue;
    phrase = phrase.split(/[!?;:]|\.\s/u, 1)[0]!.replace(/[.,\s]+$/u, "")
      .replace(/\s+(?:please|lütfen|lutfen|açıkla|acikla|anlat|hakkında bilgi ver|konusunda yardımcı olur musun)$/iu, "");
    const words = phrase.match(/[\p{L}\p{N}]+(?:[.'’+-][\p{L}\p{N}]+)*/gu) ?? [];
    if (!words.some(word => /\p{L}/u.test(word) && !isGeneric(word))) continue;
    const selected: string[] = [];
    for (const word of words.slice(0, MAX_TITLE_WORDS)) {
      // Never cut a token (or a surrogate pair) into something apparently harmless.
      if (word.length > 40 || [...selected, word].join(" ").length > MAX_TITLE_CHARACTERS) break;
      selected.push(word);
    }
    if (!selected.some(word => /\p{L}/u.test(word) && !isGeneric(word))) continue;
    const title = selected.join(" ");
    if (isSafeSessionTitle(title)) return title;
  }
  return undefined;
}

/** At most four rows / 8,000 complete source units. No assistant-invented topic.
 * A user row must have a committed assistant partner; oversize rows are skipped,
 * never prefix-redacted. Generic, code-only and unsafe requests remain untitled. */
export function deriveSessionTitle(messages: readonly TitleRow[]): string | undefined {
  const sample = messages.slice(0, MAX_SAMPLE_ROWS);
  let remaining = MAX_SAMPLE_CHARACTERS;
  for (let index = 0; index < sample.length - 1; index++) {
    const user = sample[index]!;
    const assistant = sample[index + 1]!;
    if (user.role !== "user" || assistant.role !== "assistant") continue;
    const size = user.content.length + assistant.content.length;
    if (size > remaining) continue;
    remaining -= size;
    if (!assistant.content.trim()) continue;
    const title = topic(user.content);
    if (title) return title;
  }
  return undefined;
}

/** Called only inside the successful turn's atomic latest-session mutation.
 * The oldest exchange plus the new exchange bounds work even for long sessions.
 * An unhelpful greeting does not prevent a later committed turn earning a title. */
export function withCommittedSessionTitle(current: DragonsSession, exchange: readonly TitleRow[]): DragonsSession {
  const metadata = current.desktop;
  if (metadata?.title || sessionTitleMode(metadata?.title ?? "", metadata?.titleProvenance) === "manual") return current;
  const title = deriveSessionTitle([...current.messages.slice(0, 2), ...exchange.slice(0, 2)]);
  if (!title || !isSafeSessionTitle(title)) return current;
  return { ...current, desktop: { tags: [], ...metadata, title, titleProvenance: { kind: "auto", generatorVersion: 1 } } };
}

/** Read/list projection never migrates or writes legacy records. */
export function sessionDisplayTitle(session: DragonsSession): string {
  const stored = session.desktop?.title;
  if (stored) return isSafeSessionTitle(stored) ? stored : `Session ${session.id.slice(0, 8)}`;
  if (session.desktop?.titleProvenance?.kind !== "manual") {
    const title = deriveSessionTitle(session.messages);
    if (title) return title;
  }
  return `Session ${session.id.slice(0, 8)}`;
}
