import * as NodeServices from "@effect/platform-node/NodeServices";
import { sweepRelay } from "../UsageLimitRecoveryWorker.ts";
import { assert, it } from "@effect/vitest";
import {
  ThreadId,
  RunId,
  ProviderSessionId,
  NodeId,
  ProviderThreadId,
  ProviderInstanceId,
  ProviderDriverKind,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import * as F from "../../../testkit/PersistenceFixtures.ts";
import * as Orchestrator from "../Orchestrator.ts";
import * as ProjectionStore from "../ProjectionStore.ts";
import * as Registry from "../ProviderAdapterRegistry.ts";
import type * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import { CodexProviderCapabilities } from "../Adapters/CodexAdapterSupport.ts";
import { ClaudeProviderCapabilities } from "../Adapters/ClaudeAdapter.ts";
import { decodeGrant, recoveryCommand } from "./Recovery.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as FileSystem from "effect/FileSystem";

import * as Path from "effect/Path";

const adapters = ["codex", "claudeAgent"].map(
  (name) =>
    ({
      instanceId: ProviderInstanceId.make(name),
      driver: ProviderDriverKind.make(name),
      getCapabilities: () =>
        Effect.succeed(name === "codex" ? CodexProviderCapabilities : ClaudeProviderCapabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
      openSession: () => Effect.die("No live provider allowed"),
    }) as Adapter.ProviderAdapter["Service"],
);
const makeLayer = (dir: string, recoverOnStartup = false) => {
  const databaseLayer = SqlitePersistence.layerFromPath(dir).pipe(
    Layer.provide(NodeServices.layer),
  );
  return Layer.mergeAll(
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(databaseLayer)),
    ProviderReplayHarness.layerWithRegistry(
      { name: "relay" },
      Registry.layerFromAdapters(adapters),
      { databaseLayer, runEffectWorker: false, recoverOnStartup },
    ),
  );
};
const cases = ["codex", "claudeAgent"].flatMap((source) =>
  Array.from({ length: 10 }, (_, index) => ({ source, index })),
);
it.effect.each([...cases, { source: "codex", index: -1 }])(
  "recovers $source case $index once",
  ({ source, index }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "relay-grant-" });
      const database = path.join(dir, "state.sqlite");
      yield* Effect.gen(function* () {
        const now = yield* DateTime.now;
        const ms = DateTime.toEpochMillis(now);
        const threadId = ThreadId.make("thread:relay:" + index);
        const runId = RunId.make("run:relay:" + index);
        const nodeId = NodeId.make("node:relay");
        const providerThreadId = ProviderThreadId.make("provider-thread:relay");
        const providerInstanceId = ProviderInstanceId.make(source);
        const modelSelection = { instanceId: providerInstanceId, model: "source-model" };
        const thread = F.makeThread(threadId, now, {
          providerInstanceId,
          modelSelection,
          activeProviderThreadId: providerThreadId,
        });
        const run = F.makeRun(threadId, runId, now, {
          providerInstanceId,
          modelSelection,
          status: "failed",
          rootNodeId: nodeId,
          providerThreadId,
          completedAt: now,
        });
        const grant = decodeGrant({
          projectId: thread.projectId,
          source,
          threadId,
          runId,
          destination: source === "codex" ? "claudeAgent" : "codex",
          model: "destination-model-" + index,
          allowThreadSummary: true,
          verifiedSignal: source === "codex" ? "usageLimitExceeded" : "blocking_limit",
          issuedAt: ms - 100,
          expiresAt: ms + 60000,
        });
        const failure = {
          class: "usage_limit" as const,
          code: grant.verifiedSignal,
          message: "limit",
          retryable: null,
          resetAt: DateTime.formatIso(DateTime.makeUnsafe(ms + 3600000 + index * 1000)),
        };
        const item = {
          type: "error" as const,
          id: TurnItemId.make("item:relay"),
          threadId,
          runId,
          nodeId,
          providerThreadId,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "failed" as const,
          title: "Limit",
          failure,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
        };
        const cmd = yield* Effect.gen(function* () {
          const store = yield* ProjectionStore.ProjectionStoreV2;
          for (const event of [
            F.threadCreatedEvent("create", thread, now),
            F.providerThreadUpdatedEvent(
              "provider",
              F.makeProviderThread(threadId, providerThreadId, now, {
                providerInstanceId,
                driver: ProviderDriverKind.make(source),
              }),
            ),
            F.runEvent("run", "run.created", run, now),
            F.nodeUpdatedEvent(
              "node",
              F.makeNode(threadId, nodeId, now, { runId, status: "failed", providerThreadId }),
            ),
            F.messageUpdatedEvent(
              "message",
              F.makeMessage(threadId, run.userMessageId, now, { role: "user", runId }),
            ),
            F.turnItemUpdatedEvent("failure", item),
          ])
            yield* store.apply(event);
          const p = yield* store.getThreadProjection(threadId);
          const cmd = recoveryCommand(p, grant, ms);
          assert.isNotNull(cmd);
          if (!cmd) throw new Error("missing transfer");
          assert.deepEqual(
            cmd,
            recoveryCommand(yield* store.getThreadProjection(threadId), grant, ms + 1),
          );
          for (const code of [
            "api_error_429",
            "rateLimitExceeded",
            "login_required",
            "denied",
            null,
          ]) {
            assert.isNull(
              recoveryCommand(
                { ...p, turnItems: [{ ...item, failure: { ...failure, code } }] },
                grant,
                ms,
              ),
            );
          }
          assert.isNull(recoveryCommand(p, grant, grant.expiresAt));
          assert.isNull(
            recoveryCommand({ ...p, thread: { ...thread, archivedAt: now } }, grant, ms),
          );
          assert.isNull(
            recoveryCommand(
              {
                ...p,
                providerSessions: [
                  F.makeProviderSession(ProviderSessionId.make("session"), now, {
                    status: "running",
                  }),
                ],
              },
              grant,
              ms,
            ),
          );
          assert.isNull(
            recoveryCommand(
              {
                ...p,
                nodes: [
                  F.makeNode(threadId, nodeId, now, { runId, kind: "tool_call", status: "failed" }),
                ],
              },
              grant,
              ms,
            ),
          );
          assert.isNull(
            recoveryCommand(
              { ...p, messages: [{ ...p.messages[0]!, workflowScript: true }] },
              grant,
              ms,
            ),
          );
          return cmd;
        }).pipe(Effect.provide(makeLayer(database)));
        yield* Effect.gen(function* () {
          const store = yield* ProjectionStore.ProjectionStoreV2;
          const host = yield* Orchestrator.OrchestratorV2;
          if (index === -1) {
            assert.isTrue(yield* Effect.isFailure(host.dispatch(cmd)));
            return;
          }
          yield* fs.writeFileString(path.join(dir, "relay-grant.json"), JSON.stringify(grant));
          const repeats = 1 + (index % 4);
          yield* Effect.all(
            Array.from({ length: repeats }, () => sweepRelay(store, host, ms)),
            { concurrency: repeats },
          );
          yield* sweepRelay(store, host, ms + 1);
          assert.equal((yield* store.getThreadProjection(threadId)).runs.length, 2);
        }).pipe(Effect.provide(makeLayer(database, true)));
        if (index === -1) return;
        yield* Effect.gen(function* () {
          const store = yield* ProjectionStore.ProjectionStoreV2;
          const host = yield* Orchestrator.OrchestratorV2;
          yield* sweepRelay(store, host, ms + 2);
          yield* host.dispatch(cmd);
          const result = yield* store.getThreadProjection(threadId);
          assert.equal(result.runs.length, 2);
          assert.equal(result.messages.filter((m) => m.id === cmd.messageId).length, 1);
          assert.equal(result.runs.find((r) => r.id !== runId)?.modelSelection.model, grant.model);
          assert.equal(
            result.runs.find((r) => r.id !== runId)?.modelSelection.instanceId,
            grant.destination,
          );
          assert.isNull(recoveryCommand(result, grant, ms));
        }).pipe(Effect.provide(makeLayer(database, true)));
      }).pipe(
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ T3CODE_HOME: dir }))),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
