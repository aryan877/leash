/**
 * Every name `@leash/icons` ships, grouped by entry point. Code against these.
 *
 *   import { SearchIcon, LeashMark, createIcon, type IconProps } from "@leash/icons";
 *   import { ClaudeMark, agentMark, AgentMarkTile, type AgentTool } from "@leash/icons/marks";
 *   import { InboxZeroIllustration } from "@leash/icons/illustrations";
 *
 * UI icons: `{ size = 16, strokeWidth = 1.5, className, title, ...svgProps }`, `currentColor`,
 * `aria-hidden` unless `title` is given. Every icon also carries `className="leash-icon"` plus
 * `data-icon="<kebab-name>"`. LoaderIcon does not animate on its own: pass
 * `className="motion-safe:animate-spin"` (or any CSS rotation) to spin it.
 *
 * Marks: `{ size = 16, variant = "color" | "mono", className, title, ...svgProps }`.
 * `mono` paints with `currentColor`. `agentMark(tool)` returns the right mark component, and
 * `<AgentMarkTile tool="claude-code" size={20 | 28 | 40} />` wraps one in a bordered tile.
 */

/** `@leash/icons` (UI set, 24×24, 1.5 stroke). */
export const iconNames = [
  // shell and navigation
  "SearchIcon",
  "CommandIcon",
  "SidebarLeftIcon",
  "SidebarRightIcon",
  "InspectorIcon",
  "InboxIcon",
  "KeyboardIcon",
  "CornerDownLeftIcon",
  "MoreHorizontalIcon",
  "MoreVerticalIcon",
  "FilterIcon",
  "SettingsIcon",
  "SlidersIcon",
  "LogOutIcon",
  // decisions and status
  "HandIcon",
  "BadgeCheckIcon",
  "CheckIcon",
  "CheckCheckIcon",
  "XIcon",
  "BanIcon",
  "CheckCircleIcon",
  "XCircleIcon",
  "AlertTriangleIcon",
  "InfoIcon",
  "HelpCircleIcon",
  "CircleDotIcon",
  "CircleDashedIcon",
  "LoaderIcon",
  // time
  "ClockIcon",
  "TimerIcon",
  "HourglassIcon",
  "HistoryIcon",
  // control
  "StopIcon",
  "PowerIcon",
  "PlayIcon",
  "PauseIcon",
  "RefreshIcon",
  "ResetIcon",
  // security and people
  "ShieldIcon",
  "ShieldAlertIcon",
  "ShieldCheckIcon",
  "KeyIcon",
  "LockIcon",
  "UnlockIcon",
  "EyeIcon",
  "EyeOffIcon",
  "UserIcon",
  "UsersIcon",
  "UserPlusIcon",
  "AtSignIcon",
  "MailIcon",
  "BellIcon",
  // agent powers
  "TerminalIcon",
  "CodeIcon",
  "FileReadIcon",
  "FileWriteIcon",
  "GlobeIcon",
  "DatabaseIcon",
  "DatabaseZapIcon",
  "ServerIcon",
  "TrashIcon",
  "RocketIcon",
  "GitBranchIcon",
  "GitMergeIcon",
  "GitCommitIcon",
  "ForcePushIcon",
  "PackageIcon",
  "ZapIcon",
  // platform and things
  "FlagIcon",
  "FlaskIcon",
  "ActivityIcon",
  "HeartPulseIcon",
  "WebhookIcon",
  "RadioIcon",
  "SparkleIcon",
  "BotIcon",
  "LaptopIcon",
  "CloudIcon",
  "FolderIcon",
  "LinkIcon",
  "PlugIcon",
  "UnplugIcon",
  "MessageIcon",
  "PencilIcon",
  "CopyIcon",
  "DownloadIcon",
  "ExternalLinkIcon",
  // arrows and chevrons
  "ChevronUpIcon",
  "ChevronDownIcon",
  "ChevronLeftIcon",
  "ChevronRightIcon",
  "ChevronUpDownIcon",
  "ArrowUpIcon",
  "ArrowDownIcon",
  "ArrowLeftIcon",
  "ArrowRightIcon",
  "ArrowUpRightIcon",
  "PlusIcon",
  "MinusIcon",
] as const;

/** `@leash/icons/marks` (also re-exported from `@leash/icons`: LeashMark, LeashWordmark). */
export const markNames = [
  "ClaudeMark",
  "OpenAIMark",
  "CodexMark",
  "CursorMark",
  "GeminiMark",
  "CopilotMark",
  "OpenCodeMark",
  "AntigravityMark",
  "GenericAgentMark",
  "GithubMark",
  "FlagsmithMark",
  "LeashMark",
  "LeashWordmark",
] as const;

/** Non-component exports of `@leash/icons/marks`. */
export const markHelpers = ["agentMark", "AgentMarkTile", "agentTools", "agentToolLabels"] as const;

/** `@leash/icons/illustrations` (120×80, stroke-only, currentColor + one accent). */
export const illustrationNames = [
  "NoSessionsIllustration",
  "InboxZeroIllustration",
  "NotConnectedIllustration",
  "NoTokensIllustration",
] as const;

export type IconName = (typeof iconNames)[number];
export type MarkName = (typeof markNames)[number];
export type IllustrationName = (typeof illustrationNames)[number];
