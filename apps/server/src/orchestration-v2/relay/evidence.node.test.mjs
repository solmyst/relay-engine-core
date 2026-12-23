import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { evidence } from "./evidence.mjs";
const { test } = NodeTest;
const assert = NodeAssert;
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = NodeFS;
const { tmpdir } = NodeOS;
const { join } = NodePath;
const { execFileSync } = NodeChildProcess;

function makeRepo(t) {
  const cwd = mkdtempSync(join(tmpdir(), "relay-r02-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
    });

  const commit = (message) =>
    git(
      "-c",
      "user.name=Relay Test",
      "-c",
      "user.email=relay-test@example.invalid",
      "commit",
      "-qm",
      message,
    );

  const write = (relPath, content) => {
    const fullPath = join(cwd, relPath);
    mkdirSync(join(fullPath, ".."), { recursive: true });
    writeFileSync(fullPath, content, "utf8");
  };

  const read = (relPath) => readFileSync(join(cwd, relPath), "utf8");

  git("init", "-q", "-b", "main");
  write("src/a.txt", "base-a\n");
  write("lib/b.txt", "base-b\n");
  write("docs/readme.md", "base-docs\n");
  git("add", ".");
  commit("initial base");

  return { cwd, git, commit, write, read };
}

function snapshotTree(git, read, trackedPaths) {
  return {
    head: git("rev-parse", "HEAD").trim(),
    status: git("status", "--porcelain=v1", "--no-renames", "-z", "-uall"),
    cachedDiff: git("diff", "--cached"),
    unmerged: git("ls-files", "--unmerged"),
    files: Object.fromEntries(
      trackedPaths.map((p) => {
        try {
          return [p, read(p)];
        } catch {
          return [p, null];
        }
      }),
    ),
  };
}

test("staged plus unstaged edits capture working-tree diff and leave index and files unchanged", (t) => {
  const { cwd, git, write, read } = makeRepo(t);
  write("src/a.txt", "staged-a\n");
  git("add", "src/a.txt");
  write("src/a.txt", "unstaged-a\n");

  const before = snapshotTree(git, read, ["src/a.txt", "lib/b.txt"]);
  const packet = evidence(cwd, "Verify staged and unstaged", ["preserve index"], ["src"]);
  const after = snapshotTree(git, read, ["src/a.txt", "lib/b.txt"]);

  assert.deepEqual(packet.changes, [{ state: "MM", path: "src/a.txt" }]);
  assert.match(packet.patch, /\+unstaged-a/);
  assert.doesNotMatch(packet.patch, /\+staged-a/);
  assert.deepEqual(after, before);
});

test("renames across allowed paths are captured without modifying index or working tree", (t) => {
  const { cwd, git, read } = makeRepo(t);
  git("mv", "src/a.txt", "lib/a-renamed.txt");

  const before = snapshotTree(git, read, ["src/a.txt", "lib/a-renamed.txt"]);
  const packet = evidence(cwd, "Verify cross-dir rename", ["keep history"], ["src", "lib"]);
  const after = snapshotTree(git, read, ["src/a.txt", "lib/a-renamed.txt"]);

  assert.deepEqual(packet.changes, [
    { state: "A ", path: "lib/a-renamed.txt" },
    { state: "D ", path: "src/a.txt" },
  ]);
  assert.match(packet.patch, /deleted file mode/);
  assert.match(packet.patch, /new file mode/);
  assert.deepEqual(after, before);
});

test("rename from allowed path into disallowed path fails closed", (t) => {
  const { cwd, git, read } = makeRepo(t);
  git("mv", "src/a.txt", "docs/a-moved.txt");

  const before = snapshotTree(git, read, ["src/a.txt", "docs/a-moved.txt"]);
  assert.throws(
    () => evidence(cwd, "Reject out-of-scope rename", ["stay in src"], ["src"]),
    /out-of-scope paths or conflicts/,
  );
  const after = snapshotTree(git, read, ["src/a.txt", "docs/a-moved.txt"]);
  assert.deepEqual(after, before);
});

test("deleted files (staged and unstaged) are captured without altering index or working tree", (t) => {
  const { cwd, git, read } = makeRepo(t);
  git("rm", "-q", "src/a.txt");
  rmSync(join(cwd, "lib/b.txt"));

  const before = snapshotTree(git, read, ["src/a.txt", "lib/b.txt"]);
  const packet = evidence(cwd, "Verify deletions", ["preserve index"], ["src", "lib"]);
  const after = snapshotTree(git, read, ["src/a.txt", "lib/b.txt"]);

  assert.deepEqual(packet.changes, [
    { state: " D", path: "lib/b.txt" },
    { state: "D ", path: "src/a.txt" },
  ]);
  assert.match(packet.patch, /--- a\/src\/a\.txt/);
  assert.match(packet.patch, /--- a\/lib\/b\.txt/);
  assert.deepEqual(after, before);
});

test("untracked contents in allowed paths report paths only and omit file contents", (t) => {
  const { cwd, git, write, read } = makeRepo(t);
  const marker = "UNTRACKED_SENTINEL_VALUE_DO_NOT_LEAK";
  write("src/nested/new-file.txt", `${marker}\n`);

  const before = snapshotTree(git, read, ["src/nested/new-file.txt"]);
  const packet = evidence(cwd, "Verify untracked handling", ["no raw untracked"], ["src"]);
  const after = snapshotTree(git, read, ["src/nested/new-file.txt"]);

  assert.equal(packet.untrackedContentsIncluded, false);
  assert.deepEqual(packet.changes, [{ state: "??", path: "src/nested/new-file.txt" }]);
  assert.equal(packet.patch, "");
  assert.ok(!JSON.stringify(packet).includes(marker));
  assert.deepEqual(after, before);
});

test("conflicting index entries (UU and AA) fail closed and preserve conflict state", (t) => {
  const { cwd, git, commit, write, read } = makeRepo(t);
  git("checkout", "-qb", "side");
  write("src/a.txt", "side-a\n");
  write("src/both-added.txt", "side-added\n");
  git("add", "src/a.txt", "src/both-added.txt");
  commit("side changes");

  git("checkout", "-q", "main");
  write("src/a.txt", "main-a\n");
  write("src/both-added.txt", "main-added\n");
  git("add", "src/a.txt", "src/both-added.txt");
  commit("main changes");

  assert.throws(() => git("merge", "side"));

  const before = snapshotTree(git, read, ["src/a.txt", "src/both-added.txt"]);
  assert.ok(before.unmerged.length > 0, "expected unmerged index entries");

  assert.throws(
    () => evidence(cwd, "Reject conflicts", ["resolve first"], ["src"]),
    /out-of-scope paths or conflicts/,
  );

  const after = snapshotTree(git, read, ["src/a.txt", "src/both-added.txt"]);
  assert.deepEqual(after, before);
});

test("changes outside allowed scope and prefix lookalikes fail closed", (t) => {
  const { cwd, git, write, read } = makeRepo(t);
  write("docs/readme.md", "edited-outside\n");
  write("src-extra/sneaky.txt", "outside-prefix\n");

  const before = snapshotTree(git, read, ["docs/readme.md", "src-extra/sneaky.txt"]);
  assert.throws(
    () => evidence(cwd, "Reject out-of-scope", ["only src"], ["src"]),
    /out-of-scope paths or conflicts/,
  );
  const after = snapshotTree(git, read, ["docs/readme.md", "src-extra/sneaky.txt"]);
  assert.deepEqual(after, before);
});

test("dirty starting tree limits attribution and can block in-scope capture", (t) => {
  const { cwd, git, write, read } = makeRepo(t);
  // Pre-existing dirty state before any task begins:
  write("src/a.txt", "preexisting-in-scope-edit\n");
  write("docs/readme.md", "preexisting-out-of-scope-edit\n");

  const before = snapshotTree(git, read, ["src/a.txt", "docs/readme.md"]);
  // Even if the new task only intends to touch `lib/`, pre-existing dirty `docs/` blocks capture.
  write("lib/b.txt", "new-task-edit\n");
  assert.throws(
    () => evidence(cwd, "Task in lib", ["only lib"], ["lib"]),
    /out-of-scope paths or conflicts/,
  );

  // Even when pre-existing dirty state is inside `allowed`, evidence() cannot separate it
  // from the new task's edits because it only diffs against HEAD.
  git("checkout", "--", "docs/readme.md");
  const packet = evidence(cwd, "Task in src and lib", ["only task"], ["src", "lib"]);
  assert.match(packet.patch, /\+preexisting-in-scope-edit/);
  assert.match(packet.patch, /\+new-task-edit/);

  // Index and working tree remain unchanged by the probe itself (after our explicit checkout above).
  assert.equal(git("diff", "--cached"), before.cachedDiff);
  assert.equal(read("src/a.txt"), "preexisting-in-scope-edit\n");
});

test("clean repository and subdirectory guard behave as expected", (t) => {
  const { cwd, git, read } = makeRepo(t);
  const before = snapshotTree(git, read, ["src/a.txt"]);
  const packet = evidence(cwd, "Clean tree", ["no-op"], ["src"]);
  assert.deepEqual(packet.changes, []);
  assert.equal(packet.patch, "");
  assert.deepEqual(snapshotTree(git, read, ["src/a.txt"]), before);

  assert.throws(
    () => evidence(join(cwd, "src"), "Subdir call", ["root only"], ["src"]),
    /Use repository root/,
  );
});

// Failing regression tests preserved per R02 instructions to document reproduced defects in evidence.mjs:

test("REGRESSION (defect): allowed directory entries with trailing slash or ./ prefix should match in-scope files", (t) => {
  const { cwd, write } = makeRepo(t);
  write("src/a.txt", "edited-in-src\n");

  // evidence.mjs checks `c.path === p || c.path.startsWith(p + "/")`, so `"src/"` becomes `"src//"`
  // and `"./src"` becomes `"./src/"`, falsely rejecting valid in-scope changes as out-of-scope.
  const packetTrailing = evidence(cwd, "Trailing slash allowed", ["in scope"], ["src/"]);
  assert.deepEqual(packetTrailing.changes, [{ state: "MM".replace("M", " "), path: "src/a.txt" }]);

  const packetDotSlash = evidence(cwd, "Dot-slash allowed", ["in scope"], ["./src"]);
  assert.deepEqual(packetDotSlash.changes, [{ state: " M", path: "src/a.txt" }]);
});

test("REGRESSION (defect): staged-only change masked when working tree matches HEAD should not produce an empty patch", (t) => {
  const { cwd, git, write } = makeRepo(t);
  // Stage a change, then restore the working file to HEAD content without unstaging.
  write("src/a.txt", "staged-only-content\n");
  git("add", "src/a.txt");
  write("src/a.txt", "base-a\n");

  // status reports `MM src/a.txt` (staged modification + working-tree modification back to HEAD),
  // but `git diff HEAD --` compares working tree to HEAD and returns `""`, silently dropping the staged change.
  const packet = evidence(cwd, "Staged-only masked by WT", ["capture staged"], ["src"]);
  assert.deepEqual(packet.changes, [{ state: "MM", path: "src/a.txt" }]);
  assert.match(packet.patch, /\+staged-only-content/);
  assert.match(packet.staged, /\+staged-only-content/);
  assert.match(packet.unstaged, /-staged-only-content/);
});

test("allowed path validation rejects dot, parent traversal, and empty segments", (t) => {
  const { cwd } = makeRepo(t);
  for (const badPath of [".", "..", "../repo", "src/../lib", "src//a.txt"]) {
    assert.throws(
      () => evidence(cwd, "Reject invalid path", ["keep safe"], [badPath]),
      /Expected repository-relative paths/,
    );
  }
});
