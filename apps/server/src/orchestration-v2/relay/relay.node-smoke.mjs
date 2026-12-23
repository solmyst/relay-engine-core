import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { decide, classify } from "./RelayEngineCore.ts";
import { evidence } from "./evidence.mjs";
const base = {
  plan: {
    instanceChanged: true,
    transition: { type: "create_with_handoff" },
    releaseProviderSessionIds: ["old"],
  },
  manual: true,
  signal: {},
  verifiedQuotaMapping: false,
  automaticEnabled: false,
  approvedDestination: true,
  released: ["old"],
  writers: "clear",
  effectsResolved: true,
  revision: 1,
  expectedRevision: 1,
  attempted: ["claude"],
  destination: "codex",
};
for (const [name, delta, expected] of [
  ["Claude to Codex", {}, "preview"],
  ["Codex to Claude", { attempted: ["codex"], destination: "claude" }, "preview"],
  ["live child", { writers: "active" }, "reconcile"],
  ["unknown writers", { writers: "unknown" }, "reconcile"],
  ["pending release", { released: [] }, "reconcile"],
  ["pending operation", { effectsResolved: false }, "reconcile"],
  ["no loop", { destination: "claude" }, "wait_for_reset"],
  ["stale click", { expectedRevision: 0 }, "stale"],
  ["no approval", { approvedDestination: false }, "needs_approval"],
  ["refusal", { signal: { code: "denied" } }, "blocked"],
  [
    "stderr only",
    { manual: false, automaticEnabled: true, signal: { stderr: "quota exceeded" } },
    "ask",
  ],
  [
    "unverified quota",
    { manual: false, automaticEnabled: true, signal: { code: "quota_exhausted" } },
    "ask",
  ],
  [
    "verified quota",
    {
      manual: false,
      automaticEnabled: true,
      verifiedQuotaMapping: true,
      signal: { code: "quota_exhausted" },
    },
    "preview",
  ],
  [
    "resume stays upstream",
    { plan: { ...base.plan, transition: { type: "restart_and_resume" } } },
    "unsupported_transition",
  ],
])
  NodeTest.test(name, () => NodeAssert.equal(decide({ ...base, ...delta }), expected));
NodeTest.test("stall alone", () => NodeAssert.equal(classify({ stalled: true }), "stalled"));
NodeTest.test("local capture preserves index, identifies untracked paths and fails closed", (t) => {
  const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "relay-"));
  t.after(() => NodeFS.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" });
  git("init", "-q");
  const write = (file, data) => NodeFS.writeFileSync(NodePath.join(cwd, file), data);
  write("a", "start");
  git("add", "a");
  git("-c", "user.name=Relay", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  write("a", "staged");
  git("add", "a");
  write("a", "partial");
  write("b", "never include");
  const before = git("diff", "--cached");
  const capture = (paths) => evidence(cwd, "score", ["preserve schema"], paths);
  NodeAssert.throws(() => capture(["a"]), /out-of-scope/);
  const packet = capture(["a", "b"]);
  NodeAssert.match(packet.patch, /partial/);
  NodeAssert.deepEqual(packet.pins, ["preserve schema"]);
  NodeAssert.equal(packet.changes.length, 2);
  NodeAssert.ok(!JSON.stringify(packet).includes("never include"));
  NodeAssert.equal(git("diff", "--cached"), before);
});
