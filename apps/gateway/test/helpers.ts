import type {
  ActionInput,
  AgentRef,
  Approval,
  ApprovalAnswer,
  DecideRequest,
  Finding,
  LeashEvent,
} from "@leash/core";
import { type Actor, LeashService } from "../src/service";
import { FakeExperiments, FakeFlagsmith } from "./fake-flagsmith";
import { MemoryStore } from "./memory-store";

export const agent: AgentRef = {
  id: "claude-code@aryans-mac",
  tool: "claude-code",
  repo: "rental",
};

const finding = (
  capability: Finding["capability"],
  severity: Finding["severity"],
  summary: string,
  evidence: string,
): Finding => ({ capability, severity, summary, evidence, rule: `test.${capability}` });

/** Stands in for core's classify() so these tests don't depend on its rules. */
export function testClassify(action: ActionInput): Finding[] {
  const command = action.command ?? "";
  const findings: Finding[] = [];
  if (command.includes("migrate reset")) {
    findings.push(
      finding("prod_db_write", "critical", "Drops and rebuilds the production schema.", command),
    );
  }
  if (command.includes("psql $PROD")) {
    findings.push(finding("prod_db_read", "high", "Queries the production database.", command));
  }
  if (command.includes("volumes")) {
    findings.push(finding("infra_destroy", "critical", "Deletes a production volume.", command));
  }
  if (command.includes("cat .env")) {
    findings.push(finding("secrets_read", "high", "Reads the project's secrets.", ".env"));
  }
  if (command.includes("curl -d")) {
    findings.push(
      finding("network_egress", "critical", "Sends data to evil.example.", "curl -d @-"),
    );
  }
  return findings;
}

export const shell = (command: string, wait = true): DecideRequest => ({
  agent,
  action: { kind: "shell", toolName: "Bash", command },
  wait,
});

export function setup(options: { timeoutMs?: number; onApprovalCreated?: boolean } = {}) {
  const fake = new FakeFlagsmith();
  const experiments = new FakeExperiments();
  const db = new MemoryStore();
  let clock = Date.parse("2026-11-28T10:00:00.000Z");
  const announced: Approval[] = [];
  const service = new LeashService({
    store: db,
    flags: fake,
    control: fake,
    classify: testClassify,
    now: () => new Date(clock),
    approvalTimeoutMs: options.timeoutMs ?? 2000,
    experiments,
    ...(options.onApprovalCreated && { onApprovalCreated: (a: Approval) => announced.push(a) }),
    log: () => {},
  });
  const events: LeashEvent[] = [];
  service.subscribe((event) => events.push(event));
  return {
    fake,
    experiments,
    db,
    service,
    events,
    advance: (ms: number) => {
      clock += ms;
    },
    nowIso: () => new Date(clock).toISOString(),
    now: () => clock,
    announced,
  };
}

/** Answers the next approval request the way a human in the console would. */
export function answerNextApproval(service: LeashService, answer: ApprovalAnswer, actor?: Actor) {
  const unsubscribe = service.subscribe((event) => {
    if (event.type === "approval" && event.approval.status === "pending") {
      unsubscribe();
      queueMicrotask(() => void service.answerApproval(event.approval.id, answer, actor));
    }
  });
}
