/**
 * The Leash UI set. One hand: 24×24 grid, 1.5 stroke, round caps and joins.
 *
 * Grid rules (so 16px renders are crisp on 2× screens and, where symmetry allows, on 1×):
 * - Horizontal and vertical strokes sit on multiples of 0.75 (one device pixel at 16px@2×);
 *   odd multiples (3.75, 5.25, … 20.25) are crisp at 1× too.
 * - Keylines: circle r=9 (3→21), square 3.75→20.25, portrait 5.25→18.75 × 3→21,
 *   landscape 3→21 × 5.25→18.75. Corner radius 2.25 (3 on the large square).
 * - Solid fills only where they mean something: dots, the running dot, the exclamation point.
 */
import { createIcon } from "./create-icon.tsx";

// ── shell and navigation ────────────────────────────────────────────────────────────────────
export const SearchIcon = /* @__PURE__ */ createIcon("search", [
  ["circle", { cx: 10.5, cy: 10.5, r: 6.75 }],
  "M15.375 15.375 20.25 20.25",
]);

export const CommandIcon = /* @__PURE__ */ createIcon("command", [
  "M15 6.75v10.5a2.25 2.25 0 1 0 2.25-2.25H6.75A2.25 2.25 0 1 0 9 17.25V6.75A2.25 2.25 0 1 0 6.75 9h10.5A2.25 2.25 0 1 0 15 6.75Z",
]);

export const SidebarLeftIcon = /* @__PURE__ */ createIcon("sidebar-left", [
  ["rect", { x: 3, y: 3.75, width: 18, height: 16.5, rx: 3 }],
  "M9.75 3.75v16.5",
]);

export const SidebarRightIcon = /* @__PURE__ */ createIcon("sidebar-right", [
  ["rect", { x: 3, y: 3.75, width: 18, height: 16.5, rx: 3 }],
  "M14.25 3.75v16.5",
]);

export const InspectorIcon = /* @__PURE__ */ createIcon("inspector", [
  ["rect", { x: 3, y: 3.75, width: 18, height: 16.5, rx: 3 }],
  "M13.5 3.75v16.5",
  "M16.125 8.25h2.25",
  "M16.125 11.25h2.25",
]);

export const InboxIcon = /* @__PURE__ */ createIcon("inbox", [
  "M3 13.5h4.5l1.5 2.25h6l1.5-2.25H21",
  "M3 13.5 5.85 4.95Q6.25 3.75 7.5 3.75h9q1.25 0 1.65 1.2L21 13.5v4.5a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 18Z",
]);

export const KeyboardIcon = /* @__PURE__ */ createIcon("keyboard", [
  ["rect", { x: 2.25, y: 5.25, width: 19.5, height: 13.5, rx: 2.25 }],
  "M6.75 9h.01M9.75 9h.01M12.75 9h.01M15.75 9h.01M8.25 12h.01M11.25 12h.01M14.25 12h.01M17.25 12h.01",
  "M8.25 15h7.5",
]);

export const CornerDownLeftIcon = /* @__PURE__ */ createIcon("corner-down-left", [
  "M20.25 4.5v6.75a3 3 0 0 1-3 3H3.75",
  "M8.25 9.75 3.75 14.25l4.5 4.5",
]);

export const MoreHorizontalIcon = /* @__PURE__ */ createIcon("more-horizontal", [
  ["circle", { cx: 5.25, cy: 12, r: 1.25, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 12, cy: 12, r: 1.25, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 18.75, cy: 12, r: 1.25, fill: "currentColor", stroke: "none" }],
]);

export const MoreVerticalIcon = /* @__PURE__ */ createIcon("more-vertical", [
  ["circle", { cx: 12, cy: 5.25, r: 1.25, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 12, cy: 12, r: 1.25, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 12, cy: 18.75, r: 1.25, fill: "currentColor", stroke: "none" }],
]);

export const FilterIcon = /* @__PURE__ */ createIcon("filter", [
  "M3.75 6.75h16.5",
  "M6.75 12h10.5",
  "M9.75 17.25h4.5",
]);

export const SettingsIcon = /* @__PURE__ */ createIcon("settings", [
  "M9.76 5.29A.9 .9 0 0 0 10.3 4.61L10.49 3.48A.9 .9 0 0 1 11.38 2.73L12.62 2.73A.9 .9 0 0 1 13.51 3.48L13.7 4.61A.9 .9 0 0 0 14.24 5.29L15.16 5.67A.9 .9 0 0 0 16.02 5.57L16.96 4.91A.9 .9 0 0 1 18.11 5L19 5.89A.9 .9 0 0 1 19.09 7.04L18.43 7.98A.9 .9 0 0 0 18.33 8.84L18.71 9.76A.9 .9 0 0 0 19.39 10.3L20.52 10.49A.9 .9 0 0 1 21.27 11.38L21.27 12.62A.9 .9 0 0 1 20.52 13.51L19.39 13.7A.9 .9 0 0 0 18.71 14.24L18.33 15.16A.9 .9 0 0 0 18.43 16.02L19.09 16.96A.9 .9 0 0 1 19 18.11L18.11 19A.9 .9 0 0 1 16.96 19.09L16.02 18.43A.9 .9 0 0 0 15.16 18.33L14.24 18.71A.9 .9 0 0 0 13.7 19.39L13.51 20.52A.9 .9 0 0 1 12.62 21.27L11.38 21.27A.9 .9 0 0 1 10.49 20.52L10.3 19.39A.9 .9 0 0 0 9.76 18.71L8.84 18.33A.9 .9 0 0 0 7.98 18.43L7.04 19.09A.9 .9 0 0 1 5.89 19L5 18.11A.9 .9 0 0 1 4.91 16.96L5.57 16.02A.9 .9 0 0 0 5.67 15.16L5.29 14.24A.9 .9 0 0 0 4.61 13.7L3.48 13.51A.9 .9 0 0 1 2.73 12.62L2.73 11.38A.9 .9 0 0 1 3.48 10.49L4.61 10.3A.9 .9 0 0 0 5.29 9.76L5.67 8.84A.9 .9 0 0 0 5.57 7.98L4.91 7.04A.9 .9 0 0 1 5 5.89L5.89 5A.9 .9 0 0 1 7.04 4.91L7.98 5.57A.9 .9 0 0 0 8.84 5.67Z",
  ["circle", { cx: 12, cy: 12, r: 3 }],
]);

export const SlidersIcon = /* @__PURE__ */ createIcon("sliders", [
  "M3.75 6.75h4.5M12.75 6.75h7.5",
  ["circle", { cx: 10.5, cy: 6.75, r: 2.25 }],
  "M3.75 12h9M17.25 12h3",
  ["circle", { cx: 15, cy: 12, r: 2.25 }],
  "M3.75 17.25h1.5M9.75 17.25h10.5",
  ["circle", { cx: 7.5, cy: 17.25, r: 2.25 }],
]);

export const LogOutIcon = /* @__PURE__ */ createIcon("log-out", [
  "M9.75 20.25H6a2.25 2.25 0 0 1-2.25-2.25V6A2.25 2.25 0 0 1 6 3.75h3.75",
  "M15.75 16.5 20.25 12l-4.5-4.5",
  "M20.25 12H9.75",
]);

// ── decisions and status ────────────────────────────────────────────────────────────────────
export const HandIcon = /* @__PURE__ */ createIcon("hand", [
  "M7.5 15.75V6a1.5 1.5 0 0 1 3 0V4.5a1.5 1.5 0 0 1 3 0V6a1.5 1.5 0 0 1 3 0v2.25a1.5 1.5 0 0 1 3 0v6a6.75 6.75 0 0 1-6.75 6.75h-1.5c-2.1 0-3.4-.65-4.5-1.75l-2.7-2.7a1.5 1.5 0 0 1 2.12-2.12z",
  "M10.5 6v5.25M13.5 6v5.25M16.5 8.25v3",
]);

export const BadgeCheckIcon = /* @__PURE__ */ createIcon("badge-check", [
  "M12 2.4C13.03 2.4 13.97 4.05 15.1 4.52C16.23 4.99 18.06 4.48 18.79 5.21C19.52 5.94 19.01 7.77 19.48 8.9C19.95 10.03 21.6 10.97 21.6 12C21.6 13.03 19.95 13.97 19.48 15.1C19.01 16.23 19.52 18.06 18.79 18.79C18.06 19.52 16.23 19.01 15.1 19.48C13.97 19.95 13.03 21.6 12 21.6C10.97 21.6 10.03 19.95 8.9 19.48C7.77 19.01 5.94 19.52 5.21 18.79C4.48 18.06 4.99 16.23 4.52 15.1C4.05 13.97 2.4 13.03 2.4 12C2.4 10.97 4.05 10.03 4.52 8.9C4.99 7.77 4.48 5.94 5.21 5.21C5.94 4.48 7.77 4.99 8.9 4.52C10.03 4.05 10.97 2.4 12 2.4Z",
  "M8.625 12.375 10.875 14.625 15.375 9.75",
]);

export const CheckIcon = /* @__PURE__ */ createIcon("check", ["M4.5 12.75 9 17.25 19.5 6.75"]);

export const CheckCheckIcon = /* @__PURE__ */ createIcon("check-check", [
  "M2.25 12.75 6.75 17.25 16.5 7.5",
  "M12.75 15.75l1.5 1.5L21.75 9.75",
]);

export const XIcon = /* @__PURE__ */ createIcon("x", ["M6 6l12 12", "M18 6 6 18"]);

export const BanIcon = /* @__PURE__ */ createIcon("ban", [
  ["circle", { cx: 12, cy: 12, r: 9 }],
  "M5.64 5.64l12.72 12.72",
]);

export const CheckCircleIcon = /* @__PURE__ */ createIcon("check-circle", [
  ["circle", { cx: 12, cy: 12, r: 9 }],
  "M8.25 12.375 10.875 15 15.75 9.75",
]);

export const XCircleIcon = /* @__PURE__ */ createIcon("x-circle", [
  ["circle", { cx: 12, cy: 12, r: 9 }],
  "M15 9l-6 6",
  "M9 9l6 6",
]);

export const AlertTriangleIcon = /* @__PURE__ */ createIcon("alert-triangle", [
  "M10.27 4.75A2 2 0 0 1 13.73 4.75L20.95 17.25A2 2 0 0 1 19.22 20.25L4.78 20.25A2 2 0 0 1 3.05 17.25Z",
  "M12 9.75v3.75",
  ["circle", { cx: 12, cy: 16.875, r: 1.125, fill: "currentColor", stroke: "none" }],
]);

export const InfoIcon = /* @__PURE__ */ createIcon("info", [
  ["circle", { cx: 12, cy: 12, r: 9 }],
  "M12 11.25v5.25",
  ["circle", { cx: 12, cy: 7.875, r: 1.125, fill: "currentColor", stroke: "none" }],
]);

export const HelpCircleIcon = /* @__PURE__ */ createIcon("help-circle", [
  ["circle", { cx: 12, cy: 12, r: 9 }],
  "M9.5 9.5a2.6 2.6 0 0 1 5.05.75c0 1.75-2.55 2.1-2.55 3.75",
  ["circle", { cx: 12, cy: 17.25, r: 1.125, fill: "currentColor", stroke: "none" }],
]);

export const CircleDotIcon = /* @__PURE__ */ createIcon("circle-dot", [
  ["circle", { cx: 12, cy: 12, r: 9 }],
  ["circle", { cx: 12, cy: 12, r: 3, fill: "currentColor", stroke: "none" }],
]);

export const CircleDashedIcon = /* @__PURE__ */ createIcon("circle-dashed", [
  "M13.79 3.18a9 9 0 0 1 3.18 1.32M19.5 7.03a9 9 0 0 1 1.32 3.18M20.82 13.79a9 9 0 0 1-1.32 3.18M16.97 19.5a9 9 0 0 1-3.18 1.32M10.21 20.82a9 9 0 0 1-3.18-1.32M4.5 16.97a9 9 0 0 1-1.32-3.18M3.18 10.21a9 9 0 0 1 1.32-3.18M7.03 4.5a9 9 0 0 1 3.18-1.32",
]);

/** Static by design. Spin it with CSS, e.g. `className="motion-safe:animate-spin"`. */
export const LoaderIcon = /* @__PURE__ */ createIcon("loader", [
  ["circle", { cx: 12, cy: 12, r: 9, opacity: 0.25 }],
  "M12 3a9 9 0 0 1 9 9",
]);

// ── time ────────────────────────────────────────────────────────────────────────────────────
export const ClockIcon = /* @__PURE__ */ createIcon("clock", [
  ["circle", { cx: 12, cy: 12, r: 9 }],
  "M12 6.75V12l3.375 2.25",
]);

export const TimerIcon = /* @__PURE__ */ createIcon("timer", [
  "M9.75 2.25h4.5",
  ["circle", { cx: 12, cy: 13.5, r: 7.5 }],
  "M12 13.5l3-3",
]);

export const HourglassIcon = /* @__PURE__ */ createIcon("hourglass", [
  "M5.25 3h13.5",
  "M5.25 21h13.5",
  "M7.5 3v2.25c0 2.25 1.5 4 4.5 6.75 3-2.75 4.5-4.5 4.5-6.75V3",
  "M7.5 21v-2.25c0-2.25 1.5-4 4.5-6.75 3 2.75 4.5 4.5 4.5 6.75V21",
]);

export const HistoryIcon = /* @__PURE__ */ createIcon("history", [
  "M3.75 12a8.25 8.25 0 1 0 2.42-5.83L3.75 8.25",
  "M3.75 3.75v4.5h4.5",
  "M12 7.5V12l3 2.25",
]);

// ── control ─────────────────────────────────────────────────────────────────────────────────
export const StopIcon = /* @__PURE__ */ createIcon("stop", [
  "M7.76 3.51A1.75 1.75 0 0 1 9 3L15 3A1.75 1.75 0 0 1 16.24 3.51L20.49 7.76A1.75 1.75 0 0 1 21 9L21 15A1.75 1.75 0 0 1 20.49 16.24L16.24 20.49A1.75 1.75 0 0 1 15 21L9 21A1.75 1.75 0 0 1 7.76 20.49L3.51 16.24A1.75 1.75 0 0 1 3 15L3 9A1.75 1.75 0 0 1 3.51 7.76Z",
  "M8.25 12h7.5",
]);

export const PowerIcon = /* @__PURE__ */ createIcon("power", [
  "M12 3v8.25",
  "M17.83 6.92a8.25 8.25 0 1 1-11.66 0",
]);

export const PlayIcon = /* @__PURE__ */ createIcon("play", [
  "M6.75 7.76a2.25 2.25 0 0 1 3.42-1.92l6.94 4.24a2.25 2.25 0 0 1 0 3.84l-6.94 4.24a2.25 2.25 0 0 1-3.42-1.92Z",
]);

export const PauseIcon = /* @__PURE__ */ createIcon("pause", ["M9 5.25v13.5", "M15 5.25v13.5"]);

export const RefreshIcon = /* @__PURE__ */ createIcon("refresh", [
  "M3.75 12a8.25 8.25 0 0 1 14.08-5.83l2.42 2.08",
  "M20.25 3.75v4.5h-4.5",
  "M20.25 12a8.25 8.25 0 0 1-14.08 5.83L3.75 15.75",
  "M3.75 20.25v-4.5h4.5",
]);

export const ResetIcon = /* @__PURE__ */ createIcon("reset", [
  "M3.75 12a8.25 8.25 0 1 0 2.42-5.83L3.75 8.25",
  "M3.75 3.75v4.5h4.5",
]);

// ── security and people ─────────────────────────────────────────────────────────────────────
const shield =
  "M12 3c2.1 1.5 4.6 2.4 7.5 2.625V12c0 4.5-3 7.5-7.5 9-4.5-1.5-7.5-4.5-7.5-9V5.625C7.4 5.4 9.9 4.5 12 3Z";

export const ShieldIcon = /* @__PURE__ */ createIcon("shield", [shield]);

export const ShieldAlertIcon = /* @__PURE__ */ createIcon("shield-alert", [
  shield,
  "M12 8.25v4.5",
  ["circle", { cx: 12, cy: 16.125, r: 1.125, fill: "currentColor", stroke: "none" }],
]);

export const ShieldCheckIcon = /* @__PURE__ */ createIcon("shield-check", [
  shield,
  "M9 12l2.25 2.25 4.5-4.5",
]);

export const KeyIcon = /* @__PURE__ */ createIcon("key", [
  ["circle", { cx: 15.375, cy: 8.625, r: 5.25 }],
  "M11.66 12.34 3.75 20.25",
  "M6.75 17.25 9 19.5",
  "M9 15l1.875 1.875",
  ["circle", { cx: 16.5, cy: 7.5, r: 1.125, fill: "currentColor", stroke: "none" }],
]);

export const LockIcon = /* @__PURE__ */ createIcon("lock", [
  ["rect", { x: 4.5, y: 10.5, width: 15, height: 10.5, rx: 2.25 }],
  "M7.5 10.5V7.5a4.5 4.5 0 0 1 9 0v3",
  "M12 14.625v2.25",
]);

export const UnlockIcon = /* @__PURE__ */ createIcon("unlock", [
  ["rect", { x: 4.5, y: 10.5, width: 15, height: 10.5, rx: 2.25 }],
  "M7.5 10.5V7.5a4.5 4.5 0 0 1 8.73-1.54",
  "M12 14.625v2.25",
]);

export const EyeIcon = /* @__PURE__ */ createIcon("eye", [
  "M2.25 12C4.3 7.9 7.8 5.25 12 5.25s7.7 2.65 9.75 6.75c-2.05 4.1-5.55 6.75-9.75 6.75S4.3 16.1 2.25 12Z",
  ["circle", { cx: 12, cy: 12, r: 3 }],
]);

export const EyeOffIcon = /* @__PURE__ */ createIcon("eye-off", [
  "M9.6 5.5c.78-.17 1.58-.25 2.4-.25 4.2 0 7.7 2.65 9.75 6.75-.6 1.2-1.33 2.27-2.17 3.18",
  "M16.65 17.35c-1.4.9-2.98 1.4-4.65 1.4-4.2 0-7.7-2.65-9.75-6.75C3.2 10.1 4.55 8.5 6.15 7.35",
  "M14.12 14.12A3 3 0 0 1 9.88 9.88",
  "M3.75 3.75l16.5 16.5",
]);

export const UserIcon = /* @__PURE__ */ createIcon("user", [
  ["circle", { cx: 12, cy: 8.25, r: 3.75 }],
  "M4.875 20.25a7.5 7.5 0 0 1 14.25 0",
]);

export const UsersIcon = /* @__PURE__ */ createIcon("users", [
  ["circle", { cx: 9, cy: 8.25, r: 3.75 }],
  "M2.25 20.25a7.2 7.2 0 0 1 13.5 0",
  "M15 4.64a3.75 3.75 0 0 1 0 7.22",
  "M17.25 14.4a7.2 7.2 0 0 1 4.5 5.85",
]);

export const UserPlusIcon = /* @__PURE__ */ createIcon("user-plus", [
  ["circle", { cx: 9.75, cy: 8.25, r: 3.75 }],
  "M2.625 20.25a7.5 7.5 0 0 1 14.25 0",
  "M19.5 7.5v6",
  "M16.5 10.5h6",
]);

export const AtSignIcon = /* @__PURE__ */ createIcon("at-sign", [
  ["circle", { cx: 12, cy: 12, r: 3.75 }],
  "M15.75 8.25v4.875a2.625 2.625 0 0 0 5.25 0V12a9 9 0 1 0-3.53 7.15",
]);

export const MailIcon = /* @__PURE__ */ createIcon("mail", [
  ["rect", { x: 3, y: 5.25, width: 18, height: 13.5, rx: 2.25 }],
  "M3.75 7.5 11 12.4q1 .7 2 0l7.25-4.9",
]);

export const BellIcon = /* @__PURE__ */ createIcon("bell", [
  "M6 9.75a6 6 0 0 1 12 0c0 4.125 1.125 5.625 2.25 6.75H3.75C4.875 15.375 6 13.875 6 9.75Z",
  "M9.75 19.5a2.6 2.6 0 0 0 4.5 0",
]);

// ── agent powers ────────────────────────────────────────────────────────────────────────────
export const TerminalIcon = /* @__PURE__ */ createIcon("terminal", [
  ["rect", { x: 3, y: 3.75, width: 18, height: 16.5, rx: 3 }],
  "M7.5 9l3 3-3 3",
  "M12.75 15h3.75",
]);

export const CodeIcon = /* @__PURE__ */ createIcon("code", [
  "M8.25 7.5 3.75 12l4.5 4.5",
  "M15.75 7.5l4.5 4.5-4.5 4.5",
  "M13.875 5.25 10.125 18.75",
]);

const file =
  "M14.25 3H7.5a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h9a2.25 2.25 0 0 0 2.25-2.25V7.5Z";
const fileFold = "M14.25 3v3.375c0 .62.5 1.125 1.125 1.125h3.375";

export const FileReadIcon = /* @__PURE__ */ createIcon("file-read", [
  file,
  fileFold,
  "M8.625 12.75h6.75",
  "M8.625 16.5h4.5",
]);

export const FileWriteIcon = /* @__PURE__ */ createIcon("file-write", [
  "M5.25 12V5.25A2.25 2.25 0 0 1 7.5 3h6.75l4.5 4.5v11.25A2.25 2.25 0 0 1 16.5 21h-3.75",
  fileFold,
  "M9.94 13.31a1.59 1.59 0 0 1 2.25 2.25l-4.32 4.32-3 .75.75-3Z",
]);

export const GlobeIcon = /* @__PURE__ */ createIcon("globe", [
  ["circle", { cx: 12, cy: 12, r: 9 }],
  "M12 3a13.5 13.5 0 0 1 0 18 13.5 13.5 0 0 1 0-18Z",
  "M3 12h18",
]);

export const DatabaseIcon = /* @__PURE__ */ createIcon("database", [
  ["ellipse", { cx: 12, cy: 6, rx: 7.5, ry: 3 }],
  "M4.5 6v12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3V6",
  "M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3",
]);

export const DatabaseZapIcon = /* @__PURE__ */ createIcon("database-zap", [
  ["ellipse", { cx: 12, cy: 6, rx: 7.5, ry: 3 }],
  "M4.5 6v12c0 1.66 3.36 3 7.5 3",
  "M19.5 6v4.5",
  "M4.5 12c0 1.66 3.36 3 7.5 3",
  "M18.75 12.75 15.75 17.25h4.5l-3 4.5",
]);

export const ServerIcon = /* @__PURE__ */ createIcon("server", [
  ["rect", { x: 3, y: 3.75, width: 18, height: 6.75, rx: 2.25 }],
  ["rect", { x: 3, y: 13.5, width: 18, height: 6.75, rx: 2.25 }],
  "M6.75 7.125h.01",
  "M6.75 16.875h.01",
]);

export const TrashIcon = /* @__PURE__ */ createIcon("trash", [
  "M3.75 6.75h16.5",
  "M9 6.75v-1.5a1.5 1.5 0 0 1 1.5-1.5h3a1.5 1.5 0 0 1 1.5 1.5v1.5",
  "M6 6.75l.79 11.4a2.25 2.25 0 0 0 2.24 2.1h5.94a2.25 2.25 0 0 0 2.24-2.1L18 6.75",
  "M10.125 10.5v6",
  "M13.875 10.5v6",
]);

export const RocketIcon = /* @__PURE__ */ createIcon("rocket", [
  [
    "path",
    {
      d: "M12 2.25c2.6 1.9 3.75 4.9 3.75 8.25v5.25h-7.5V10.5c0-3.35 1.15-6.35 3.75-8.25Z",
      transform: "rotate(45 12 12)",
    },
  ],
  ["circle", { cx: 12, cy: 9, r: 1.5, transform: "rotate(45 12 12)" }],
  [
    "path",
    {
      d: "M8.25 11.25 6 13.5v3.75l2.25-1.5M15.75 11.25 18 13.5v3.75l-2.25-1.5",
      transform: "rotate(45 12 12)",
    },
  ],
  ["path", { d: "M10.5 18.75 12 21.75l1.5-3", transform: "rotate(45 12 12)" }],
]);

export const GitBranchIcon = /* @__PURE__ */ createIcon("git-branch", [
  "M6.75 4.5v11.25",
  ["circle", { cx: 6.75, cy: 18, r: 2.25 }],
  ["circle", { cx: 17.25, cy: 6.75, r: 2.25 }],
  "M17.25 9v.75A8.25 8.25 0 0 1 9 18",
]);

export const GitMergeIcon = /* @__PURE__ */ createIcon("git-merge", [
  ["circle", { cx: 6.75, cy: 6.75, r: 2.25 }],
  "M6.75 9v11.25",
  ["circle", { cx: 17.25, cy: 15.75, r: 2.25 }],
  "M6.75 9a6.75 6.75 0 0 0 6.75 6.75H15",
]);

export const GitCommitIcon = /* @__PURE__ */ createIcon("git-commit", [
  ["circle", { cx: 12, cy: 12, r: 3.75 }],
  "M3 12h5.25",
  "M15.75 12H21",
]);

export const ForcePushIcon = /* @__PURE__ */ createIcon("force-push", [
  "M9.75 20.25v-15",
  "M5.25 9.75l4.5-4.5 4.5 4.5",
  "M18.75 5.25v8.25",
  ["circle", { cx: 18.75, cy: 18, r: 1.125, fill: "currentColor", stroke: "none" }],
]);

export const PackageIcon = /* @__PURE__ */ createIcon("package", [
  "M11.28 3.02A1.5 1.5 0 0 1 12.72 3.02L19.47 6.7A1.5 1.5 0 0 1 20.25 8.02L20.25 15.98A1.5 1.5 0 0 1 19.47 17.3L12.72 20.98A1.5 1.5 0 0 1 11.28 20.98L4.53 17.3A1.5 1.5 0 0 1 3.75 15.98L3.75 8.02A1.5 1.5 0 0 1 4.53 6.7Z",
  "M4.1 7.3 12 11.625l7.9-4.325",
  "M12 11.625v9.6",
  "M7.875 4.875l8.25 4.5",
]);

export const ZapIcon = /* @__PURE__ */ createIcon("zap", [
  "M13.32 4.24A.6 .6 0 0 0 12.25 3.81L5.8 11.88A1 1 0 0 0 6.58 13.5L10.81 13.5A.4 .4 0 0 1 11.21 13.94L10.68 19.76A.6 .6 0 0 0 11.75 20.19L18.2 12.12A1 1 0 0 0 17.42 10.5L13.19 10.5A.4 .4 0 0 1 12.79 10.06Z",
]);

// ── platform and things ─────────────────────────────────────────────────────────────────────
export const FlagIcon = /* @__PURE__ */ createIcon("flag", [
  "M5.25 21V3.75",
  "M5.25 4.5C6.6 3.75 7.85 3.375 9 3.375c2.625 0 4.125 1.875 6.75 1.875 1.15 0 2.4-.375 3.75-1.125v9.75c-1.35.75-2.6 1.125-3.75 1.125-2.625 0-4.125-1.875-6.75-1.875-1.15 0-2.4.375-3.75 1.125",
]);

export const FlaskIcon = /* @__PURE__ */ createIcon("flask", [
  "M9.75 3v5.03c0 .4-.1.79-.3 1.13L4.37 17.9a2.25 2.25 0 0 0 1.95 3.35h11.36a2.25 2.25 0 0 0 1.95-3.35l-5.08-8.74a2.25 2.25 0 0 1-.3-1.13V3",
  "M8.25 3h7.5",
  "M6.4 14.25h11.2",
]);

export const ActivityIcon = /* @__PURE__ */ createIcon("activity", [
  "M2.25 12h3.75l3-7.5 6 15 3-7.5h3.75",
]);

export const HeartPulseIcon = /* @__PURE__ */ createIcon("heart-pulse", [
  "M12 20.25 4.54 12.02A4.5 4.5 0 1 1 12 7.2a4.5 4.5 0 1 1 7.46 4.82Z",
  "M7.5 12.75h1.5l1.5-2.25 2.25 4.5 1.5-2.25h2.25",
]);

export const WebhookIcon = /* @__PURE__ */ createIcon("webhook", [
  "M12 6.75 14.89 12.11C15.31 12.9 16.3 12.75 17.25 12.75a3.75 3.75 0 0 1 0 7.5",
  "M17.25 16.5H11.25C10.75 16.5 10.4 17.5 10.2 17.97A3.75 3.75 0 0 1 3.23 15.22",
  "M6.75 16.5 9.75 11.25C10 10.81 9.08 9.17 8.82 8.74A3.75 3.75 0 1 1 15.3 4.95",
]);

export const RadioIcon = /* @__PURE__ */ createIcon("radio", [
  ["circle", { cx: 12, cy: 12, r: 1.875 }],
  "M8.82 15.18a4.5 4.5 0 0 1 0-6.36",
  "M15.18 8.82a4.5 4.5 0 0 1 0 6.36",
  "M6.17 17.83a8.25 8.25 0 0 1 0-11.66",
  "M17.83 6.17a8.25 8.25 0 0 1 0 11.66",
]);

export const SparkleIcon = /* @__PURE__ */ createIcon("sparkle", [
  "M12 3q.75 8.25 9 9-8.25.75-9 9-.75-8.25-9-9 8.25-.75 9-9Z",
]);

export const BotIcon = /* @__PURE__ */ createIcon("bot", [
  ["rect", { x: 4.5, y: 8.25, width: 15, height: 11.25, rx: 3 }],
  "M12 8.25V6",
  ["circle", { cx: 12, cy: 4.5, r: 1.5 }],
  "M9.375 12.75v1.5",
  "M14.625 12.75v1.5",
  "M2.25 13.125v1.5",
  "M21.75 13.125v1.5",
]);

export const LaptopIcon = /* @__PURE__ */ createIcon("laptop", [
  ["rect", { x: 4.5, y: 4.5, width: 15, height: 10.5, rx: 2.25 }],
  "M2.25 18.75h19.5",
]);

export const CloudIcon = /* @__PURE__ */ createIcon("cloud", [
  "M17.25 18H9a6 6 0 1 1 5.81-7.5h2.44a3.75 3.75 0 0 1 0 7.5Z",
]);

export const FolderIcon = /* @__PURE__ */ createIcon("folder", [
  "M3 6.75A2.25 2.25 0 0 1 5.25 4.5h3.4c.71 0 1.37.33 1.8.9l1.05 1.35h7.25A2.25 2.25 0 0 1 21 9v8.25a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 17.25Z",
]);

export const LinkIcon = /* @__PURE__ */ createIcon("link", [
  "M9.75 7.5H7.5a4.5 4.5 0 0 0 0 9h2.25",
  "M14.25 7.5h2.25a4.5 4.5 0 0 1 0 9h-2.25",
  "M8.25 12h7.5",
]);

export const PlugIcon = /* @__PURE__ */ createIcon("plug", [
  "M9 3v4.5",
  "M15 3v4.5",
  "M6 7.5h12V12a4.5 4.5 0 0 1-4.5 4.5h-3A4.5 4.5 0 0 1 6 12Z",
  "M12 16.5V21",
]);

export const UnplugIcon = /* @__PURE__ */ createIcon("unplug", [
  [
    "path",
    {
      d: "M12 3.75V1.5M8.25 9h7.5V6.75a3 3 0 0 0-3-3h-1.5a3 3 0 0 0-3 3Z",
      transform: "rotate(45 12 12)",
    },
  ],
  [
    "path",
    {
      d: "M9.75 14.25V12M14.25 14.25V12M7.5 14.25h9v1.5a3.75 3.75 0 0 1-3.75 3.75h-1.5A3.75 3.75 0 0 1 7.5 15.75ZM12 19.5v3",
      transform: "rotate(45 12 12)",
    },
  ],
]);

export const MessageIcon = /* @__PURE__ */ createIcon("message", [
  "M3.75 6.75a3 3 0 0 1 3-3h10.5a3 3 0 0 1 3 3v7.5a3 3 0 0 1-3 3H9l-4.05 3.04a.75.75 0 0 1-1.2-.6Z",
]);

export const PencilIcon = /* @__PURE__ */ createIcon("pencil", [
  [
    "path",
    { d: "M9.75 17.25V5.25a2.25 2.25 0 0 1 4.5 0v12L12 21Z", transform: "rotate(45 12 12)" },
  ],
  ["path", { d: "M9.75 7.5h4.5", transform: "rotate(45 12 12)" }],
]);

export const CopyIcon = /* @__PURE__ */ createIcon("copy", [
  ["rect", { x: 8.25, y: 8.25, width: 12, height: 12, rx: 2.25 }],
  "M15.75 8.25V6a2.25 2.25 0 0 0-2.25-2.25H6A2.25 2.25 0 0 0 3.75 6v7.5A2.25 2.25 0 0 0 6 15.75h2.25",
]);

export const DownloadIcon = /* @__PURE__ */ createIcon("download", [
  "M12 3.75V15",
  "M7.5 10.5 12 15l4.5-4.5",
  "M3.75 15.75V18A2.25 2.25 0 0 0 6 20.25h12A2.25 2.25 0 0 0 20.25 18v-2.25",
]);

export const ExternalLinkIcon = /* @__PURE__ */ createIcon("external-link", [
  "M14.25 3.75h6v6",
  "M20.25 3.75 11.25 12.75",
  "M18 13.5V18a2.25 2.25 0 0 1-2.25 2.25H6A2.25 2.25 0 0 1 3.75 18V8.25A2.25 2.25 0 0 1 6 6h4.5",
]);

// ── arrows and chevrons ─────────────────────────────────────────────────────────────────────
export const ChevronUpIcon = /* @__PURE__ */ createIcon("chevron-up", [
  "M6.75 14.625 12 9.375l5.25 5.25",
]);
export const ChevronDownIcon = /* @__PURE__ */ createIcon("chevron-down", [
  "M6.75 9.375 12 14.625l5.25-5.25",
]);
export const ChevronLeftIcon = /* @__PURE__ */ createIcon("chevron-left", [
  "M14.625 6.75 9.375 12l5.25 5.25",
]);
export const ChevronRightIcon = /* @__PURE__ */ createIcon("chevron-right", [
  "M9.375 6.75 14.625 12l-5.25 5.25",
]);
export const ChevronUpDownIcon = /* @__PURE__ */ createIcon("chevron-up-down", [
  "M8.25 9 12 5.25 15.75 9",
  "M8.25 15 12 18.75 15.75 15",
]);

export const ArrowUpIcon = /* @__PURE__ */ createIcon("arrow-up", [
  "M12 19.5v-15",
  "M6.75 9.75 12 4.5l5.25 5.25",
]);
export const ArrowDownIcon = /* @__PURE__ */ createIcon("arrow-down", [
  "M12 4.5v15",
  "M6.75 14.25 12 19.5l5.25-5.25",
]);
export const ArrowLeftIcon = /* @__PURE__ */ createIcon("arrow-left", [
  "M19.5 12h-15",
  "M9.75 6.75 4.5 12l5.25 5.25",
]);
export const ArrowRightIcon = /* @__PURE__ */ createIcon("arrow-right", [
  "M4.5 12h15",
  "M14.25 6.75 19.5 12l-5.25 5.25",
]);
export const ArrowUpRightIcon = /* @__PURE__ */ createIcon("arrow-up-right", [
  "M6.75 17.25 17.25 6.75",
  "M8.25 6.75h9v9",
]);

export const PlusIcon = /* @__PURE__ */ createIcon("plus", ["M12 5.25v13.5", "M5.25 12h13.5"]);
export const MinusIcon = /* @__PURE__ */ createIcon("minus", ["M5.25 12h13.5"]);
