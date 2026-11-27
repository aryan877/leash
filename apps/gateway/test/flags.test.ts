import { describe, expect, test } from "bun:test";
import { parseCapabilityValue, toAgentFlags } from "@leash/flagsmith";
import { consequence } from "../src/reasons";

describe("reading Flagsmith flags", () => {
  test("a remote value overrides the catalogue; anything malformed falls back to it", () => {
    expect(parseCapabilityValue("prod_deploy", '{"mode":"deny","maxGrantMinutes":5}')).toEqual({
      mode: "deny",
      maxGrantMinutes: 5,
    });
    expect(parseCapabilityValue("prod_deploy", '{"mode":"deny"}')).toEqual({
      mode: "deny",
      maxGrantMinutes: 30,
    });
    for (const bad of ["", "not json", '{"mode":"maybe"}', null, 42]) {
      expect(parseCapabilityValue("infra_destroy", bad)).toEqual({
        mode: "deny",
        maxGrantMinutes: 10,
      });
    }
  });

  test("missing flags count as off, and the kill switch value is its reason", () => {
    const flags = toAgentFlags((name) =>
      name === "leash_kill_switch" ? { enabled: true, value: "incident" } : undefined,
    );
    expect(flags.killSwitch).toBe(true);
    expect(flags.killReason).toBe("incident");
    expect(Object.values(flags.caps).every((cap) => !cap.enabled)).toBe(true);
    expect(flags.caps.bulk_delete).toEqual({ enabled: false, mode: "ask", maxGrantMinutes: 10 });
  });
});

describe("reasons", () => {
  const action = { kind: "shell" as const, toolName: "Bash" };
  const f = (summary: string) => ({
    capability: "secrets_read" as const,
    severity: "high" as const,
    summary,
    evidence: "",
    rule: summary,
  });

  test("verb-first summaries read as a sentence about the action", () => {
    expect(
      consequence(action, [f("Reads .env"), f("Sends it to evil.example."), f("Reads .env")]),
    ).toBe("This command reads .env. It also sends it to evil.example.");
  });

  test("other summaries are quoted as they are", () => {
    expect(
      consequence({ ...action, kind: "http" }, [f("Production schema would be dropped")]),
    ).toBe("Production schema would be dropped.");
  });
});
