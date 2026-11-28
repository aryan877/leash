/**
 * Agent marks, redrawn on our 24 grid for nominative "works with" use. Each keeps the official
 * mark's geometry (ray count, knot, cube, star, goggles, frame, arch) but is simplified so it
 * stays crisp at 16px. `variant="mono"` paints everything with `currentColor`.
 */
import { createMark } from "./mark.tsx";

/** Claude: the coral spark, thirteen tapered rays of uneven length and spacing. */
export const ClaudeMark = /* @__PURE__ */ createMark("ClaudeMark", ({ color }) => (
  <path
    fill={color ? "#D97757" : "currentColor"}
    d="M12.41 12.59L12.93 2.48A1.1 1.1 0 0 0 10.73 2.52L11.61 12.61ZM12.06 12.72L16.41 6.1A1 1 0 0 0 14.66 5.13L11.36 12.33ZM11.73 12.67L20.06 7.95A1.15 1.15 0 0 0 18.78 6.04L11.28 12ZM11.46 12.48L18.77 12.06A1 1 0 0 0 18.5 10.08L11.35 11.69ZM11.3 12.18L20.47 16.13A1.15 1.15 0 0 0 21.22 13.96L11.56 11.43ZM11.3 11.85L16.49 18.16A1.05 1.05 0 0 0 18 16.7L11.87 11.29ZM11.47 11.51L13.07 21.06A1.15 1.15 0 0 0 15.31 20.5L12.24 11.32ZM11.73 11.33L9.65 18.25A1 1 0 0 0 11.61 18.66L12.52 11.5ZM12.05 11.28L5.21 18.82A1.15 1.15 0 0 0 7.03 20.23L12.68 11.77ZM12.39 11.39L5.13 13.91A1.05 1.05 0 0 0 5.99 15.83L12.71 12.12ZM12.61 11.61L2.82 10.74A1.1 1.1 0 0 0 2.78 12.94L12.59 12.41ZM12.72 11.95L6.44 7.63A1 1 0 0 0 5.44 9.37L12.32 12.65ZM12.66 12.3L8.34 3.97A1.15 1.15 0 0 0 6.39 5.19L11.98 12.72Z"
  />
));

/**
 * OpenAI: the knot. Six identical bands (lobe arc, tangent leg, 60° corner, inner side), each
 * tucking under its neighbour; one colour, so the weave reads from where bands end.
 */
export const OpenAIMark = /* @__PURE__ */ createMark("OpenAIMark", ({ color }) => (
  <path
    stroke={color ? "#F5F5F5" : "currentColor"}
    strokeWidth={1.5}
    strokeLinejoin="round"
    d="M14.67 3.82A4.75 4.75 0 0 0 6.11 6.66L6.11 12.13L12 15.52M20.42 10.22A4.75 4.75 0 0 0 13.68 4.23L8.95 6.97L8.95 13.76M17.75 18.4A4.75 4.75 0 0 0 19.56 9.57L14.83 6.84L8.95 10.24M9.33 20.18A4.75 4.75 0 0 0 17.89 17.34L17.89 11.87L12 8.48M3.58 13.78A4.75 4.75 0 0 0 10.32 19.77L15.05 17.03L15.05 10.24M6.25 5.6A4.75 4.75 0 0 0 4.44 14.43L9.17 17.16L15.05 13.76"
  />
));

/** Codex is OpenAI's agent; it wears the OpenAI knot. */
export const CodexMark = OpenAIMark;

const cursorBody =
  "M11.2 1.96A1.6 1.6 0 0 1 12.8 1.96L20.29 6.29A1.6 1.6 0 0 1 21.09 7.67L21.09 16.33A1.6 1.6 0 0 1 20.29 17.71L12.8 22.04A1.6 1.6 0 0 1 11.2 22.04L3.71 17.71A1.6 1.6 0 0 1 2.91 16.33L2.91 7.67A1.6 1.6 0 0 1 3.71 6.29ZM5.98 8.52A.5 .5 0 0 1 6.23 7.59L18.77 7.59A.5 .5 0 0 1 19.21 8.34L12.93 19.2A.5 .5 0 0 1 12 18.95L12 12.17A.3 .3 0 0 0 11.85 11.91Z";

/** Cursor: the isometric cube with the pointer cut through its top and right faces. */
export const CursorMark = /* @__PURE__ */ createMark("CursorMark", ({ color, id }) => (
  <>
    {color ? (
      <defs>
        <clipPath id={`${id}c`}>
          <path clipRule="evenodd" d={cursorBody} />
        </clipPath>
      </defs>
    ) : null}
    <path fill={color ? "#EDECEC" : "currentColor"} fillRule="evenodd" d={cursorBody} />
    {color ? (
      <g clipPath={`url(#${id}c)`} fill="#000">
        <path fillOpacity={0.3} d="M2.9 6.75 12 12v10.5L2.9 17.25Z" />
        <path fillOpacity={0.14} d="M21.1 6.75v10.5L12 22.5V12Z" />
      </g>
    ) : null}
  </>
));

/** Gemini: the four-point star, sides drawn as quarter circles from each corner. */
export const GeminiMark = /* @__PURE__ */ createMark("GeminiMark", ({ color, id }) => (
  <>
    {color ? (
      <defs>
        <linearGradient id={`${id}g`} x1="3" y1="21" x2="21" y2="3" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#1C7DFF" />
          <stop offset=".45" stopColor="#6F7CEB" />
          <stop offset=".75" stopColor="#B06AB3" />
          <stop offset="1" stopColor="#E0605E" />
        </linearGradient>
      </defs>
    ) : null}
    <path
      fill={color ? `url(#${id}g)` : "currentColor"}
      d="M12 1.5A10.5 10.5 0 0 0 22.5 12 10.5 10.5 0 0 0 12 22.5 10.5 10.5 0 0 0 1.5 12 10.5 10.5 0 0 0 12 1.5Z"
    />
  </>
));

/** GitHub Copilot: the pilot head, two goggle lenses over a wide jaw with two eyes. */
export const CopilotMark = /* @__PURE__ */ createMark("CopilotMark", ({ color }) => (
  <g
    stroke={color ? "#F0F6FC" : "currentColor"}
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3.75 6.75A3.75 3.75 0 0 1 7.5 3h3A1.5 1.5 0 0 1 12 4.5v1.875A4.125 4.125 0 0 1 7.875 10.5H7.5a3.75 3.75 0 0 1-3.75-3.75Z" />
    <path d="M20.25 6.75A3.75 3.75 0 0 0 16.5 3h-3A1.5 1.5 0 0 0 12 4.5v1.875a4.125 4.125 0 0 0 4.125 4.125h.375a3.75 3.75 0 0 0 3.75-3.75Z" />
    <path d="M5.25 10.2v8.3M18.75 10.2v8.3" />
    <path d="M4.9 10.85 2.6 12.2a1.5 1.5 0 0 0-.85 1.35v2.6c0 .45.2.88.55 1.17C4.6 19.3 8 21 12 21s7.4-1.7 9.7-3.68c.35-.29.55-.72.55-1.17v-2.6a1.5 1.5 0 0 0-.85-1.35l-2.3-1.35" />
    <path d="M9.75 14.25v2.25M14.25 14.25v2.25" />
  </g>
));

/** OpenCode: the portrait frame with a split inner block. */
export const OpenCodeMark = /* @__PURE__ */ createMark("OpenCodeMark", ({ color }) => (
  <>
    <path
      fill={color ? "#F1ECEC" : "currentColor"}
      fillRule="evenodd"
      d="M4.5 2.25h15v19.5h-15ZM8.25 6v11.25h7.5V6Z"
    />
    <path
      fill={color ? "#4B4646" : "currentColor"}
      fillOpacity={color ? 1 : 0.45}
      d="M8.25 9.75h7.5v7.5h-7.5Z"
    />
  </>
));

/** Google Antigravity: the rising arch, a heavy crown over a narrow hollow, feet kicked out. */
export const AntigravityMark = /* @__PURE__ */ createMark("AntigravityMark", ({ color, id }) => {
  const arch =
    "M1.2 22.4C3.5 20.5 5.5 16 7 10 8.2 5 9.8 1.6 12 1.6S15.8 5 17 10c1.5 6 3.5 10.5 5.8 12.4.75.6.3 1.05-.9.7-2.4-.3-4.4-3.6-6.3-7.1-1-1.8-2.2-2.7-3.6-2.7s-2.6.9-3.6 2.7c-1.9 3.5-3.9 6.8-6.3 7.1-1.2.35-1.65-.1-.9-.7Z";
  return color ? (
    <>
      <defs>
        <linearGradient
          id={`${id}v`}
          x1="0"
          y1="1.6"
          x2="0"
          y2="23.2"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#F6A400" />
          <stop offset=".42" stopColor="#4285F4" />
          <stop offset="1" stopColor="#5AA2FF" />
        </linearGradient>
        <linearGradient id={`${id}h`} x1="5" y1="0" x2="19" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6CC24A" />
          <stop offset=".5" stopColor="#F6A400" />
          <stop offset="1" stopColor="#EA4335" />
        </linearGradient>
        <linearGradient id={`${id}f`} x1="0" y1="2" x2="0" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset=".1" stopColor="#FFF" />
          <stop offset="1" stopColor="#FFF" stopOpacity="0" />
        </linearGradient>
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect width="24" height="24" fill={`url(#${id}f)`} />
        </mask>
      </defs>
      <g transform="translate(1.2 1.08) scale(.9)">
        <path fill={`url(#${id}v)`} d={arch} />
        <path fill={`url(#${id}h)`} mask={`url(#${id}m)`} d={arch} />
      </g>
    </>
  ) : (
    <path fill="currentColor" transform="translate(1.2 1.08) scale(.9)" d={arch} />
  );
});

/** Any agent Leash does not have a mark for: a neutral bot head. */
export const GenericAgentMark = /* @__PURE__ */ createMark("GenericAgentMark", ({ color }) => (
  <>
    <path
      fill={color ? "#A1A1A1" : "currentColor"}
      fillRule="evenodd"
      d="M7.5 7.5h9a4.5 4.5 0 0 1 4.5 4.5v3.75a4.5 4.5 0 0 1-4.5 4.5h-9A4.5 4.5 0 0 1 3 15.75V12a4.5 4.5 0 0 1 4.5-4.5ZM9 11.625a1.125 1.125 0 0 0-1.125 1.125v1.5a1.125 1.125 0 0 0 2.25 0v-1.5A1.125 1.125 0 0 0 9 11.625Zm6 0a1.125 1.125 0 0 0-1.125 1.125v1.5a1.125 1.125 0 0 0 2.25 0v-1.5A1.125 1.125 0 0 0 15 11.625Z"
    />
    <path
      stroke={color ? "#A1A1A1" : "currentColor"}
      strokeWidth={1.5}
      strokeLinecap="round"
      d="M12 7.5V4.875"
    />
    <circle cx="12" cy="3.75" r="1.5" fill={color ? "#A1A1A1" : "currentColor"} />
  </>
));
