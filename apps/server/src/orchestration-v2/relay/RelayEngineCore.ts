type Signal = {
  code?: "quota_exhausted" | "throttled" | "login_required" | "denied";
  stderr?: string;
  stalled?: boolean;
};
export function classify(signal: Signal) {
  if (signal.code) return signal.code;
  if (/usage limit|quota exceeded/i.test(signal.stderr ?? "")) return "possible_limit";
  return signal.stalled ? "stalled" : "unknown";
}

type Plan = {
  instanceChanged: boolean;
  transition: { type: string };
  releaseProviderSessionIds: readonly string[];
};
type Request = {
  plan: Plan;
  manual: boolean;
  signal: Signal;
  verifiedQuotaMapping: boolean;
  automaticEnabled: boolean;
  approvedDestination: boolean;
  released: readonly string[];
  writers: "clear" | "active" | "unknown";
  effectsResolved: boolean;
  revision: number;
  expectedRevision: number;
  attempted: readonly string[];
  destination: string;
};
export function decide(input: Request) {
  if (input.revision !== input.expectedRevision) return "stale";
  if (!input.plan.instanceChanged || input.plan.transition.type !== "create_with_handoff")
    return "unsupported_transition";
  if (!input.destination || !input.approvedDestination) return "needs_approval";
  if (input.attempted.includes(input.destination) || input.attempted.length >= 3)
    return "wait_for_reset";
  const reason = classify(input.signal);
  if (reason === "denied" || reason === "login_required") return "blocked";
  if (
    !input.manual &&
    !(input.automaticEnabled && input.verifiedQuotaMapping && reason === "quota_exhausted")
  )
    return "ask";
  if (
    input.writers !== "clear" ||
    !input.effectsResolved ||
    input.plan.releaseProviderSessionIds.some((id) => !input.released.includes(id))
  )
    return "reconcile";
  return "preview";
}
