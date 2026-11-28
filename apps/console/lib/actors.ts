"use client";

import type { Approval } from "@leash/core";
import { useCallback } from "react";
import type { ConsoleEvent } from "./api";
import { usePlatform } from "./platform";
import { useLeash } from "./store";

export type Actor = { name: string; image: string | null; userId?: string };

/**
 * Who did it, as a member of this organisation. The gateway records `actorUserId` on every event a
 * person caused (approve, deny, grant, revoke, kill, policy); `decidedBy` keeps the name as well.
 */
export function useActors() {
  const { person, members } = usePlatform();
  const { events } = useLeash();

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
      const e = events.find(
        (x) => x.type === "approval" && x.approval.id === a.id && x.approval.status === a.status,
      );
      return byUser(e?.actorUserId) ?? person(a.decidedBy);
    },
    [events, byUser, person],
  );

  const kill = useCallback(
    (on: boolean): Actor | null => {
      const e = events.find((x) => x.type === "kill" && x.kill.on === on);
      return byUser(e?.actorUserId);
    },
    [events, byUser],
  );

  const event = useCallback(
    (e: ConsoleEvent): Actor | null => {
      const direct = byUser(e.actorUserId);
      if (direct) return direct;
      if (e.type === "approval") return approval(e.approval);
      if (e.type === "flagsmith" && e.change.changedBy) return person(e.change.changedBy);
      return null;
    },
    [approval, byUser, person],
  );

  return { approval, kill, event };
}
