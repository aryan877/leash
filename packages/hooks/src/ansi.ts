/** Tiny ANSI helpers. Colour is on for a TTY or FORCE_COLOR, and off for NO_COLOR. */
const useColour = (): boolean => {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== "0") return true;
  return Boolean(process.stdout.isTTY);
};

const wrap =
  (open: number, close: number) =>
  (text: string): string =>
    useColour() ? `\u001b[${open}m${text}\u001b[${close}m` : text;

export const c = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  red: wrap(31, 39),
  green: wrap(32, 39),
  amber: wrap(33, 39),
  blue: wrap(34, 39),
  magenta: wrap(35, 39),
  cyan: wrap(36, 39),
  gray: wrap(90, 39),
  inverse: wrap(7, 27),
};
