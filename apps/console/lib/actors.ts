"use client";

import type { Approval } from "@leash/core";
import { useCallback } from "react";
import type { ConsoleEvent } from "./api";
import { usePlatform } from "./platform";
import { useLeash } from "./store";

export type Actor = { name: string; image: string | null; userId?: string };

const near = (a: string, b: string, ms = 20_000) => Math.abs(Date.parse(a) - Date.parse(b)) <= ms;

/**
 * Who did it, as a member: from the gateway (`actorUserId` on events, `decidedBy` on approvals)
 * or, with the v1 gateway, from the console's own record of the action.
 */
export function useActors() {
  const { person, members } = usePlatform();
  const { actions } = useLeash();
  const byUser = useCallback(
    (userId: string | null | undefined): Actor | null => {
      if (!userId) return null;
      const m = members.find((x) => x.userId === userId);
      return m ? { name: m.name, image: m.image, userId } : null;
    },
    [members],
  );

  const approval = useCallback(
    (a: Approval): Actor | null => {
      if (a.status === "pending" || a.status === "expired") return null;
      const recorded = actions.find((x) => x.type === "approval" && x.targetId === a.id);
      return byUser(recorded?.userId) ?? person(a.decidedBy);
    },
    [actions, byUser, person],
  );

  const grant = useCallback(
    (grantId: string): Actor | null =>
      byUser(actions.find((x) => x.type === "grant" && x.targetId === grantId)?.userId),
    [actions, byUser],
  );

  const kill = useCallback(
    (at: string, on: boolean): Actor | null =>
      byUser(actions.find((x) => x.type === "kill" && x.on === on && near(x.at, at))?.userId),
    [actions, byUser],
  );

  const event = useCallback(
    (e: ConsoleEvent): Actor | null => {
      const direct = byUser(e.actorUserId);
      if (direct) return direct;
      if (e.type === "approval") return approval(e.approval);
      if (e.type === "grant" && e.grant.revokedAt) return grant(e.grant.id);
      if (e.type === "kill") return kill(e.kill.changedAt ?? e.at, e.kill.on);
      if (e.type === "flagsmith" && e.change.changedBy) return person(e.change.changedBy);
      return null;
    },
    [approval, byUser, grant, kill, person],
  );

  return { approval, grant, kill, event };
}
