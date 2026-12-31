import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export type MobilePlatform = "ios-safari" | "ios-other" | "android" | "desktop";

interface PwaInstallContextValue {
  platform: MobilePlatform;
  isStandalone: boolean;
  canPromptNative: boolean;
  bannerDismissed: boolean;
  guideOpen: boolean;
  setGuideOpen: (open: boolean) => void;
  dismissBanner: () => void;
  triggerInstall: () => Promise<void>;
}

const DISMISS_STORAGE_KEY = "karmchive.pwa_banner_dismissed_until";
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const PwaInstallContext = createContext<PwaInstallContextValue | null>(null);

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia("(display-mode: standalone)").matches || Boolean(nav.standalone);
}

function detectPlatform(): MobilePlatform {
  if (typeof window === "undefined") return "desktop";
  const ua = window.navigator.userAgent || "";
  const isIPadOS =
    window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || isIPadOS;

  if (isIOS) {
    const isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !isOtherBrowser;
    return isSafari ? "ios-safari" : "ios-other";
  }

  if (/Android/i.test(ua)) {
    return "android";
  }

  return "desktop";
}

function readDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const until = Number(raw);
    return Number.isFinite(until) && Date.now() < until;
  } catch {
    return false;
  }
}

export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const [platform] = useState<MobilePlatform>(detectPlatform);
  const [isStandalone, setIsStandalone] = useState<boolean>(detectStandalone);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(readDismissed);
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(display-mode: standalone)");
    const handleDisplayChange = () => setIsStandalone(detectStandalone());
    mq.addEventListener?.("change", handleDisplayChange);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
      setGuideOpen(false);
      toast.success("KARMCHIVE installed to your Home Screen.");
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      mq.removeEventListener?.("change", handleDisplayChange);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now() + SNOOZE_MS));
    } catch {
      // ignore storage failure
    }
  }, []);

  const triggerInstall = useCallback(async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === "accepted") {
          setDeferredPrompt(null);
          setGuideOpen(false);
        } else {
          setGuideOpen(true);
        }
      } catch {
        setGuideOpen(true);
      }
      return;
    }
    setGuideOpen(true);
  }, [deferredPrompt]);

  return (
    <PwaInstallContext.Provider
      value={{
        platform,
        isStandalone,
        canPromptNative: Boolean(deferredPrompt),
        bannerDismissed,
        guideOpen,
        setGuideOpen,
        dismissBanner,
        triggerInstall,
      }}
    >
      {children}
    </PwaInstallContext.Provider>
  );
}

export function usePwaInstall() {
  const ctx = useContext(PwaInstallContext);
  if (!ctx) throw new Error("usePwaInstall must be used inside PwaInstallProvider");
  return ctx;
}
