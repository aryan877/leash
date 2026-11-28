"use client";

import { Dialog, DialogBody, DialogHeader, DialogTitle, Kbd } from "@leash/ui";
import { useShell } from "./shell-context";

const groups: { title: string; keys: [string[], string][] }[] = [
  {
    title: "Anywhere",
    keys: [
      [["⌘", "K"], "Command palette"],
      [["?"], "Keyboard shortcuts"],
      [["G", "I"], "Go to Inbox"],
      [["G", "A"], "Go to Activity"],
      [["G", "R"], "Go to Rules"],
      [["G", "E"], "Go to Experiment"],
      [["G", "S"], "Go to Settings"],
      [["⌘", "B"], "Toggle sidebar"],
      [["⌘", "I"], "Toggle inspector"],
      [["⌘", "."], "Kill switch (confirms first)"],
      [["Esc"], "Back / close"],
    ],
  },
  {
    title: "Triage",
    keys: [
      [["J"], "Next request or session"],
      [["K"], "Previous request or session"],
      [["A"], "Approve (shortest time)"],
      [["⇧", "A"], "Approve for longer"],
      [["D"], "Deny"],
      [["S"], "Stop this agent"],
    ],
  },
];

export function HelpSheet() {
  const { helpOpen, setHelpOpen } = useShell();
  return (
    <Dialog open={helpOpen} onOpenChange={setHelpOpen} className="max-w-[560px]">
      <DialogHeader onClose={() => setHelpOpen(false)}>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
      </DialogHeader>
      <DialogBody className="grid gap-6 sm:grid-cols-2">
        {groups.map((g) => (
          <section key={g.title}>
            <h3 className="mb-2 font-medium text-11 text-fg-3 uppercase tracking-[0.06em]">
              {g.title}
            </h3>
            <ul className="flex flex-col">
              {g.keys.map(([keys, label]) => (
                <li
                  key={label}
                  className="flex h-8 items-center justify-between gap-3 border-line border-b text-13 text-fg-2 last:border-0"
                >
                  {label}
                  <span className="flex gap-1">
                    {keys.map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </DialogBody>
    </Dialog>
  );
}
