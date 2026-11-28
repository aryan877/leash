import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** tailwind-merge that knows the theme's numeric type scale (`text-13` is a size, not a colour). */
const merge = extendTailwindMerge({
  extend: { theme: { text: ["11", "12", "13", "14", "15", "16", "20", "24", "32", "mono"] } },
});

export function cn(...inputs: ClassValue[]) {
  return merge(clsx(inputs));
}
