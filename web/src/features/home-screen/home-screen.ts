import { toaster } from "@/components/ui/toaster.tsx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** How this browser adds the app to the home screen: its own dialog, or the share menu. */
export type HomeScreenWay = "prompt" | "share";

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

const HINT_KEY = "nm:home-screen-hint";
// Other apps' built-in browsers (LINE, Instagram...) lack Safari's `Version/` and cannot add to the home screen.
const IPHONE_SAFARI = /\b(iPhone|iPod)\b.*\bVersion\/[\d.]+.*\bSafari\//;

let installPrompt: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function setInstallPrompt(event: InstallPromptEvent | null) {
  installPrompt = event;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Call before rendering: Chrome fires `beforeinstallprompt` once per page load, maybe before React mounts. */
export function listenForInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (event) => {
    // Keeps Chrome's own install bar off the first visit; the hint comes later.
    event.preventDefault();
    setInstallPrompt(event as InstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => setInstallPrompt(null));
}

export function promptInstall() {
  const event = installPrompt;
  // An event opens the install dialog only once.
  setInstallPrompt(null);
  event?.prompt().catch(() => {});
}

export function useHomeScreenWay(): HomeScreenWay | null {
  const prompt = useSyncExternalStore(subscribe, () => installPrompt);
  if (window.matchMedia("(display-mode: standalone)").matches) {
    return null;
  }
  if (prompt) {
    return "prompt";
  }
  return IPHONE_SAFARI.test(navigator.userAgent) ? "share" : null;
}

function readHint() {
  try {
    return localStorage.getItem(HINT_KEY);
  } catch {
    return null;
  }
}

function writeHint(value: "visited" | "shown") {
  try {
    localStorage.setItem(HINT_KEY, value);
  } catch {
    // Storage can be unavailable in restricted browsing modes.
  }
}

/**
 * Suggests adding the app to the home screen once, while no shop is open:
 * on a later visit, or on the first one after a shop has been viewed.
 * Someone arriving from a shared shop link came for that shop, not for the app.
 * `shopOpen` covers a selected shop still loading; `shopShown`, one on screen.
 */
export function useHomeScreenHint(
  active: boolean,
  shopOpen: boolean,
  shopShown: boolean,
) {
  const way = useHomeScreenWay();
  const [returning] = useState(() => readHint() !== null);
  const [viewedShop, setViewedShop] = useState(false);
  if (shopShown && !viewedShop) {
    setViewedShop(true);
  }
  // Also keeps the hint to one per page load when storage is unavailable.
  const shown = useRef(false);

  useEffect(() => {
    if (readHint() === null) {
      writeHint("visited");
    }
  }, []);

  useEffect(() => {
    if (!active || !way || shopOpen) {
      // A hint on screen must not cover a shop or another page, nor offer a used install prompt.
      toaster.dismiss(HINT_KEY);
      return;
    }
    if (!(returning || viewedShop) || shown.current || readHint() === "shown") {
      return;
    }
    shown.current = true;
    writeHint("shown");
    toaster.create({
      id: HINT_KEY,
      type: "info",
      title: "ホーム画面に追加すると、地図をアプリのように開けます",
      description:
        way === "share"
          ? "共有メニューから｢ホーム画面に追加｣を選んでください。"
          : undefined,
      action:
        way === "prompt"
          ? { label: "追加する", onClick: promptInstall }
          : undefined,
      duration: 15_000,
      meta: { closable: true },
    });
  }, [active, way, shopOpen, returning, viewedShop]);
}
