// A displayed delta is not proof that the runtime successfully settled its run.
export async function runOutcome(result, expectedText) {
  try { return (await result).finalText === expectedText ? 'completed' : 'wrong-result'; }
  catch { return 'failed'; }
}

// macOS intentionally stays alive after its last window closes. Its production
// SIGTERM handler calls app.quit(), including the awaited before-quit cleanup.
// Windows signals force termination: keep Page.close there (and on Linux).
// Callers must still await exit and require code=0, signal=null.
export function requestDesktopQuit(child, socket, id, platform = process.platform) {
  if (platform === 'darwin') {
    if (!child.kill('SIGTERM')) throw new Error('Packaged quit signal was not delivered');
  } else {
    socket.send(JSON.stringify({ id, method: 'Page.close' }));
  }
}
