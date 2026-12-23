import * as NodeSqlite from "node:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadlinePromises from "node:readline/promises";
import * as NodeCrypto from "node:crypto";
const root = process.env.T3CODE_HOME;
if (!root) throw Error("Set T3CODE_HOME to the running Relay host directory.");
const file = NodePath.join(root, "relay-grant.json");
const clean = (x) =>
  String(x)
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ")
    .slice(0, 160);
const db = new NodeSqlite.DatabaseSync(NodePath.join(root, "userdata/statev2.sqlite"), {
  readOnly: true,
});
const rows = () =>
  db
    .prepare(`SELECT r.run_id AS runId,t.thread_id AS threadId,t.project_id AS projectId,t.title,
r.provider_instance_id AS source FROM orchestration_v2_projection_runs r JOIN orchestration_v2_projection_threads t USING(thread_id)
WHERE r.status='running' AND t.deleted_at IS NULL AND t.archived_at IS NULL
AND r.provider_instance_id IN ('codex','claudeAgent') AND t.provider_instance_id=r.provider_instance_id
AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs n WHERE n.thread_id=r.thread_id AND n.ordinal>r.ordinal)
ORDER BY r.requested_at DESC`)
    .all();
const rl = NodeReadlinePromises.createInterface({ input: process.stdin, output: process.stdout });
async function main() {
  console.log("Relay · Automatic failover\n");
  if (NodeFS.existsSync(file)) {
    const g = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    const state = db
      .prepare("SELECT status FROM orchestration_v2_projection_runs WHERE run_id=? AND thread_id=?")
      .get(g.runId, g.threadId);
    console.log(
      "Last approval",
      clean(g.source),
      "→",
      clean(g.destination),
      clean(g.model),
      "· source",
      clean(state?.status ?? "unavailable"),
    );
    console.log("Expires", new Date(g.expiresAt).toLocaleString());
    if (process.argv.includes("--status")) return;
    const choice = await rl.question(
      "Type REVOKE to cancel future dispatch for this run, or press Return to leave it unchanged. ",
    );
    if (choice !== "REVOKE") return;
    NodeFS.unlinkSync(file);
    console.log("Approval removed. Already dispatched work must be stopped in the app.");
  } else console.log("No fallback is armed.");
  const active = rows();
  if (!active.length) {
    console.log("Start a Codex or Claude task first. Open this control while it is running.");
    return;
  }
  active.forEach((r, i) =>
    console.log(i + 1, clean(r.title), "·", clean(r.source), "·", clean(r.runId)),
  );
  if (process.argv.includes("--status")) return;
  const r =
    active[
      Number(await rl.question("Select a running task by number, or press Return to cancel. ")) - 1
    ];
  if (!r) return;
  const destination = r.source === "codex" ? "claudeAgent" : "codex";
  const model = (
    await rl.question("Enter the exact " + destination + " model ID from your provider settings. ")
  ).trim();
  if (!/^[a-zA-Z0-9._:/-]{1,160}$/.test(model)) {
    console.log("No approval saved. Check the model ID.");
    return;
  }
  console.log(
    "\nOn a verified quota stop, Relay may send this thread’s summary, including code, to",
    destination,
    model,
  );
  console.log(
    "The configured destination account and its charges apply. Verify its provider settings first.",
  );
  console.log(
    "One transfer only, within one hour. Uncertain tool actions, attachments or pending requests block the transfer.",
  );
  if ((await rl.question("Type APPROVE to allow this transfer. ")) !== "APPROVE") return;
  if (
    !rows().some((x) => x.runId === r.runId && x.source === r.source && x.threadId === r.threadId)
  ) {
    console.log("The task changed. No approval saved.");
    return;
  }
  const issuedAt = Date.now();
  const grant = {
    projectId: r.projectId,
    threadId: r.threadId,
    runId: r.runId,
    source: r.source,
    destination,
    model,
    issuedAt,
    expiresAt: issuedAt + 3600000,
    allowThreadSummary: true,
    verifiedSignal: r.source === "codex" ? "usageLimitExceeded" : "blocking_limit",
  };
  const tmp = file + "." + NodeCrypto.randomUUID();
  NodeFS.writeFileSync(tmp, JSON.stringify(grant), { mode: 0o600, flag: "wx" });
  NodeFS.renameSync(tmp, file);
  console.log("Fallback approved for this run. Reopen this control to revoke it.");
}
try {
  await main();
} finally {
  rl.close();
  db.close();
}
