// Trusted hosts may supply an execution backend; model input never selects one.
// The agent runtime still authorizes the EXECUTE tool call before invoking it.
export type ExecutionRequest = {
  command: string;
  /** Canonical local workspace path; a remote backend must map and validate it itself. */
  workingDirectory: string;
  timeoutMilliseconds: number;
  maxOutputBytes: number;
  signal?: AbortSignal;
  onTimeout?: () => void;
};

export type ExecutionResult = { ok: boolean; output: string };

export type ExecutionBackend = {
  /** Must honor cancellation, timeout and aggregate stdout/stderr bounds. */
  execute(request: ExecutionRequest): Promise<ExecutionResult>;
};
