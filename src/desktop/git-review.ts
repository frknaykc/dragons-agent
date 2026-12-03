import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { sensitiveContext } from "../checkpoint.js";
import { readOnlyGit } from "../read-only-git.js";

export type GitReviewEntry = { path: string; status: string };
export type GitReviewStatus = { entries: GitReviewEntry[]; truncated: boolean };
export type GitReviewDiff = { path: string; diff: string };
export type GitReviewWorktrees = { names: string[]; truncated: boolean };
export type GitReviewBranch = { name: string; current: boolean };
export type GitReviewBranches = { entries: GitReviewBranch[]; truncated: boolean; detached: boolean };

/** Fixed, bounded Git metadata for the trusted local Desktop host; no renderer-supplied Git arguments. */
export function createDesktopGitReview(workspace: string) {
  const review = {
    async branches(): Promise<GitReviewBranches> {
      // Enumerate only local heads, with one sentinel for truncation. Full refs
      // avoid short-name ambiguity with tags; neither paths nor commit text leave here.
      const { stdout } = await readOnlyGit(workspace,
        ["for-each-ref", "--count=101", "--sort=refname", "--format=%(refname)%00%(HEAD)%00", "refs/heads/"], 128 * 1024);
      const records = stdout ? stdout.split("\0\n") : [];
      if (stdout && records.pop() !== "") throw new Error("Incomplete Git branch listing.");
      if (records.length > 101) throw new Error("Invalid Git branch listing.");
      const entries: GitReviewBranch[] = [];
      for (const record of records.slice(0, 100)) {
        const fields = record.split("\0");
        if (fields.length !== 2 || !fields[0]!.startsWith("refs/heads/") || !["*", " "].includes(fields[1]!)) {
          throw new Error("Invalid Git branch listing.");
        }
        const name = fields[0]!.slice("refs/heads/".length);
        // Conservative display-only names: no control, bidi, separator, markup,
        // assignment or credential-bearing text. Never sanitize a name into another ref.
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,511}$/.test(name)
          || sensitiveContext(name, Buffer.from(name, "utf8"))) continue;
        entries.push({ name, current: fields[1] === "*" });
      }
      let detached = false;
      try {
        // No visible current entry can also mean a filtered/truncated or unborn
        // branch. Only symbolic-ref's documented exit 1 establishes detached HEAD.
        await readOnlyGit(workspace, ["symbolic-ref", "--quiet", "HEAD"], 128 * 1024);
      } catch (error: unknown) {
        if (!(typeof error === "object" && error !== null && "code" in error && error.code === 1)) throw error;
        detached = true;
      }
      // HEAD may detach between these bounded reads; never return a current marker then.
      if (detached) for (const entry of entries) entry.current = false;
      // This counts scanned refs, including hidden unsafe names, rather than paging
      // unboundedly until 100 safe names have been found.
      return { entries, truncated: records.length > 100, detached };
    },
    async status(): Promise<GitReviewStatus> {
      const { stdout } = await readOnlyGit(workspace,
        ["status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=dirty"], 128 * 1024);
      const records = stdout.split("\0");
      if (records.at(-1) !== "") throw new Error("Incomplete Git status.");
      records.pop();
      const entries: GitReviewEntry[] = [];
      let truncated = false;
      for (let i = 0; i < records.length; i++) {
        const record = records[i]!;
        if (record.length < 4 || record[2] !== " " || !/^[ MADRCUT?!]{2}$/.test(record.slice(0, 2))) {
          throw new Error("Invalid Git status.");
        }
        const status = record.slice(0, 2), path = record.slice(3).replace(/\/$/, "");
        // In porcelain -z a rename/copy has an additional NUL-terminated old path.
        if (/[RC]/.test(status)) {
          if (++i >= records.length) throw new Error("Incomplete Git status.");
        }
        if (!path || path.length > 512 || isAbsolute(path) || path.includes("\\") || path.includes(":")
          || /[\p{C}\uFFFD]/u.test(path) || path.split("/").some((segment) => !segment || segment.startsWith("."))
          || sensitiveContext(path, null)) continue;
        if (entries.length === 100) { truncated = true; break; }
        entries.push({ path, status });
      }
      return { entries, truncated };
    },
    async diff(path: string): Promise<GitReviewDiff> {
      // Only an existing, visible tracked change may be selected. No renderer-supplied
      // revision, option, arbitrary path or untracked file can become a Git argument.
      if (typeof path !== "string" || path.length > 512 || !path) throw new Error("Invalid Git path.");
      const entry = (await review.status()).entries.find((candidate) => candidate.path === path);
      if (!entry || /[?RCU]/.test(entry.status)) throw new Error("Git diff unavailable for path.");
      const options = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color", "--ignore-submodules=dirty"];
      const staged = (await readOnlyGit(workspace, [...options, "--cached", "--", path], 12_000)).stdout;
      const worktree = (await readOnlyGit(workspace, [...options, "--", path], 12_000)).stdout;
      const diff = [staged, worktree].filter(Boolean).join("\n");
      // An empty diff includes a change disappearing between status and diff.
      if (!diff || diff.length > 24_000) throw new Error("Git diff unavailable or too large.");
      // Patch line markers can hide an assignment from the text-policy word boundary.
      const contentLines = diff.replace(/^[+ -]/gm, "");
      if (/[\p{C}\uFFFD]/u.test(diff.replace(/[\r\n\t]/g, "")) || sensitiveContext(path, Buffer.from(contentLines, "utf8"))) {
        throw new Error("Git diff contains unsafe or sensitive text.");
      }
      return { path, diff };
    },
    async worktrees(): Promise<GitReviewWorktrees> {
      const { stdout } = await readOnlyGit(workspace, ["worktree", "list", "--porcelain", "-z"], 128 * 1024);
      const records = stdout.split("\0");
      if (records.at(-1) !== "") throw new Error("Incomplete Git worktree listing.");
      const paths = records.filter((record) => record.startsWith("worktree ")).map((record) => record.slice(9));
      if (!paths.length || !paths[0]) throw new Error("Invalid Git worktree listing.");
      const main = await realpath(paths[0]);
      if (resolve(main) !== resolve(paths[0])) throw new Error("Main Git worktree changed.");
      const parent = join(dirname(main), `${basename(main)}-worktrees`);
      const names: string[] = [];
      let truncated = false;
      for (const path of paths.slice(1)) {
        const name = basename(path);
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(name) || resolve(path) !== join(parent, name)) continue;
        try {
          const entry = await lstat(path);
          if (!entry.isDirectory() || entry.isSymbolicLink() || resolve(await realpath(path)) !== resolve(path)) continue;
        } catch { continue; }
        if (names.length === 100) { truncated = true; break; }
        names.push(name);
      }
      return { names, truncated };
    },
  };
  return review;
}
