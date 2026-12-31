import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  BookOpen,
  CalendarDays,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  FolderHeart,
  Heart,
  Image as ImageIcon,
  MapPin,
  Play,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  Video,
} from "lucide-react";
import { RecapStoryModal } from "@/components/recap/RecapStoryModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { Input, Label } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import type { RecapItem, RecapPeriodType } from "@/lib/types";
import { cn } from "@/lib/utils";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function escHtml(input: string | number | null | undefined): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildPrintableRecapHtml(recap: RecapItem): string {
  const { payload } = recap;
  const maxMonth = Math.max(1, ...payload.monthly_breakdown.map((b) => b.total_count));
  const barsHtml = payload.monthly_breakdown
    .map((b) => {
      const pct = b.total_count > 0 ? Math.max(8, Math.round((b.total_count / maxMonth) * 100)) : 2;
      return `<div style="flex:1;text-align:center;">
        <div style="font-size:11px;color:#525252;margin-bottom:4px;">${b.total_count}</div>
        <div style="height:110px;display:flex;align-items:flex-end;">
          <div style="width:100%;height:${pct}%;background:${b.total_count > 0 ? "#111111" : "#E5E5E5"};border-radius:4px 4px 0 0;"></div>
        </div>
        <div style="font-size:10px;color:#525252;margin-top:6px;">${escHtml(b.label)}</div>
      </div>`;
    })
    .join("");

  const tagsHtml = payload.top_tags
    .map(
      (t) =>
        `<span style="display:inline-block;padding:4px 10px;margin:3px;border-radius:999px;background:#ECECEC;color:#111111;font-size:12px;">#${escHtml(t.tag)} (${t.count})</span>`
    )
    .join("");

  const placesHtml = payload.visited_places
    .map((p) => `<li><strong>${escHtml(p.name)}</strong>${p.visited_date ? ` — ${escHtml(p.visited_date)}` : ""}</li>`)
    .join("");

  const milestonesHtml = payload.milestones
    .map((m) => `<li><strong>${escHtml(m.title)}</strong> (${escHtml(m.event_type.replace("_", " "))} · ${escHtml(m.event_date)})</li>`)
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escHtml(recap.title)} — KARMCHIVE Recap</title>
<style>
  body{font-family:Georgia,"Times New Roman",serif;background:#FAFAFA;color:#0D0D0D;margin:0;padding:36px 20px;line-height:1.5;}
  .card{max-width:780px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E5E5;border-radius:18px;padding:40px;}
  .eyebrow{font-family:system-ui,sans-serif;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#525252;}
  h1{margin:10px 0 4px;font-size:38px;}
  .sub{font-family:system-ui,sans-serif;color:#525252;font-size:13px;margin-bottom:28px;}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-bottom:28px;}
  .stat{background:#FAFAFA;border:1px solid #E5E5E5;border-radius:12px;padding:14px;}
  .stat .num{font-size:28px;font-weight:bold;}
  .stat .lbl{font-family:system-ui,sans-serif;font-size:11px;color:#525252;text-transform:uppercase;letter-spacing:.08em;}
  h2{font-size:20px;margin:26px 0 10px;border-bottom:1px solid #E5E5E5;padding-bottom:6px;}
  ul{font-family:system-ui,sans-serif;font-size:13px;padding-left:18px;}
  .footer{font-family:system-ui,sans-serif;font-size:11px;color:#737373;text-align:center;margin-top:32px;border-top:1px solid #E5E5E5;padding-top:14px;}
</style>
</head>
<body>
  <div class="card">
    <div class="eyebrow">KARMCHIVE Recap • ${escHtml(recap.period_type)}</div>
    <h1>${escHtml(recap.title)}</h1>
    <div class="sub">${escHtml(recap.start_date)} to ${escHtml(recap.end_date)} • Computed strictly from your real archive (${escHtml(payload.timezone)})</div>
    <div class="grid">
      <div class="stat"><div class="num">${payload.stats.total_memories}</div><div class="lbl">Memories</div></div>
      <div class="stat"><div class="num">${payload.stats.total_photos}</div><div class="lbl">Photos</div></div>
      <div class="stat"><div class="num">${payload.stats.total_videos}</div><div class="lbl">Videos</div></div>
      <div class="stat"><div class="num">${payload.stats.total_journals}</div><div class="lbl">Journals</div></div>
      <div class="stat"><div class="num">${payload.stats.total_journal_words}</div><div class="lbl">Words</div></div>
      <div class="stat"><div class="num">${payload.stats.total_places_visited}</div><div class="lbl">Visited Places</div></div>
    </div>
    ${payload.monthly_breakdown.length ? `<h2>Monthly Activity</h2><div style="display:flex;gap:8px;align-items:flex-end;">${barsHtml}</div>` : ""}
    ${tagsHtml ? `<h2>Top Tags</h2><div>${tagsHtml}</div>` : ""}
    ${placesHtml ? `<h2>Places Visited</h2><ul>${placesHtml}</ul>` : ""}
    ${milestonesHtml ? `<h2>Milestones</h2><ul>${milestonesHtml}</ul>` : ""}
    <div class="footer">KARMCHIVE — “Your life, your stories, your memories — kept forever.”</div>
  </div>
</body>
</html>`;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function RecapPage() {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [recaps, setRecaps] = useState<RecapItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  // Generator controls
  const [periodType, setPeriodType] = useState<RecapPeriodType>("yearly");
  const [year, setYear] = useState<number>(currentYear);
  const [month, setMonth] = useState<number>(currentMonth);
  const [customStart, setCustomStart] = useState<string>(`${currentYear}-01-01`);
  const [customEnd, setCustomEnd] = useState<string>(new Date().toISOString().slice(0, 10));
  const [customTitle, setCustomTitle] = useState<string>("");

  // Modals
  const [storyOpen, setStoryOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareDays, setShareDays] = useState(14);
  const [shareBusy, setShareBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<RecapItem | null>(null);

  const selected = useMemo(
    () => recaps.find((r) => r.id === selectedId) ?? recaps[0] ?? null,
    [recaps, selectedId]
  );

  const loadRecaps = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<RecapItem[]>("/recaps");
      setRecaps(data);
      setSelectedId((prev) => (prev && data.some((r) => r.id === prev) ? prev : data[0]?.id ?? null));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to load recaps.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRecaps();
  }, [loadRecaps]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    try {
      const body: Record<string, unknown> = {
        period_type: periodType,
        title: customTitle.trim() || undefined,
      };
      if (periodType === "yearly") {
        body.year = year;
      } else if (periodType === "monthly") {
        body.year = year;
        body.month = month;
      } else {
        body.start_date = customStart;
        body.end_date = customEnd;
      }
      const created = await apiRequest<RecapItem>("/recaps/generate", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setRecaps((prev) => {
        const filtered = prev.filter((r) => r.id !== created.id);
        return [created, ...filtered];
      });
      setSelectedId(created.id);
      setCustomTitle("");
      toast.success(`Generated "${created.title}".`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not generate recap.");
    } finally {
      setGenerating(false);
    }
  };

  const handleRegenerate = async () => {
    if (!selected) return;
    setRegenerating(true);
    try {
      const updated = await apiRequest<RecapItem>(`/recaps/${selected.id}/regenerate`, {
        method: "POST",
      });
      setRecaps((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      toast.success("Recap refreshed with your latest archived memories.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not regenerate recap.");
    } finally {
      setRegenerating(false);
    }
  };

  const handleShareEnable = async () => {
    if (!selected) return;
    setShareBusy(true);
    try {
      const updated = await apiRequest<RecapItem>(`/recaps/${selected.id}/share`, {
        method: "POST",
        body: JSON.stringify({ expires_in_days: shareDays }),
      });
      setRecaps((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      toast.success("Expiring share link ready.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not create share link.");
    } finally {
      setShareBusy(false);
    }
  };

  const handleShareRevoke = async () => {
    if (!selected) return;
    setShareBusy(true);
    try {
      const updated = await apiRequest<RecapItem>(`/recaps/${selected.id}/share`, {
        method: "DELETE",
      });
      setRecaps((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      toast.success("Share link revoked.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not revoke share link.");
    } finally {
      setShareBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/recaps/${deleteTarget.id}`, { method: "DELETE" });
      setRecaps((prev) => {
        const next = prev.filter((r) => r.id !== deleteTarget.id);
        if (selectedId === deleteTarget.id) setSelectedId(next[0]?.id ?? null);
        return next;
      });
      toast.success("Recap deleted.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete recap.");
    } finally {
      setDeleteTarget(null);
    }
  };

  const fullShareUrl = selected?.share_url
    ? `${window.location.origin}${selected.share_url}`
    : "";

  const maxMonthCount = selected
    ? Math.max(1, ...selected.payload.monthly_breakdown.map((b) => b.total_count))
    : 1;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-widest text-accent">
            <Sparkles className="h-3.5 w-3.5" />
            <span>KARMCHIVE Recap — My Year Wrapped</span>
          </div>
          <h1 className="mt-1 font-display text-3xl font-semibold text-foreground sm:text-4xl">
            Your life, told in chapters
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Interactive monthly, yearly, and custom storytelling recaps computed strictly from your real
            archived data. Nothing is ever fabricated, and Private Vault contents are never included.
          </p>
        </div>

        {selected && (
          <Button onClick={() => setStoryOpen(true)} className="shrink-0">
            <Play className="h-4 w-4" />
            Play Full-Screen Story
          </Button>
        )}
      </div>

      {/* Generator Card */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-lg">Create or refresh a recap</CardTitle>
          <CardDescription>
            Choose a year, month, or custom date range (up to 10 years). Generating the same period again updates your saved snapshot.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleGenerate} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
            <div className="space-y-1.5">
              <Label>Recap type</Label>
              <div className="flex rounded-lg border border-border bg-surface-muted p-0.5">
                {(["yearly", "monthly", "custom"] as RecapPeriodType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setPeriodType(t)}
                    className={cn(
                      "flex-1 rounded-md px-2 py-1.5 text-xs font-medium capitalize transition-colors cursor-pointer",
                      periodType === t
                        ? "bg-surface text-foreground shadow-sm"
                        : "text-muted hover:text-foreground"
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {periodType === "yearly" && (
              <div className="space-y-1.5">
                <Label htmlFor="recap-year">Year</Label>
                <Input
                  id="recap-year"
                  type="number"
                  min={1900}
                  max={2200}
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value) || currentYear)}
                />
              </div>
            )}

            {periodType === "monthly" && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="recap-month">Month</Label>
                  <select
                    id="recap-month"
                    value={month}
                    onChange={(e) => setMonth(Number(e.target.value))}
                    className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus:border-accent focus:outline-none"
                  >
                    {MONTH_NAMES.map((m, idx) => (
                      <option key={m} value={idx + 1}>{m}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="recap-month-year">Year</Label>
                  <Input
                    id="recap-month-year"
                    type="number"
                    min={1900}
                    max={2200}
                    value={year}
                    onChange={(e) => setYear(Number(e.target.value) || currentYear)}
                  />
                </div>
              </>
            )}

            {periodType === "custom" && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="recap-start">Start date</Label>
                  <Input
                    id="recap-start"
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="recap-end">End date</Label>
                  <Input
                    id="recap-end"
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    required
                  />
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="recap-title">Title (optional)</Label>
              <Input
                id="recap-title"
                placeholder="e.g. Summer in Siargao"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                maxLength={180}
              />
            </div>

            <Button type="submit" disabled={generating} className="w-full">
              <Sparkles className="h-4 w-4" />
              {generating ? "Generating…" : "Generate Recap"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Main layout: Saved list + active recap */}
      {loading ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted">Loading your recaps…</CardContent>
        </Card>
      ) : recaps.length === 0 ? (
        <EmptyState
          icon={<Sparkles className="h-5 w-5" />}
          title="Your first recap is waiting"
          description="Pick a year, month, or custom range above to turn your real archived photos, videos, journal entries, places, and milestones into an interactive story."
          className="py-14"
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[270px_1fr]">
          {/* Saved Recaps Sidebar */}
          <Card className="h-fit">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Saved Recaps ({recaps.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {recaps.map((item) => {
                const active = selected?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={cn(
                      "w-full rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer",
                      active
                        ? "border-accent bg-accent-soft text-foreground"
                        : "border-transparent hover:bg-surface-muted text-foreground"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{item.title}</span>
                      {item.is_shared && <Share2 className="h-3 w-3 shrink-0 text-accent" />}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-muted">
                      <span className="capitalize">{item.period_type}</span>
                      <span>{item.payload.stats.total_memories} memories</span>
                    </div>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          {/* Active Recap View */}
          {selected && (
            <div className="space-y-5">
              {/* Hero Summary */}
              <Card className="overflow-hidden border-white/10 bg-gradient-to-br from-[#0D0D0D] via-[#1A1A1A] to-[#050505] text-[#F5F5F5]">
                <CardContent className="p-6 sm:p-8">
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className="border-white/20 bg-white/10 text-white capitalize">
                          {selected.period_type}
                        </Badge>
                        {selected.is_shared && (
                          <Badge className="border-emerald-300/30 bg-emerald-500/20 text-emerald-100">
                            Shared link active
                          </Badge>
                        )}
                      </div>
                      <h2 className="font-serif text-3xl font-semibold sm:text-4xl">{selected.title}</h2>
                      <p className="text-xs text-white/70 sm:text-sm">
                        {selected.start_date} to {selected.end_date} • Generated{" "}
                        {new Date(selected.generated_at).toLocaleString()}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        onClick={() => setStoryOpen(true)}
                        className="bg-white text-[#0D0D0D] hover:bg-[#E5E5E5]"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Play Story
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleRegenerate}
                        disabled={regenerating}
                        className="border-white/25 bg-white/10 text-white hover:bg-white/20"
                      >
                        <RefreshCw className={cn("h-3.5 w-3.5", regenerating && "animate-spin")} />
                        Refresh
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setShareOpen(true)}
                        className="border-white/25 bg-white/10 text-white hover:bg-white/20"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        Share
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          triggerDownload(
                            `karmchive-recap-${selected.start_date}.html`,
                            buildPrintableRecapHtml(selected),
                            "text/html;charset=utf-8"
                          )
                        }
                        className="border-white/25 bg-white/10 text-white hover:bg-white/20"
                        title="Download standalone keepsake HTML card"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Keepsake
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          triggerDownload(
                            `karmchive-recap-${selected.start_date}.json`,
                            JSON.stringify(selected, null, 2),
                            "application/json"
                          )
                        }
                        className="border-white/25 bg-white/10 text-white hover:bg-white/20"
                        title="Export structured JSON"
                      >
                        <FileJson className="h-3.5 w-3.5" />
                        JSON
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDeleteTarget(selected)}
                        className="border-white/25 bg-white/10 text-red-200 hover:bg-red-500/25"
                        aria-label="Delete recap"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* Quick honest stats */}
                  <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                      { label: "Total memories", value: selected.payload.stats.total_memories },
                      { label: "Active days", value: selected.payload.stats.active_days },
                      { label: "Favorites", value: selected.payload.stats.favorite_memories },
                      {
                        label: "Peak month",
                        value: selected.payload.highlights.most_active_month_label || "—",
                      },
                    ].map((cell) => (
                      <div key={cell.label} className="rounded-xl border border-white/15 bg-white/8 px-3.5 py-3">
                        <div className="text-[11px] uppercase tracking-wider text-white/60">{cell.label}</div>
                        <div className="mt-1 font-serif text-2xl font-semibold">{cell.value}</div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {/* Detailed stat grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: "Photos", value: selected.payload.stats.total_photos, icon: ImageIcon },
                  { label: "Videos", value: selected.payload.stats.total_videos, icon: Video },
                  { label: "Journals", value: selected.payload.stats.total_journals, icon: BookOpen },
                  { label: "Words", value: selected.payload.stats.total_journal_words, icon: BookOpen },
                  { label: "Events", value: selected.payload.stats.total_events, icon: CalendarDays },
                  { label: "Visited Places", value: selected.payload.stats.total_places_visited, icon: MapPin },
                ].map((stat) => {
                  const Icon = stat.icon;
                  return (
                    <Card key={stat.label}>
                      <CardContent className="p-4">
                        <Icon className="h-4 w-4 text-accent" />
                        <div className="mt-2 text-2xl font-semibold text-foreground">
                          {stat.value.toLocaleString()}
                        </div>
                        <div className="text-xs text-muted">{stat.label}</div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>

              {/* Monthly Breakdown */}
              {selected.payload.monthly_breakdown.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Monthly Activity</CardTitle>
                    <CardDescription>
                      {selected.payload.highlights.most_active_day
                        ? `Most active day: ${selected.payload.highlights.most_active_day} (${selected.payload.highlights.most_active_day_count} memories)`
                        : "No memories recorded in this period yet."}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="flex h-44 items-end gap-2 overflow-x-auto pb-1">
                      {selected.payload.monthly_breakdown.map((b) => {
                        const pct = b.total_count > 0 ? Math.max(10, (b.total_count / maxMonthCount) * 100) : 3;
                        const isPeak =
                          b.month_key === selected.payload.highlights.most_active_month_key &&
                          b.total_count > 0;
                        return (
                          <div
                            key={b.month_key}
                            className="flex h-full min-w-[38px] flex-1 flex-col items-center justify-end gap-1.5"
                          >
                            <span className="text-[11px] font-medium text-muted">
                              {b.total_count > 0 ? b.total_count : ""}
                            </span>
                            <div
                              className={cn(
                                "w-full rounded-t-md transition-all",
                                isPeak
                                  ? "bg-accent"
                                  : b.total_count > 0
                                    ? "bg-accent/45"
                                    : "bg-surface-muted"
                              )}
                              style={{ height: `${pct}%` }}
                              title={`${b.label}: ${b.photos_count} photos, ${b.videos_count} videos, ${b.journals_count} journals, ${b.events_count} events`}
                            />
                            <span className="text-[10px] text-muted whitespace-nowrap">{b.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Collage */}
              {selected.payload.collage_media.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Photo & Video Collage</CardTitle>
                    <CardDescription>Favorites and recent frames from this period.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {selected.payload.collage_media.map((m) => (
                        <div
                          key={m.id}
                          className="relative aspect-square overflow-hidden rounded-xl border border-border bg-surface-muted"
                        >
                          {m.thumbnail_url || m.preview_url ? (
                            <img
                              src={m.thumbnail_url || m.preview_url || ""}
                              alt={m.caption || "Archived memory"}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-muted">
                              <ImageIcon className="h-6 w-6" />
                            </div>
                          )}
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent p-2.5 text-white">
                            <p className="truncate text-xs font-medium">{m.caption || m.taken_date}</p>
                          </div>
                          {m.is_favorite && (
                            <Heart className="absolute right-2.5 top-2.5 h-4 w-4 fill-white text-white drop-shadow" />
                          )}
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Places, Albums, Tags & Moods */}
              <div className="grid gap-5 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <MapPin className="h-4 w-4 text-accent" />
                      Places Visited ({selected.payload.stats.total_places_visited})
                    </CardTitle>
                    <CardDescription>
                      Only places explicitly marked as visited appear here ({selected.payload.stats.total_places_saved} total saved).
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {selected.payload.visited_places.length > 0 ? (
                      <ul className="space-y-2">
                        {selected.payload.visited_places.map((p) => (
                          <li
                            key={p.id}
                            className="flex items-center justify-between gap-3 rounded-lg bg-surface-muted/60 px-3 py-2 text-sm"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">{p.name}</div>
                              {p.address_label && (
                                <div className="truncate text-xs text-muted">{p.address_label}</div>
                              )}
                            </div>
                            <span className="shrink-0 text-xs text-muted">
                              {p.visited_date || "Visited"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted">No places marked as visited in this range.</p>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <FolderHeart className="h-4 w-4 text-accent" />
                      Top Albums ({selected.payload.stats.total_albums})
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {selected.payload.favorite_albums.length > 0 ? (
                      <ul className="space-y-2">
                        {selected.payload.favorite_albums.map((a) => (
                          <li
                            key={a.id}
                            className="flex items-center gap-3 rounded-lg bg-surface-muted/60 px-3 py-2"
                          >
                            {a.cover_url ? (
                              <img
                                src={a.cover_url}
                                alt={a.title}
                                className="h-10 w-10 rounded-md object-cover border border-border shrink-0"
                              />
                            ) : (
                              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-accent-soft text-accent shrink-0">
                                <FolderHeart className="h-4 w-4" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium text-foreground">{a.title}</div>
                              <div className="text-xs text-muted">{a.category}</div>
                            </div>
                            <Badge variant="default">{a.media_count}</Badge>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted">No albums created in this range.</p>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Tag className="h-4 w-4 text-accent" />
                      Most Used Tags & Moods
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {selected.payload.top_tags.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {selected.payload.top_tags.map((t) => (
                          <Badge key={t.tag} variant="default">
                            #{t.tag} · {t.count}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted">No tags used in this period yet.</p>
                    )}

                    {selected.payload.top_moods.length > 0 && (
                      <div className="border-t border-border pt-3">
                        <p className="mb-2 text-xs font-medium text-muted">Journal moods</p>
                        <div className="flex flex-wrap gap-2">
                          {selected.payload.top_moods.map((m) => (
                            <Badge key={m.tag} variant="default">
                              {m.tag} ({m.count})
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Sparkles className="h-4 w-4 text-accent" />
                      Milestones & Memorable Moments
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {selected.payload.milestones.length > 0 || selected.payload.memorable_moments.length > 0 ? (
                      <ul className="space-y-2">
                        {selected.payload.milestones.slice(0, 5).map((m) => (
                          <li key={m.id} className="rounded-lg bg-surface-muted/60 px-3 py-2 text-sm">
                            <div className="font-medium text-foreground">{m.title}</div>
                            <div className="text-xs capitalize text-muted">
                              {m.event_type.replace("_", " ")} · {m.event_date}
                              {m.location_label ? ` · ${m.location_label}` : ""}
                            </div>
                          </li>
                        ))}
                        {selected.payload.milestones.length === 0 &&
                          selected.payload.memorable_moments.slice(0, 5).map((m) => (
                            <li key={m.id} className="rounded-lg bg-surface-muted/60 px-3 py-2 text-sm">
                              <div className="font-medium text-foreground">{m.title}</div>
                              <div className="text-xs capitalize text-muted">
                                {m.moment_type} · {m.moment_date}
                                {m.subtitle ? ` · ${m.subtitle}` : ""}
                              </div>
                            </li>
                          ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted">No milestones or highlights recorded yet.</p>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Story Modal */}
      {selected && (
        <RecapStoryModal
          open={storyOpen}
          onClose={() => setStoryOpen(false)}
          title={selected.title}
          periodType={selected.period_type}
          startDate={selected.start_date}
          endDate={selected.end_date}
          payload={selected.payload}
        />
      )}

      {/* Share Dialog */}
      <Dialog open={shareOpen} onOpenChange={setShareOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Share Recap</DialogTitle>
            <DialogDescription>
              Create a private, expiring read-only summary link. For your privacy, shared links never include your email, private journal text, Private Vault data, or direct signed media URLs.
            </DialogDescription>
          </DialogHeader>
          {selected && (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-muted/60 p-3 text-xs text-muted">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <span>Only curated recap statistics, titles, monthly counts, visited place names, tags, and milestones are shared.</span>
              </div>

              {selected.is_shared && fullShareUrl ? (
                <div className="space-y-3">
                  <div className="flex gap-2">
                    <Input readOnly value={fullShareUrl} />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={async () => {
                        await navigator.clipboard.writeText(fullShareUrl);
                        toast.success("Share link copied.");
                      }}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                    <a
                      href={fullShareUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-10 items-center justify-center rounded-lg border border-border px-3 hover:bg-surface-muted"
                      title="Open shared view"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                  {selected.share_expires_at && (
                    <p className="text-xs text-muted">
                      Expires {new Date(selected.share_expires_at).toLocaleString()}
                    </p>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button variant="danger" onClick={handleShareRevoke} disabled={shareBusy}>
                      Revoke link
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="share-days">Link expiration (days)</Label>
                    <Input
                      id="share-days"
                      type="number"
                      min={1}
                      max={90}
                      value={shareDays}
                      onChange={(e) => setShareDays(Math.max(1, Math.min(90, Number(e.target.value) || 14)))}
                    />
                  </div>
                  <Button onClick={handleShareEnable} disabled={shareBusy} className="w-full">
                    <Share2 className="h-4 w-4" />
                    {shareBusy ? "Creating link…" : "Create expiring share link"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete recap snapshot?</DialogTitle>
            <DialogDescription>
              This removes the saved recap “{deleteTarget?.title}” and invalidates any active share link. Your original photos, journals, events, and places are never deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="danger" onClick={handleDelete}>Delete Recap</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
