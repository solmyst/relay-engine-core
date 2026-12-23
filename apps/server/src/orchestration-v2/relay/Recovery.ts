import {
  CommandId,
  MessageId,
  ProjectId,
  ThreadId,
  RunId,
  ProviderInstanceId,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2Command,
} from "@t3tools/contracts";
import { latestRootProviderFailure } from "@t3tools/shared/orchestrationV2ThreadError";
import { createModelSelection } from "@t3tools/shared/model";
import * as Config from "effect/Config";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

// A one-shot grant is local to this host. Never infer permission from a model list.
const grantSchema = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  runId: RunId,
  source: ProviderInstanceId,
  destination: ProviderInstanceId,
  model: Schema.String,
  issuedAt: Schema.Number,
  expiresAt: Schema.Number,
  allowThreadSummary: Schema.Literal(true),
  verifiedSignal: Schema.Literals(["usageLimitExceeded", "blocking_limit"]),
});
export type Grant = typeof grantSchema.Type;
export const decodeGrant = Schema.decodeUnknownSync(grantSchema);
export const relayPrefix = "relay-failover:";
export const readGrant = Effect.gen(function* () {
  const dir = yield* Config.String("T3CODE_HOME");
  if (!dir) return null;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const raw = yield* fs.readFileString(path.join(dir, "relay-grant.json"));
  return yield* Schema.decodeEffect(Schema.fromJsonString(grantSchema))(raw);
}).pipe(
  Effect.provide(NodeServices.layer),
  Effect.orElseSucceed(() => null),
);

export function recoveryCommand(
  p: OrchestrationV2ThreadProjection,
  g: Grant,
  now: number,
): Extract<OrchestrationV2Command, { type: "message.dispatch" }> | null {
  const t = p.thread;
  const run = p.runs.find((r) => r.id === g.runId);
  if (
    !run ||
    run.status !== "failed" ||
    !run.completedAt ||
    !run.startedAt ||
    t.id !== g.threadId ||
    t.projectId !== g.projectId ||
    t.providerInstanceId !== g.source ||
    t.modelSelection.instanceId !== g.source ||
    run.providerInstanceId !== g.source ||
    !g.allowThreadSummary ||
    !g.model.trim() ||
    g.source === g.destination ||
    g.source !== (g.verifiedSignal === "usageLimitExceeded" ? "codex" : "claudeAgent") ||
    g.destination !== (g.source === "codex" ? "claudeAgent" : "codex") ||
    !Number.isSafeInteger(g.issuedAt) ||
    !Number.isSafeInteger(g.expiresAt) ||
    g.issuedAt > now ||
    g.expiresAt <= now ||
    g.expiresAt - g.issuedAt > 86400000 ||
    DateTime.toEpochMillis(run.completedAt) > now ||
    DateTime.toEpochMillis(run.completedAt) < g.issuedAt ||
    t.archivedAt !== null ||
    t.deletedAt !== null ||
    t.settledOverride === "settled" ||
    t.snoozedUntil != null ||
    t.limitRecovery?.autoResume ||
    t.lineage.parentThreadId !== null ||
    p.runs.some(
      (r) =>
        r.ordinal > run.ordinal ||
        r.queuePosition != null ||
        ["running", "waiting", "queued", "preparing", "starting"].includes(r.status),
    ) ||
    p.runtimeRequests.some((r) => r.status === "pending") ||
    p.subagents.length ||
    p.contextTransfers.length ||
    p.contextHandoffs.length ||
    p.messages.some(
      (m) =>
        m.attachments.length ||
        m.context ||
        m.workflowScript ||
        m.scheduledTaskId ||
        m.linkedSender,
    ) ||
    p.providerSessions.some((s) => s.status !== "stopped" && s.status !== "ready") ||
    p.nodes.some(
      (n) =>
        n.runId === run.id &&
        (["waiting", "pending", "running"].includes(n.status) ||
          ["tool_call", "hook", "subagent"].includes(n.kind)),
    ) ||
    p.providerTurns.some((x) => x.status === "running" || x.status === "pending") ||
    p.providerThreads.some((x) => x.status === "active") ||
    p.turnItems.some(
      (i) =>
        i.runId === run.id &&
        !["user_message", "assistant_message", "reasoning", "error"].includes(i.type),
    )
  )
    return null;

  const failure = latestRootProviderFailure(run, p.turnItems);
  if (
    failure?.class !== "usage_limit" ||
    failure.code !== g.verifiedSignal ||
    !failure.resetAt ||
    !(Date.parse(failure.resetAt) > now)
  )
    return null;
  const source = p.providerThreads.find((x) => x.id === run.providerThreadId);
  if (
    !source ||
    source.providerInstanceId !== g.source ||
    source.driver !== (g.verifiedSignal === "usageLimitExceeded" ? "codex" : "claudeAgent")
  )
    return null;
  // One identity per failed run, even if the target changes while the host restarts.
  const id = relayPrefix + JSON.stringify([t.id, run.id]);
  return {
    type: "message.dispatch",
    threadId: t.id,
    commandId: CommandId.make(id),
    messageId: MessageId.make(id),
    manualContinuationOfRunId: run.id,
    modelSelection: createModelSelection(g.destination, g.model),
    text: "Continue the previous task from its last confirmed step. Check the workspace first. Ask before repeating any operation with an uncertain outcome.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}
