"use client";

import { CheckIcon, HandIcon, InfoIcon, XCircleIcon } from "@leash/icons";
import { Toaster as Sonner } from "sonner";

/** Sonner, dressed in Geist: dark card, hairline ring, quiet icons. */
export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      theme="dark"
      gap={8}
      icons={{
        success: <CheckIcon className="size-4 text-green-900" />,
        error: <XCircleIcon className="size-4 text-red-900" />,
        warning: <HandIcon className="size-4 text-amber-900" />,
        info: <InfoIcon className="size-4 text-gray-900" />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "flex w-full items-start gap-3 rounded-lg bg-background-100 p-3.5 font-sans shadow-menu sm:w-[380px]",
          icon: "mt-0.5 shrink-0",
          content: "min-w-0 flex-1",
          title: "font-medium text-14 text-gray-1000",
          description: "mt-0.5 text-13 text-gray-900",
          actionButton:
            "focus-ring ml-auto h-7 shrink-0 self-center rounded-md bg-gray-1000 px-2.5 font-medium text-12 text-background-200 hover:bg-gray-1000/85",
          closeButton: "text-gray-800",
        },
      }}
    />
  );
}
