import { spawn } from "node:child_process";
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VoiceError, validateVoiceAudio, type VoiceAudio } from "../voice.js";

/** Foreground, bounded macOS playback. Private scratch data is removed even on cancellation. */
export async function playVoiceAudio(audio: VoiceAudio, signal: AbortSignal): Promise<void> {
  if (process.platform !== "darwin" || signal.aborted) throw new VoiceError(signal.aborted ? "cancelled" : "invalid_input");
  const checked = validateVoiceAudio(audio);
  if (checked.mimeType !== "audio/mpeg") throw new VoiceError("invalid_input");
  const directory = await mkdtemp(join(tmpdir(), "dragons-voice-"));
  try {
    const path = join(directory, "response.mp3");
    await writeFile(path, checked.bytes, { flag: "wx", mode: 0o600 });
    if (signal.aborted) throw new VoiceError("cancelled");
    await new Promise<void>((resolve, reject) => {
      const child = spawn("/usr/bin/afplay", [path], {
        stdio: "ignore", shell: false, env: { PATH: "/usr/bin:/bin" }, windowsHide: true,
      });
      let settled = false;
      const finish = (error?: VoiceError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        if (error) reject(error);
        else resolve();
      };
      const cancel = (): void => { child.kill("SIGKILL"); finish(new VoiceError("cancelled")); };
      const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new VoiceError("limit_exceeded")); }, 60_000);
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      child.on("error", () => finish(new VoiceError("provider_failure")));
      child.on("close", (code) => finish(code === 0 ? undefined : new VoiceError("provider_failure")));
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
