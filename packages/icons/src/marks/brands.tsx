import { createMark } from "./mark.tsx";

/** GitHub: the disc with the Octocat cut out of it. */
export const GithubMark = /* @__PURE__ */ createMark("GithubMark", ({ color }) => (
  <path
    fill={color ? "#F0F6FC" : "currentColor"}
    d="M9.75 22.26A10.5 10.5 0 1 1 14.25 22.26V19.25C14.25 18.1 13.95 17.35 13.5 16.95C16.2 16.6 18.75 15.4 18.75 11.25C18.75 10 18.35 8.95 17.65 8.15C17.85 7.6 18.2 6.35 17.5 4.85C17.5 4.85 16.45 4.55 14.6 5.8C13.75 5.55 12.9 5.45 12 5.45C11.1 5.45 10.25 5.55 9.4 5.8C7.55 4.55 6.5 4.85 6.5 4.85C5.8 6.35 6.15 7.6 6.35 8.15C5.65 8.95 5.25 10 5.25 11.25C5.25 15.4 7.8 16.6 10.5 16.95C10.1 17.3 9.85 17.85 9.78 18.45C8.6 18.95 7.2 19 6.35 17.6C6 17 5.5 16.5 4.75 16.4C4.3 16.35 4.3 16.75 4.7 17C5.2 17.3 5.45 17.8 5.7 18.4C6.15 19.5 7.5 20.25 9.75 19.85Z"
  />
));

const flagsmithF =
  "M3.3 9.9C3 6 4.6 3.9 9 3.6L21.1 3C20.6 5.3 18.9 6.9 15.8 7.25L8.4 7.95C5.9 8.2 4.2 8.8 3.3 9.9ZM3.3 21V14.6A5.5 5.5 0 0 1 8.8 9.1H17.3V13.9H9.2V21Z";

/** The Flagsmith "F" (top arm a waving pennant). `color` sets it white in Flagsmith's tile. */
export const FlagsmithMark = /* @__PURE__ */ createMark("FlagsmithMark", ({ color }) =>
  color ? (
    <>
      <rect width="24" height="24" rx="5.25" fill="#7B51FB" />
      <g fill="#FFF" transform="translate(4.2 4.2) scale(.65)">
        <path d={flagsmithF} />
      </g>
    </>
  ) : (
    <path fill="currentColor" d={flagsmithF} />
  ),
);
