const CREDENTIAL_KEYS = new Set([
  "api_key", "api-key", "apikey", "access_token", "access-token", "accesstoken",
  "refresh_token", "refresh-token", "refreshtoken", "token", "password", "secret",
  "credential", "authorization", "auth",
  "id_token", "id-token", "idtoken", "cookie", "set-cookie", "set_cookie", "setcookie",
]);
const textDelimiter = /[\s"'`:=,{}\[\]&?]/;
const valueDelimiter = /[\s"'`,{}\[\]&]/;
const MAX_PENDING_TEXT = 8_192;
const COMPLETE_CREDENTIAL = /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)|\b(?:gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})\b/g;

/** Complete documents at persistence/IPC boundaries, not streaming chunks. */
export function redactStoredText(value: string): string {
  const sanitized = value.replace(COMPLETE_CREDENTIAL, "[REDACTED]");
  const redactor = new RuntimeTextRedactor();
  return redactor.push(sanitized) + redactor.finish();
}

/** Original UTF-8 bytes removed, not net output shrinkage. Inserted markers have no
 * source bytes, even if the lexical pass redacts them again. No raw spans escape. */
export function redactStoredTextWithAccounting(value: string): { text: string; removedBytes: number } {
  const synthetic: Array<[number, number]> = []; let delta = 0;
  const sanitized = value.replace(COMPLETE_CREDENTIAL, (match: string, offset: number) => {
    const start = offset + delta; synthetic.push([start, start + 10]);
    delta += 10 - match.length; return "[REDACTED]";
  });
  let retained = 0; let range = 0;
  const redactor = new RuntimeTextRedactor((start, end) => {
    while (range < synthetic.length && synthetic[range]![1] <= start) range++;
    let cursor = start;
    for (let i = range; i < synthetic.length && synthetic[i]![0] < end; i++) {
      const [left, right] = synthetic[i]!;
      if (left > cursor) retained += Buffer.byteLength(sanitized.slice(cursor, Math.min(left, end)));
      cursor = Math.max(cursor, Math.min(right, end));
    }
    if (cursor < end) retained += Buffer.byteLength(sanitized.slice(cursor, end));
  });
  const text = redactor.push(sanitized) + redactor.finish();
  return { text, removedBytes: Buffer.byteLength(value) - retained };
}

/** Incremental lexical redaction: incomplete keys and values never cross the public boundary. */
export class RuntimeTextRedactor {
  private position = 0;
  private wordStart = 0;
  /** Numeric ranges of verbatim retained input only; replacement text is excluded. */
  constructor(private readonly onRetained?: (start: number, end: number) => void) {}
  private retain(start: number, length: number): void { if (length) this.onRetained?.(start, start + length); }
  private mode: "text" | "key" | "start" | "value" | "quoted" | "line" = "text";
  private word = "";
  private pendingKey = "";
  private oversizedWord = false;
  private quote = "";
  private escaped = false;
  private valuePrefix = "";
  private cookieValue = false;

  push(chunk: string): string {
    let output = "";
    const flushWord = (): void => {
      const lower = this.word.toLowerCase();
      if (this.oversizedWord) output += "[runtime text token truncated]";
      else if (CREDENTIAL_KEYS.has(lower)) {
        this.cookieValue = /^(?:cookie|set[-_]?cookie)$/.test(lower);
        this.pendingKey = this.word;
        this.mode = "key";
      } else if (lower === "bearer" || lower === "basic") {
        this.retain(this.wordStart, this.word.length);
        output += this.word;
        this.cookieValue = false;
        this.mode = "start";
      } else if (/^(?:sk|rk)-/i.test(this.word)) output += "[REDACTED]";
      else { this.retain(this.wordStart, this.word.length); output += this.word; }
      this.word = "";
      this.oversizedWord = false;
    };
    for (const character of chunk) {
      const position = this.position; this.position += character.length;
      if (this.mode === "text") {
        if (!textDelimiter.test(character)) {
          if (!this.word.length) this.wordStart = position;
          if (this.word.length < MAX_PENDING_TEXT) this.word += character;
          else this.oversizedWord = true;
          continue;
        }
        flushWord();
      }
      if (this.mode === "key") {
        if (/[\s"'`]/.test(character)) {
          // Keep enough syntax for presentation without retaining unlimited whitespace.
          if (this.pendingKey.length < MAX_PENDING_TEXT) this.pendingKey += character;
          continue;
        }
        this.retain(this.wordStart, this.pendingKey.length); output += this.pendingKey;
        this.pendingKey = "";
        this.mode = character === ":" || character === "=" ? "start" : "text";
        if (this.mode === "start") { this.retain(position, character.length); output += character; continue; }
      }
      if (this.mode === "start") {
        if (/\s/.test(character)) { this.retain(position, character.length); output += character; continue; }
        output += "[REDACTED]";
        if (/["'`]/.test(character)) {
          this.quote = character;
          this.escaped = false;
          this.mode = "quoted";
        } else {
          // Unquoted Cookie/Set-Cookie headers may contain multiple credentials.
          this.mode = this.cookieValue ? "line" : "value";
          this.valuePrefix = character;
        }
        continue;
      }
      if (this.mode === "line") {
        if (character === "\n" || character === "\r") { this.mode = "text"; this.retain(position, character.length); output += character; }
        continue;
      }
      if (this.mode === "quoted") {
        if (this.escaped) this.escaped = false;
        else if (character === "\\") this.escaped = true;
        else if (character === this.quote) this.mode = "text";
        continue;
      }
      if (this.mode === "value") {
        if (!valueDelimiter.test(character)) {
          if (this.valuePrefix.length < 7) this.valuePrefix += character;
          continue;
        }
        const scheme = /^(?:basic|bearer)$/i.test(this.valuePrefix);
        this.mode = scheme && /\s/.test(character) ? "start" : "text";
        this.valuePrefix = "";
        this.retain(position, character.length); output += character;
        continue;
      }
      if (textDelimiter.test(character)) { this.retain(position, character.length); output += character; }
      else { this.word = character; this.wordStart = position; }
    }
    return output;
  }

  finish(): string {
    let output = "";
    if (this.mode === "text") {
      if (!this.oversizedWord && !/^(?:sk|rk)-/i.test(this.word)) this.retain(this.wordStart, this.word.length);
      output = this.oversizedWord ? "[runtime text token truncated]"
        : /^(?:sk|rk)-/i.test(this.word) ? "[REDACTED]" : this.word;
    } else if (this.mode === "key") { this.retain(this.wordStart, this.pendingKey.length); output = this.pendingKey; }
    this.mode = "text";
    this.word = "";
    this.pendingKey = "";
    this.valuePrefix = "";
    this.cookieValue = false;
    this.oversizedWord = false;
    return output;
  }
}
