import { AppErrorBoundary } from "@/components/app-error-boundary.tsx";
import { Provider } from "@/components/ui/provider.tsx";
import { Toaster } from "@/components/ui/toaster.tsx";
import { listenForInstallPrompt } from "@/features/home-screen/home-screen.ts";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App.tsx";
import "./index.css";

const CHUNK_RELOAD_KEY = "nm:chunk-reload-at";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

// Reload once when a deploy invalidates hashed lazy chunks in an open PWA tab.
window.addEventListener("vite:preloadError", (event) => {
  try {
    const lastReloadAt = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? "0");
    if (Date.now() - lastReloadAt < CHUNK_RELOAD_COOLDOWN_MS) {
      return;
    }
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

// Trackpad pinches arrive as Ctrl+wheel, and in Safari as gesture events; let only the map zoom.
window.addEventListener(
  "wheel",
  (event) => {
    if (event.ctrlKey) {
      event.preventDefault();
    }
  },
  { passive: false },
);
document.addEventListener("gesturestart", (event) => event.preventDefault());

listenForInstallPrompt();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Provider>
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
        <Toaster />
      </Provider>
    </BrowserRouter>
  </StrictMode>,
);
