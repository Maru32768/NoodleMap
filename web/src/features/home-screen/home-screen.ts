import { toaster } from "@/components/ui/toaster.tsx";
import { ADMIN_PATH } from "@/utils/path.ts";
import { useEffect, useState, useSyncExternalStore } from "react";

/** How this browser adds the app to the home screen: its own dialog, or the share menu. */
type HomeScreenWay = "prompt" | "share";

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

export const SHARE_MENU_STEP =
  "共有メニューから｢ホーム画面に追加｣を選んでください。";
const HINT_KEY = "nm:home-screen-hint";
// Apps' built-in browsers made on WKWebView (LINE, Instagram...) lack Safari's `Version/` and cannot add to
// the home screen. SFSafariViewController sends Safari's user agent, so it gets the steps it lacks too.
const IPHONE_SAFARI = /\b(iPhone|iPod)\b.*\bVersion\/[\d.]+.*\bSafari\//;

let installPrompt: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
let returning = false;
// Also keeps the hint to one per page load when storage is unavailable.
let shown = false;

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

function handleInstallPrompt(event: Event) {
  const { pathname } = location;
  // The admin pages' event installs the admin app, which the map's buttons must not offer.
  if (pathname === ADMIN_PATH || pathname.startsWith(`${ADMIN_PATH}/`)) {
    return;
  }
  // Keeps Chrome's own install bar off the first visit; the hint comes later.
  event.preventDefault();
  setInstallPrompt(event as InstallPromptEvent);
}

function handleAppInstalled() {
  setInstallPrompt(null);
}

/**
 * Call once per page load, before rendering. Chrome fires `beforeinstallprompt` once, maybe before React
 * mounts, and the search page can unmount and mount again, so a first visit is told apart here.
 */
export function startHomeScreenHint() {
  returning = readHint() !== null;
  shown = false;
  if (!returning) {
    writeHint("visited");
  }
  window.addEventListener("beforeinstallprompt", handleInstallPrompt);
  window.addEventListener("appinstalled", handleAppInstalled);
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

function takeHintTurn() {
  if (shown || readHint() === "shown") {
    return false;
  }
  shown = true;
  writeHint("shown");
  return true;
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
  const [viewedShop, setViewedShop] = useState(false);
  if (shopShown && !viewedShop) {
    setViewedShop(true);
  }

  useEffect(() => {
    if (!active || !way || shopOpen) {
      // A hint on screen must not cover a shop or another page, nor offer a used install prompt.
      toaster.dismiss(HINT_KEY);
      return;
    }
    if (!(returning || viewedShop) || !takeHintTurn()) {
      return;
    }
    toaster.create({
      id: HINT_KEY,
      type: "info",
      title: "ホーム画面に追加すると、地図をアプリのように開けます",
      description: way === "share" ? SHARE_MENU_STEP : undefined,
      action:
        way === "prompt"
          ? { label: "追加する", onClick: promptInstall }
          : undefined,
      // Shown only once, so it waits for the user instead of timing out unseen.
      duration: Infinity,
      meta: { closable: true },
    });
  }, [active, way, shopOpen, viewedShop]);
}
