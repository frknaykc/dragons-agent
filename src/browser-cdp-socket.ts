import { randomBytes } from "node:crypto";
import type { Duplex } from "node:stream";

const MAX_FRAME = 256 * 1024;
const MAX_QUEUE = 512 * 1024;
const CLOSED = "Isolated browser CDP connection closed.";

/** Client-side RFC 6455 framing for an already-upgraded, paused bridge stream. */
export class BrowserCdpSocket {
  private buffer = Buffer.alloc(0);
  private closed = false;
  private fragment: Buffer[] = [];
  private fragmentBytes = 0;
  private writing = 0;
  private readonly listener: (text: string) => void;
  private readonly failure: () => void;

  constructor(private readonly stream: Duplex, onMessage: (text: string) => void, onClose: () => void) {
    this.listener = onMessage;
    this.failure = onClose;
    stream.on("data", this.onData);
    stream.on("error", this.close);
    stream.on("close", this.close);
    stream.on("end", this.close);
    stream.resume();
  }

  private onData = (chunk: Buffer): void => {
    if (this.closed) return;
    // Parse incrementally: never buffer an arbitrary producer chunk in its entirety.
    for (let offset = 0; offset < chunk.length && !this.closed; offset += 16 * 1024) {
      this.buffer = Buffer.concat([this.buffer, chunk.subarray(offset, offset + 16 * 1024)]);
      while (this.buffer.length >= 2 && !this.closed) {
        const first = this.buffer[0]!;
        const second = this.buffer[1]!;
        const opcode = first & 15;
        if ((first & 0x70) || (second & 0x80) || ![0, 1, 2, 8, 9, 10].includes(opcode)) { this.close(); return; }
        let length = second & 127;
        let header = 2;
        if (length === 126) {
          if (this.buffer.length < 4) break;
          length = this.buffer.readUInt16BE(2); header = 4;
          if (length < 126) { this.close(); return; }
        } else if (length === 127) {
          if (this.buffer.length < 10) break;
          const wide = this.buffer.readBigUInt64BE(2);
          if (wide <= 65535n || wide > BigInt(MAX_FRAME)) { this.close(); return; }
          length = Number(wide); header = 10;
        }
        if (length > MAX_FRAME || this.fragmentBytes + length > MAX_FRAME || (opcode >= 8 && (!(first & 0x80) || length > 125))) { this.close(); return; }
        if (this.buffer.length < header + length) break;
        const body = this.buffer.subarray(header, header + length);
        this.buffer = this.buffer.subarray(header + length);
        if (opcode === 8) { this.close(); return; }
        if (opcode === 9) { this.sendFrame(10, body); continue; }
        if (opcode === 10) continue;
        if (opcode === 2 || (opcode === 0 && !this.fragment.length)) { this.close(); return; }
        if (opcode === 1 && this.fragment.length) { this.close(); return; }
        this.fragment.push(body);
        this.fragmentBytes += length;
        if (first & 0x80) {
          const message = Buffer.concat(this.fragment);
          this.fragment = []; this.fragmentBytes = 0;
          // TextDecoder fatal mode rejects invalid UTF-8 (Buffer.toString substitutes U+FFFD).
          try { this.listener(new TextDecoder("utf-8", { fatal: true }).decode(message)); }
          catch { this.close(); }
        }
      }
    }
  };

  private sendFrame(opcode: number, body: Buffer): void {
    if (this.closed || body.length > MAX_FRAME || this.writing + body.length + 14 > MAX_QUEUE || this.stream.writableLength > MAX_QUEUE) { this.close(); return; }
    const header = Buffer.alloc(body.length < 126 ? 6 : body.length <= 65535 ? 8 : 14);
    header[0] = 0x80 | opcode;
    if (header.length === 6) header[1] = 0x80 | body.length;
    else if (header.length === 8) { header[1] = 0xfe; header.writeUInt16BE(body.length, 2); }
    else { header[1] = 0xff; header.writeBigUInt64BE(BigInt(body.length), 2); }
    const mask = randomBytes(4);
    mask.copy(header, header.length - 4);
    const data = Buffer.from(body);
    for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4]!;
    const frame = Buffer.concat([header, data]);
    this.writing += frame.length;
    try { this.stream.write(frame, () => { this.writing -= frame.length; }); }
    catch { this.close(); }
  }

  send(text: string): void {
    if (this.closed) throw new Error(CLOSED);
    const data = Buffer.from(text, "utf8");
    if (data.length > MAX_FRAME) { this.close(); throw new Error(CLOSED); }
    this.sendFrame(1, data);
    if (this.closed) throw new Error(CLOSED);
  }

  close = (): void => {
    if (this.closed) return;
    this.closed = true;
    this.buffer = Buffer.alloc(0);
    this.fragment = [];
    this.stream.off("data", this.onData);
    this.stream.off("error", this.close);
    this.stream.off("close", this.close);
    this.stream.off("end", this.close);
    this.stream.destroy();
    this.failure();
  };
}
