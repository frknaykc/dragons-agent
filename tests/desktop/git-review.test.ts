import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { saveDragonsConfig } from "../../dist/config.js";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { createDesktopGitReview } from "../../dist/desktop/git-review.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";

const git = promisify(execFile);

async function branchFixture(t: { after(callback: () => Promise<void>): void }, commit = true) {
  const root = await mkdtemp(join(tmpdir(), "dragons-git-branches-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await git("git", ["init", "-q", "--initial-branch=main", root]);
  if (commit) {
    await writeFile(join(root, "tracked.txt"), "baseline\n");
    await git("git", ["add", "tracked.txt"], { cwd: root });
    await git("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "commit", "-qm", "fixture"], { cwd: root });
  }
  return root;
}

// All refs and checkout changes below belong to disposable, network-free fixtures.
test("Desktop Git branches list only local refs with exact names and a read-only current marker", async (t) => {
  const root = await branchFixture(t);
  await git("git", ["branch", "feature/sidebar"], { cwd: root });
  await git("git", ["update-ref", "refs/remotes/origin/remote-only", "HEAD"], { cwd: root });
  await git("git", ["update-ref", "refs/tags/main", "HEAD"], { cwd: root });
  await writeFile(join(root, "tracked.txt"), "dirty worktree\n");
  const index = await readFile(join(root, ".git", "index"));
  const indexMtime = (await stat(join(root, ".git", "index"))).mtimeMs;
  const head = await readFile(join(root, ".git", "HEAD"));
  const refs = (await git("git", ["show-ref"], { cwd: root })).stdout;
  assert.deepEqual(await createDesktopGitReview(root).branches(), {
    entries: [{ name: "feature/sidebar", current: false }, { name: "main", current: true }],
    truncated: false, detached: false,
  });
  assert.deepEqual(await readFile(join(root, ".git", "index")), index);
  assert.equal((await stat(join(root, ".git", "index"))).mtimeMs, indexMtime);
  assert.deepEqual(await readFile(join(root, ".git", "HEAD")), head);
  assert.equal((await git("git", ["show-ref"], { cwd: root })).stdout, refs);
  assert.equal(await readFile(join(root, "tracked.txt"), "utf8"), "dirty worktree\n");
});

test("Desktop Git branches distinguish detached HEAD from an unborn branch", async (t) => {
  const root = await branchFixture(t);
  await git("git", ["checkout", "--detach", "-q"], { cwd: root });
  assert.deepEqual(await createDesktopGitReview(root).branches(), {
    entries: [{ name: "main", current: false }], truncated: false, detached: true,
  });
  const unborn = await branchFixture(t, false);
  assert.deepEqual(await createDesktopGitReview(unborn).branches(), {
    entries: [], truncated: false, detached: false,
  });
});

test("Desktop Git branches exclude credential and control-bearing refs without renaming them", async (t) => {
  const root = await branchFixture(t);
  for (const name of ["credentials/fixture", "feature/secret.key", "feature/ghp_12345678901234567890", "token=fixture", "feature/password=fixture", "bidi-\u202e-label", "line-\u2028-label"]) {
    await git("git", ["update-ref", `refs/heads/${name}`, "HEAD"], { cwd: root });
  }
  // A hidden current ref is not misrepresented as detached or replaced by a safe label.
  await git("git", ["symbolic-ref", "HEAD", "refs/heads/credentials/fixture"], { cwd: root });
  assert.deepEqual(await createDesktopGitReview(root).branches(), {
    entries: [{ name: "main", current: false }], truncated: false, detached: false,
  });
});

test("Desktop Git branches cap enumeration at 100 entries and report truncation", async (t) => {
  const root = await branchFixture(t);
  for (let index = 0; index < 99; index++) {
    await git("git", ["update-ref", `refs/heads/branch-${String(index).padStart(3, "0")}`, "HEAD"], { cwd: root });
  }
  const review = createDesktopGitReview(root);
  const complete = await review.branches();
  assert.equal(complete.entries.length, 100);
  assert.equal(complete.truncated, false);
  assert.equal(complete.entries.filter((entry) => entry.current).length, 1);
  await git("git", ["update-ref", "refs/heads/zz-overflow", "HEAD"], { cwd: root });
  const bounded = await review.branches();
  assert.deepEqual(bounded, { ...complete, truncated: true });
  await git("git", ["symbolic-ref", "HEAD", "refs/heads/zz-overflow"], { cwd: root });
  const hiddenCurrent = await review.branches();
  assert.equal(hiddenCurrent.entries.length, 100);
  assert.equal(hiddenCurrent.truncated, true);
  assert.equal(hiddenCurrent.detached, false);
  assert.equal(hiddenCurrent.entries.some((entry) => entry.current), false);
});

test("Desktop Git branches reject a non-root or non-repository workspace", async (t) => {
  const root = await branchFixture(t);
  const child = join(root, "child");
  await mkdir(child);
  await assert.rejects(createDesktopGitReview(child).branches(), /Git repository root/);
  const outside = await mkdtemp(join(tmpdir(), "dragons-git-branches-outside-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await assert.rejects(createDesktopGitReview(outside).branches());
});

test("Desktop Git status is bounded, local, read-only and excludes sensitive names", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-git-review-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await git("git", ["init", "-q", root]);
  await writeFile(join(root, "before.txt"), "baseline\n");
  await git("git", ["add", "before.txt"], { cwd: root });
  await git("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture"], { cwd: root });
  await rename(join(root, "before.txt"), join(root, "after.txt"));
  await git("git", ["add", "-A"], { cwd: root });
  await writeFile(join(root, "safe.txt"), "safe\n");
  await writeFile(join(root, ".env.local"), "fixture\n");
  await writeFile(join(root, "secret.key"), "fixture\n");
  await writeFile(join(root, "escape\nname.txt"), "fixture\n");
  const review = createDesktopGitReview(root);
  const result = await review.status();
  assert.deepEqual(result, { entries: [{ path: "after.txt", status: "R " }, { path: "safe.txt", status: "??" }], truncated: false });
  assert.doesNotMatch(JSON.stringify(result), /before\.txt|\.env|secret\.key|escape/);
  assert.equal((await git("git", ["status", "--porcelain"], { cwd: root })).stdout.includes("after.txt"), true);
});

test("Desktop Git status rejects a workspace that is not the Git root", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-git-review-root-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await git("git", ["init", "-q", root]);
  const child = join(root, "child");
  await mkdir(child);
  await assert.rejects(createDesktopGitReview(child).status(), /Git repository root/);
});

test("trusted Desktop host wires Git status without exposing it to a remote/runtime-only bridge", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-git-review-host-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await git("git", ["init", "-q", root]);
  await writeFile(join(root, "visible.txt"), "content\n");
  await writeFile(join(root, "tracked.txt"), "before\n");
  await git("git", ["add", "tracked.txt"], { cwd: root });
  await git("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture"], { cwd: root });
  await writeFile(join(root, "tracked.txt"), "after\n");
  const configPath = join(root, "settings", "config.json");
  const profile = await createDragonsProfileStore({ configPath }).create("git-review-fixture");
  await saveDragonsConfig({ provider: "local", model: "fixture" }, profile.configPath);
  const runtime = await createDesktopRuntime(root, { configPath, profileName: "git-review-fixture" });
  const local = desktopLocalControls(runtime);
  assert.ok(local);
  const bridge = new DesktopBridge(runtime, () => assert.fail("No model calls expected."), local);
  t.after(() => bridge.close());
  const reply = await bridge.request({ type: "git_status" });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  if (!reply.ok) return;
  const value = reply.value as { entries: { path: string; status: string }[] };
  assert.ok(value.entries.some((entry) => entry.path === "visible.txt" && entry.status === "??"));
  assert.equal(JSON.stringify(value).includes(root), false);
  const diff = await bridge.request({ type: "git_diff", path: "tracked.txt" });
  assert.equal(diff.ok, true, JSON.stringify(diff));
  assert.match(JSON.stringify(diff), /\+after/);
  assert.equal(JSON.stringify(diff).includes(root), false);
  const worktrees = await bridge.request({ type: "git_worktrees" });
  assert.deepEqual(worktrees, { ok: true, value: { names: [], truncated: false } });
});

test("Desktop host scopes saved sessions to the canonical workspace behind an alias", async (t) => {
  if (process.platform === "win32") { t.skip("Directory symlinks require privileges on Windows."); return; }
  const root = await mkdtemp(join(tmpdir(), "dragons-desktop-session-alias-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace"), alias = join(root, "alias");
  await mkdir(workspace);
  await symlink(workspace, alias, "dir");
  const configPath = join(root, "settings", "config.json");
  const profile = await createDragonsProfileStore({ configPath }).create("alias-fixture");
  await saveDragonsConfig({ provider: "local", model: "fixture" }, profile.configPath);
  const runtime = await createDesktopRuntime(alias, { configPath, profileName: "alias-fixture" });
  const bridge = new DesktopBridge(runtime, () => assert.fail("No model calls expected."), desktopLocalControls(runtime));
  t.after(() => bridge.close());
  const created = await bridge.request({ type: "create" });
  assert.equal(created.ok, true, JSON.stringify(created));
  if (!created.ok) return;
  const id = (created.value as { id: string }).id;
  const listing = await bridge.request({ type: "session_list" });
  assert.equal(listing.ok, true, JSON.stringify(listing));
  if (!listing.ok) return;
  assert.deepEqual((listing.value as { id: string }[]).map((entry) => entry.id), [id]);
});

test("Desktop Git diff is a bounded read of a currently changed safe tracked path", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-git-diff-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await git("git", ["init", "-q", root]);
  await writeFile(join(root, "tracked.txt"), "original\n");
  await writeFile(join(root, "secret.key"), "original\n");
  await git("git", ["add", "tracked.txt", "secret.key"], { cwd: root });
  await git("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture"], { cwd: root });
  await writeFile(join(root, "tracked.txt"), "staged\n");
  await git("git", ["add", "tracked.txt"], { cwd: root });
  await writeFile(join(root, "tracked.txt"), "staged\nworktree\n");
  await writeFile(join(root, "secret.key"), "secret\n");
  await writeFile(join(root, "untracked.txt"), "not in git diff\n");
  const review = createDesktopGitReview(root) as unknown as { diff(path: string): Promise<{ path: string; diff: string }> };
  const result = await review.diff("tracked.txt");
  assert.equal(result.path, "tracked.txt");
  assert.match(result.diff, /\+staged/);
  assert.match(result.diff, /\+worktree/);
  assert.ok(result.diff.length <= 24_000);
  assert.doesNotMatch(result.diff, /secret|untracked/);
  for (const path of ["secret.key", "untracked.txt", "../tracked.txt", "/tracked.txt", "other.txt", "-c core.fsmonitor=true"]) {
    await assert.rejects(review.diff(path));
  }
  await writeFile(join(root, "tracked.txt"), "staged\npassword=do-not-show\n");
  await assert.rejects(review.diff("tracked.txt"));
});

test("Desktop Git worktree list returns only registered, real isolated sibling names", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-git-worktrees-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await git("git", ["init", "-q", root]);
  await writeFile(join(root, "tracked.txt"), "baseline\n");
  await git("git", ["add", "tracked.txt"], { cwd: root });
  await git("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture"], { cwd: root });
  const siblings = `${root}-worktrees`;
  await mkdir(siblings);
  await git("git", ["worktree", "add", "-q", "-b", "fixture", join(siblings, "fixture"), "HEAD"], { cwd: root });
  await git("git", ["worktree", "add", "-q", "-b", "outside", join(root, "outside"), "HEAD"], { cwd: root });
  const result = await createDesktopGitReview(root).worktrees();
  assert.deepEqual(result, { names: ["fixture"], truncated: false });
  assert.equal(JSON.stringify(result).includes(root), false);
  await rm(join(siblings, "fixture"), { recursive: true, force: true });
  assert.deepEqual(await createDesktopGitReview(root).worktrees(), { names: [], truncated: false });
  assert.deepEqual(await createDesktopGitReview(join(root, "outside")).worktrees(), { names: [], truncated: false });
});
