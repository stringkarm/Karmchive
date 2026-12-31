import {
  CheckCircle2,
  Compass,
  Copy,
  Download,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePwaInstall } from "@/contexts/PwaInstallContext";

export function InstallAppModal() {
  const { platform, isStandalone, canPromptNative, guideOpen, setGuideOpen, triggerInstall } =
    usePwaInstall();

  const defaultTab = platform === "ios-safari" || platform === "ios-other" ? "ios" : "android";

  const copySiteUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      toast.success("Link copied — paste it into Safari.");
    } catch {
      toast.error("Could not copy link. Use https://karmchive.vercel.app");
    }
  };

  return (
    <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3 mb-1">
            <img
              src="/icons/icon-192.png"
              alt="KARMCHIVE app icon"
              className="h-12 w-12 rounded-2xl border border-border shrink-0"
            />
            <div className="min-w-0">
              <DialogTitle className="text-xl leading-tight">Install KARMCHIVE</DialogTitle>
              <Badge className="mt-1">Android &amp; iOS · Free Web App</Badge>
            </div>
          </div>
          <DialogDescription>
            Add KARMCHIVE directly to your phone&apos;s Home Screen for a full-screen app experience —
            no App Store or Play Store required.
          </DialogDescription>
        </DialogHeader>

        {isStandalone ? (
          <div className="rounded-xl border border-border bg-surface-muted/60 p-4 flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 text-success shrink-0" />
            <p className="text-sm text-foreground">
              KARMCHIVE is already installed on this device.
            </p>
          </div>
        ) : (
          <Tabs defaultValue={defaultTab} className="mt-1">
            <TabsList className="w-full grid grid-cols-2">
              <TabsTrigger value="android">Android</TabsTrigger>
              <TabsTrigger value="ios">iPhone / iPad</TabsTrigger>
            </TabsList>

            <TabsContent value="android" className="space-y-4 pt-2">
              {canPromptNative && (
                <Button className="w-full" size="lg" onClick={() => void triggerInstall()}>
                  <Download className="h-4 w-4" />
                  Install KARMCHIVE now
                </Button>
              )}

              <ol className="space-y-3 text-sm">
                <li className="flex items-start gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
                  <span className="h-6 w-6 rounded-full bg-accent text-accent-fg text-xs font-semibold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">Open in Chrome, Edge, or Samsung Internet</p>
                    <p className="text-xs text-muted mt-0.5 break-all">
                      Visit <span className="font-medium">{window.location.host}</span> on your Android phone.
                    </p>
                  </div>
                </li>
                <li className="flex items-start gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
                  <span className="h-6 w-6 rounded-full bg-accent text-accent-fg text-xs font-semibold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-foreground flex items-center gap-1.5">
                      Tap the menu icon <MoreVertical className="h-4 w-4 text-muted inline" />
                    </p>
                    <p className="text-xs text-muted mt-0.5">
                      Located at the top-right corner of your browser.
                    </p>
                  </div>
                </li>
                <li className="flex items-start gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
                  <span className="h-6 w-6 rounded-full bg-accent text-accent-fg text-xs font-semibold flex items-center justify-center shrink-0">
                    3
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-foreground flex items-center gap-1.5">
                      Tap &ldquo;Install app&rdquo; <Smartphone className="h-4 w-4 text-muted inline" />
                    </p>
                    <p className="text-xs text-muted mt-0.5">
                      Or &ldquo;Add to Home screen&rdquo; — KARMCHIVE will appear in your app drawer.
                    </p>
                  </div>
                </li>
              </ol>
            </TabsContent>

            <TabsContent value="ios" className="space-y-4 pt-2">
              {platform === "ios-other" && (
                <div className="rounded-xl border border-warning/35 bg-warning-soft p-3 text-xs text-warning space-y-2">
                  <p className="font-medium flex items-center gap-1.5">
                    <Compass className="h-4 w-4 shrink-0" />
                    Apple requires Safari to install web apps on iPhone &amp; iPad.
                  </p>
                  <Button type="button" variant="outline" size="sm" className="w-full bg-surface text-foreground" onClick={() => void copySiteUrl()}>
                    <Copy className="h-3.5 w-3.5" />
                    Copy link for Safari
                  </Button>
                </div>
              )}

              <ol className="space-y-3 text-sm">
                <li className="flex items-start gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
                  <span className="h-6 w-6 rounded-full bg-accent text-accent-fg text-xs font-semibold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">Open in Safari</p>
                    <p className="text-xs text-muted mt-0.5 break-all">
                      Go to <span className="font-medium">{window.location.host}</span> in Safari on your iPhone or iPad.
                    </p>
                  </div>
                </li>
                <li className="flex items-start gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
                  <span className="h-6 w-6 rounded-full bg-accent text-accent-fg text-xs font-semibold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-foreground flex items-center gap-1.5">
                      Tap the Share icon <Share className="h-4 w-4 text-muted inline" />
                    </p>
                    <p className="text-xs text-muted mt-0.5">
                      Found at the bottom bar on iPhone (or top bar on iPad).
                    </p>
                  </div>
                </li>
                <li className="flex items-start gap-3 rounded-lg border border-border bg-surface-muted/40 p-3">
                  <span className="h-6 w-6 rounded-full bg-accent text-accent-fg text-xs font-semibold flex items-center justify-center shrink-0">
                    3
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-foreground flex items-center gap-1.5">
                      Tap &ldquo;Add to Home Screen&rdquo; <PlusSquare className="h-4 w-4 text-muted inline" />
                    </p>
                    <p className="text-xs text-muted mt-0.5">
                      Scroll down if needed, then tap <strong>Add</strong> in the top-right corner.
                    </p>
                  </div>
                </li>
              </ol>
            </TabsContent>
          </Tabs>
        )}

        <p className="text-[11px] text-subtle leading-relaxed mt-1">
          Updates happen automatically whenever KARMCHIVE improves. Your private vault and media
          stay strictly authenticated and are never stored insecurely offline.
        </p>
      </DialogContent>
    </Dialog>
  );
}
