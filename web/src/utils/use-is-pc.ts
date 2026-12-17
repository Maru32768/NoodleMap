import { useSyncExternalStore } from "react";

// Matches Chakra's default `md` breakpoint (48em = 768px) and index.css.
const PC_MEDIA_QUERY = "(min-width: 48em)";

function subscribePcMedia(onStoreChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mql = window.matchMedia(PC_MEDIA_QUERY);
  mql.addEventListener("change", onStoreChange);
  return () => mql.removeEventListener("change", onStoreChange);
}

function getPcSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(PC_MEDIA_QUERY).matches;
}

function getServerPcSnapshot(): boolean {
  return false;
}

export function useIsPc(): boolean {
  return useSyncExternalStore(
    subscribePcMedia,
    getPcSnapshot,
    getServerPcSnapshot,
  );
}
