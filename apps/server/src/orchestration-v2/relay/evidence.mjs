import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export function evidence(cwd, objective, pins, allowed) {
  if (
    !objective?.trim() ||
    !pins.length ||
    !allowed.length ||
    [...pins, ...allowed].some((v) => !v.trim())
  )
    throw Error("Missing objective, pins or paths");
  const paths = allowed.map((p) => p.replace(/^(?:[.]\/)+/, "").replace(/\/+$/, ""));
  if (paths.some((p) => p.split("/").some((part) => !part || part === "." || part === "..")))
    throw Error("Expected repository-relative paths");
  function git(...args) {
    return NodeChildProcess.execFileSync("git", ["--no-optional-locks", ...args], {
      cwd,
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
    });
  }
  if (git("rev-parse", "--show-prefix").trim()) throw Error("Use repository root");
  const head = git("rev-parse", "HEAD").trim();
  const status = () => git("status", "--porcelain=v1", "--no-renames", "-z", "-uall");
  const before = status();
  const changes = before
    .split("\0")
    .filter(Boolean)
    .map((row) => ({
      state: row.slice(0, 2),
      path: row.slice(3),
    }));
  const outside = changes.filter(
    (c) => !paths.some((p) => c.path === p || c.path.startsWith(p + "/")),
  );
  if (outside.length || changes.some((c) => /U|AA|DD/.test(c.state)))
    throw Error("Review out-of-scope paths or conflicts first");
  const diff = (...args) =>
    git("diff", "--no-ext-diff", "--no-textconv", "--no-renames", ...args, "--");
  const staged = diff("--cached", head);
  const unstaged = diff();
  const net = diff(head);
  const patch =
    net ||
    [staged && "### HEAD to index\n" + staged, unstaged && "### Index to working tree\n" + unstaged]
      .filter(Boolean)
      .join("\n");
  if (
    before !== status() ||
    head !== git("rev-parse", "HEAD").trim() ||
    net !== diff(head) ||
    staged !== diff("--cached", head) ||
    unstaged !== diff() ||
    before !== status()
  )
    throw Error("Workspace changed during capture");
  return {
    mode: "local-review-only",
    objective,
    pins,
    head,
    changes,
    patch,
    staged,
    unstaged,
    lastCommand: null,
    unresolved: ["Confirm command outcomes and writer shutdown"],
    untrackedContentsIncluded: false,
  };
}

if (
  process.argv[1] &&
  import.meta.url === NodeURL.pathToFileURL(NodePath.resolve(process.argv[1])).href
) {
  const [, , root, goal, pin, ...paths] = process.argv;
  console.log(JSON.stringify(evidence(root, goal, [pin], paths), null, 2));
}
