"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePlatform } from "@/lib/platform";

/** What the focused page does for the single-key shortcuts (docs/REDESIGN.md, "Keyboard"). */
export interface PageShortcuts {
  next?: () => void;
  prev?: () => void;
  approve5?: () => void;
  approve15?: () => void;
  deny?: () => void;
  stop?: () => void;
  back?: () => void;
}

interface Shell {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  inspectorOpen: boolean;
  toggleInspector: () => void;
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  killOpen: boolean;
  setKillOpen: (open: boolean) => void;
  /** The page registers its own handlers; the last registration wins until it unmounts. */
  registerShortcuts: (handlers: PageShortcuts) => () => void;
  /** Session keys in sidebar order, for J/K outside the Inbox. */
  setSessionOrder: (keys: string[]) => void;
}

const ShellContext = createContext<Shell | null>(null);

export function useShell() {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error("useShell must be used inside the app shell");
  return ctx;
}

/** Registers this page's single-key shortcuts while it is mounted. */
export function usePageShortcuts(handlers: PageShortcuts) {
  const { registerShortcuts } = useShell();
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(
    () =>
      registerShortcuts({
        next: () => ref.current.next?.(),
        prev: () => ref.current.prev?.(),
        approve5: () => ref.current.approve5?.(),
        approve15: () => ref.current.approve15?.(),
        deny: () => ref.current.deny?.(),
        stop: () => ref.current.stop?.(),
        back: () => ref.current.back?.(),
      }),
    [registerShortcuts],
  );
}

const typing = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
};

const persisted = (key: string, fallback: boolean) => {
  if (typeof window === "undefined") return fallback;
  const v = window.localStorage.getItem(key);
  return v === null ? fallback : v === "1";
};

export function ShellProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { href } = usePlatform();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [killOpen, setKillOpen] = useState(false);
  const stack = useRef<PageShortcuts[]>([]);
  const order = useRef<string[]>([]);
  const gAt = useRef(0);

  // Restore panel preferences after mount (no layout shift on the server render).
  useEffect(() => {
    setSidebarOpen(persisted("leash.sidebar", true));
    setInspectorOpen(persisted("leash.inspector", true));
  }, []);
  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => {
      window.localStorage.setItem("leash.sidebar", open ? "0" : "1");
      return !open;
    });
  }, []);
  const toggleInspector = useCallback(() => {
    setInspectorOpen((open) => {
      window.localStorage.setItem("leash.inspector", open ? "0" : "1");
      return !open;
    });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close the mobile sheet on navigation
  useEffect(() => setMobileNavOpen(false), [pathname]);

  const registerShortcuts = useCallback((handlers: PageShortcuts) => {
    stack.current.push(handlers);
    return () => {
      stack.current = stack.current.filter((h) => h !== handlers);
    };
  }, []);
  const setSessionOrder = useCallback((keys: string[]) => {
    order.current = keys;
  }, []);

  const overlayOpen = paletteOpen || helpOpen || killOpen || mobileNavOpen;

  const stepSession = useCallback(
    (delta: number) => {
      const keys = order.current;
      if (keys.length === 0) return;
      const current = decodeURIComponent(pathname.split("/s/")[1] ?? "");
      const i = keys.indexOf(current);
      const next =
        keys[(i < 0 ? (delta > 0 ? -1 : 0) : i) + delta] ?? keys[delta > 0 ? 0 : keys.length - 1];
      if (next) router.push(href(`/s/${encodeURIComponent(next)}`));
    },
    [pathname, router, href],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (e.key === "Escape") {
        if (overlayOpen) return; // dialogs close themselves
        stack.current.at(-1)?.back?.();
        return;
      }
      if (typing(e.target) || overlayOpen) return;
      if (mod && e.key === ".") {
        e.preventDefault();
        setKillOpen(true);
        return;
      }
      if (mod && e.key.toLowerCase() === "i") {
        e.preventDefault();
        toggleInspector();
        return;
      }
      if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if (mod || e.altKey) return;
      const key = e.key;
      if (Date.now() - gAt.current < 900) {
        gAt.current = 0;
        const to = { i: "", a: "/activity", r: "/rules", e: "/experiment", s: "/settings" }[
          key.toLowerCase()
        ];
        if (to !== undefined) return router.push(href(to));
      }
      if (key === "g" || key === "G") {
        gAt.current = Date.now();
        return;
      }
      if (key === "?") {
        setHelpOpen(true);
        return;
      }
      const handlers = stack.current.at(-1);
      if (key === "j" || key === "J") {
        if (handlers?.next) handlers.next();
        else stepSession(1);
      } else if (key === "k" || key === "K") {
        if (handlers?.prev) handlers.prev();
        else stepSession(-1);
      } else if (key === "A" || (key === "a" && e.shiftKey)) handlers?.approve15?.();
      else if (key === "a") handlers?.approve5?.();
      else if (key === "d" || key === "D") handlers?.deny?.();
      else if (key === "s" || key === "S") handlers?.stop?.();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlayOpen, router, href, toggleInspector, toggleSidebar, stepSession]);

  const value = useMemo<Shell>(
    () => ({
      sidebarOpen,
      toggleSidebar,
      inspectorOpen,
      toggleInspector,
      mobileNavOpen,
      setMobileNavOpen,
      paletteOpen,
      setPaletteOpen,
      helpOpen,
      setHelpOpen,
      killOpen,
      setKillOpen,
      registerShortcuts,
      setSessionOrder,
    }),
    [
      sidebarOpen,
      toggleSidebar,
      inspectorOpen,
      toggleInspector,
      mobileNavOpen,
      paletteOpen,
      helpOpen,
      killOpen,
      registerShortcuts,
      setSessionOrder,
    ],
  );
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}
