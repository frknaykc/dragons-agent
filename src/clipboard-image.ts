import { spawn } from "node:child_process";

const MAX_PNG_BYTES = 2 * 1024 * 1024;
const MAX_BASE64_BYTES = Math.ceil(MAX_PNG_BYTES / 3) * 4 + 8;

type Command = { executable: string; args: string[]; base64: boolean };

function clipboardCommands(platform: NodeJS.Platform): Command[] {
  if (platform === "darwin") return [{
    executable: "/usr/bin/osascript", base64: true,
    args: ["-l", "JavaScript", "-e", "ObjC.import('AppKit'); var d = $.NSPasteboard.generalPasteboard.dataForType($.NSPasteboardTypePNG); if (!d) throw Error('No PNG image'); ObjC.unwrap(d.base64EncodedStringWithOptions(0));"],
  }];
  if (platform === "win32") return [{
    executable: "powershell.exe", base64: true,
    args: ["-NoProfile", "-NonInteractive", "-STA", "-Command", "Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $image = [System.Windows.Forms.Clipboard]::GetImage(); if ($null -eq $image) { exit 1 }; $stream = New-Object System.IO.MemoryStream; try { $image.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png); [Convert]::ToBase64String($stream.ToArray()) } finally { $stream.Dispose(); $image.Dispose() }"],
  }];
  if (platform === "linux") return [
    { executable: "wl-paste", args: ["--no-newline", "--type", "image/png"], base64: false },
    { executable: "xclip", args: ["-selection", "clipboard", "-t", "image/png", "-o"], base64: false },
  ];
  return [];
}

async function runClipboardCommand(command: Command, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted();
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(command.executable, command.args, { stdio: ["ignore", "pipe", "ignore"], signal, timeout: 5_000, windowsHide: true });
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    const max = command.base64 ? MAX_BASE64_BYTES : MAX_PNG_BYTES;
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) { tooLarge = true; child.kill("SIGKILL"); return; }
      chunks.push(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (tooLarge || code !== 0) { reject(new Error("Clipboard image unavailable or over the 2 MiB limit.")); return; }
      const output = Buffer.concat(chunks);
      if (!command.base64) { resolve(output); return; }
      const text = output.toString("ascii").trim();
      if (!text || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) {
        reject(new Error("Clipboard image unavailable.")); return;
      }
      const bytes = Buffer.from(text, "base64");
      if (bytes.length > MAX_PNG_BYTES) { reject(new Error("Clipboard image exceeds the 2 MiB limit.")); return; }
      resolve(bytes);
    });
  });
}

/** Only an explicit new @image(clipboard) submission reads the user's clipboard; never persisted or logged. */
export async function readClipboardPng(signal: AbortSignal): Promise<Buffer> {
  const commands = clipboardCommands(process.platform);
  for (const command of commands) {
    try { return await runClipboardCommand(command, signal); }
    catch { signal.throwIfAborted(); }
  }
  throw new Error("PNG clipboard image unavailable on this platform or clipboard.");
}
