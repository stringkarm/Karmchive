import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Activity,
  BookOpen,
  CalendarPlus,
  Camera,
  FolderPlus,
  HardDrive,
  History,
  Image,
  MailWarning,
  MapPin,
  SlidersHorizontal,
  Sparkles,
  Video,
  FolderHeart,
  FileText,
  Users,
  CalendarDays,
} from "lucide-react";
import { toast } from "sonner";
import { CalendarPreview } from "@/components/dashboard/CalendarPreview";
import { WidgetCustomizerDialog } from "@/components/dashboard/WidgetCustomizerDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, ApiError } from "@/lib/api";
import type {
  Album,
  DashboardResponse,
  DashboardWidgetConfig,
  JournalEntry,
  MediaItem,
  SavedPlace,
  UpcomingEvent,
} from "@/lib/types";
import { formatBytes, formatRelativeDateTime, getGreeting } from "@/lib/utils";

const QUICK_ACTIONS = [
  { label: "Upload Photos", icon: Camera, to: "/media?upload=photo" },
  { label: "Upload Videos", icon: Video, to: "/media?upload=video" },
  { label: "Create Album", icon: FolderPlus, to: "/albums?create=1" },
  { label: "Write Journal", icon: BookOpen, to: "/journal?new=1" },
  { label: "Save Memory", icon: Sparkles, to: "/timeline" },
  { label: "Add Event", icon: CalendarPlus, to: "/calendar?create=1" },
  { label: "Save Location", icon: MapPin, to: "/places?new=1" },
];

export function DashboardPage() {
  const { user, refreshUser } = useAuth();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [resending, setResending] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const timezone = user?.preferences.timezone || "Asia/Manila";
  const timeFormat = user?.preferences.time_format || "12h";

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const loadDashboard = useCallback(async () => {
    try {
      const resp = await apiRequest<DashboardResponse>("/dashboard");
      setData(resp);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleSaveWidgets = async (widgets: DashboardWidgetConfig[]) => {
    try {
      const saved = await apiRequest<DashboardWidgetConfig[]>("/dashboard/widgets", {
        method: "PATCH",
        body: JSON.stringify({ widgets }),
      });
      setData((prev) => (prev ? { ...prev, widgets: saved } : prev));
      toast.success("Dashboard layout saved.");
      void refreshUser();
      void loadDashboard();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save layout.");
    }
  };

  const handleResendVerification = async () => {
    setResending(true);
    try {
      const resp = await apiRequest<{ message: string }>("/auth/resend-verification", {
        method: "POST",
      });
      toast.success(resp.message);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to send verification email.");
    } finally {
      setResending(false);
    }
  };

  const formattedDate = (() => {
    try {
      return new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: timezone,
      }).format(now);
    } catch {
      return now.toDateString();
    }
  })();

  const formattedTime = (() => {
    try {
      return new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: timeFormat === "12h",
        timeZone: timezone,
      }).format(now);
    } catch {
      return now.toLocaleTimeString();
    }
  })();

  const firstName = user?.profile.display_name?.split(" ")[0] || "Friend";
  const widgets = data?.widgets ? [...data.widgets].sort((a, b) => a.order - b.order) : [];

  const renderWidget = (widget: DashboardWidgetConfig): ReactNode => {
    if (!data || !widget.visible) return null;

    switch (widget.id) {
      case "stats": {
        const items = [
          { label: "Photos", value: data.stats.photos_count, icon: Image },
          { label: "Videos", value: data.stats.videos_count, icon: Video },
          { label: "Albums", value: data.stats.albums_count, icon: FolderHeart },
          { label: "Journal", value: data.stats.journal_entries_count, icon: BookOpen },
          { label: "Events", value: data.stats.upcoming_events_count, icon: CalendarDays },
          { label: "Places", value: data.stats.saved_places_count, icon: MapPin },
          { label: "People", value: data.stats.people_count, icon: Users },
          { label: "Documents", value: data.stats.documents_count, icon: FileText },
        ];
        return (
          <div key="stats" className="lg:col-span-12 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            {items.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="rounded-xl card-surface p-3.5 flex flex-col justify-between gap-2"
                >
                  <div className="flex items-center justify-between text-muted">
                    <span className="text-xs font-medium">{item.label}</span>
                    <Icon className="h-3.5 w-3.5 text-accent" />
                  </div>
                  <p className="font-display text-2xl font-semibold text-foreground">{item.value}</p>
                </div>
              );
            })}
          </div>
        );
      }

      case "spotlight": {
        const motd = data.memory_of_the_day as MediaItem | null;
        const otdItems = data.on_this_day as {
          type: string;
          year: number;
          years_ago: number;
          title: string;
          thumbnail_url: string | null;
        }[];
        return (
          <Card key="spotlight" className="lg:col-span-8">
            <CardHeader className="flex-row items-start justify-between">
              <div>
                <CardTitle>Memory of the Day & On This Day</CardTitle>
                <CardDescription>Rediscover moments preserved from your archive.</CardDescription>
              </div>
              <Button variant="ghost" size="sm" asChild>
                <Link to="/on-this-day">View all</Link>
              </Button>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {motd ? (
                <Link
                  to="/media"
                  className="group relative rounded-xl overflow-hidden border border-border aspect-[4/3] bg-surface-muted block"
                >
                  {motd.thumbnail_url || motd.preview_url ? (
                    <img
                      src={motd.preview_url || motd.thumbnail_url || ""}
                      alt={motd.caption || motd.original_filename}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="h-full w-full flex items-center justify-center text-accent">
                      <Image className="h-8 w-8" />
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-3.5 text-white">
                    <p className="text-[10px] uppercase tracking-wider text-white/75">Memory of the Day</p>
                    <p className="text-sm font-medium truncate">{motd.caption || motd.original_filename}</p>
                  </div>
                </Link>
              ) : (
                <EmptyState
                  icon={<Sparkles className="h-5 w-5" />}
                  title="Memory of the Day"
                  description="Upload your first photo to feature a daily keepsake here."
                  action={
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/media?upload=photo">Upload photo</Link>
                    </Button>
                  }
                />
              )}
              {otdItems.length > 0 ? (
                <Link
                  to="/on-this-day"
                  className="rounded-xl border border-border bg-surface-muted/40 p-4 space-y-2.5 hover:border-accent/50 transition-colors block"
                >
                  <p className="text-xs font-semibold uppercase tracking-wider text-accent">On This Day</p>
                  <div className="space-y-2">
                    {otdItems.slice(0, 3).map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2.5">
                        <Badge variant="muted" className="text-[10px] shrink-0">
                          {item.years_ago}y ago
                        </Badge>
                        <p className="text-sm text-foreground truncate">{item.title}</p>
                      </div>
                    ))}
                  </div>
                </Link>
              ) : (
                <EmptyState
                  icon={<History className="h-5 w-5" />}
                  title="On This Day"
                  description="Memories from this exact date in previous years will automatically appear here."
                />
              )}
            </CardContent>
          </Card>
        );
      }

      case "calendar":
        return (
          <Card key="calendar" className="lg:col-span-4">
            <CardHeader>
              <CardTitle>Calendar Preview</CardTitle>
              <CardDescription>{timezone}</CardDescription>
            </CardHeader>
            <CardContent>
              <CalendarPreview timezone={timezone} />
            </CardContent>
          </Card>
        );

      case "recent_media": {
        const recentPhotos = data.recent_photos as unknown as MediaItem[];
        const recentVideos = data.recent_videos as unknown as MediaItem[];
        return (
          <Card key="recent_media" className="lg:col-span-6">
            <CardHeader className="flex-row items-start justify-between">
              <div>
                <CardTitle>Recent Photos & Videos</CardTitle>
                <CardDescription>Latest originals saved in your media archive.</CardDescription>
              </div>
              <Button variant="ghost" size="sm" asChild>
                <Link to="/media">Open archive</Link>
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {recentPhotos.length > 0 ? (
                <div className="grid grid-cols-3 gap-2">
                  {recentPhotos.slice(0, 6).map((p) => (
                    <Link
                      key={p.id}
                      to="/media"
                      className="aspect-square rounded-lg overflow-hidden border border-border bg-surface-muted block"
                    >
                      {p.thumbnail_url ? (
                        <img
                          src={p.thumbnail_url}
                          alt={p.caption || p.original_filename}
                          className="h-full w-full object-cover hover:scale-[1.04] transition-transform"
                        />
                      ) : (
                        <div className="h-full w-full flex items-center justify-center text-accent">
                          <Image className="h-5 w-5" />
                        </div>
                      )}
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<Image className="h-5 w-5" />}
                  title="No photos yet"
                  description="Upload original-resolution photos and keep them safe forever."
                  action={
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/media?upload=photo">Upload photos</Link>
                    </Button>
                  }
                />
              )}
              {recentVideos.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {recentVideos.map((v) => (
                    <Link
                      key={v.id}
                      to="/media"
                      className="shrink-0 inline-flex items-center gap-2 rounded-lg border border-border bg-surface-muted/60 px-3 py-2 text-xs hover:border-accent/50"
                    >
                      <Video className="h-3.5 w-3.5 text-accent" />
                      <span className="truncate max-w-[140px]">{v.caption || v.original_filename}</span>
                    </Link>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        );
      }

      case "journal_events": {
        const recentJournals = data.recent_journals as unknown as JournalEntry[];
        const upcomingEvents = data.upcoming_events as unknown as UpcomingEvent[];
        return (
          <Card key="journal_events" className="lg:col-span-6">
            <CardHeader className="flex-row items-start justify-between">
              <div>
                <CardTitle>Journal & Upcoming Events</CardTitle>
                <CardDescription>Recent reflections and important dates ahead.</CardDescription>
              </div>
              <Button variant="ghost" size="sm" asChild>
                <Link to="/journal">Open</Link>
              </Button>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {recentJournals.length > 0 ? (
                <div className="space-y-2">
                  {recentJournals.slice(0, 3).map((j) => (
                    <Link
                      key={j.id}
                      to={`/journal?entry=${j.id}`}
                      className="block rounded-lg border border-border bg-surface-muted/40 p-2.5 hover:border-accent/50 transition-colors"
                    >
                      <p className="text-xs font-semibold truncate">{j.title}</p>
                      <p className="text-[11px] text-subtle">{j.entry_date}{j.mood ? ` · ${j.mood}` : ""}</p>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<BookOpen className="h-5 w-5" />}
                  title="No journal entries yet"
                  description="Capture today's story in your personal journal."
                  action={
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/journal?new=1">Write entry</Link>
                    </Button>
                  }
                />
              )}
              {upcomingEvents.length > 0 ? (
                <div className="space-y-2">
                  {upcomingEvents.slice(0, 3).map((u) => (
                    <Link
                      key={`${u.event.id}-${u.occurrence_date}`}
                      to={`/calendar?date=${u.occurrence_date}`}
                      className="block rounded-lg border border-border bg-surface-muted/40 p-2.5 hover:border-accent/50 transition-colors"
                    >
                      <p className="text-xs font-semibold truncate">{u.event.title}</p>
                      <p className="text-[11px] text-subtle">
                        {u.days_until === 0 ? "Today" : `In ${u.days_until} day(s)`} · {u.occurrence_date}
                      </p>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<CalendarDays className="h-5 w-5" />}
                  title="No upcoming events"
                  description="Add birthdays, anniversaries, and reminders."
                  action={
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/calendar?create=1">Add event</Link>
                    </Button>
                  }
                />
              )}
            </CardContent>
          </Card>
        );
      }

      case "albums_places": {
        const recentAlbums = data.recent_albums as unknown as Album[];
        return (
          <Card key="albums_places" className="lg:col-span-6">
            <CardHeader className="flex-row items-start justify-between">
              <div>
                <CardTitle>Recent Albums & Saved Places</CardTitle>
                <CardDescription>Collections and destinations you want to remember.</CardDescription>
              </div>
              <Button variant="ghost" size="sm" asChild>
                <Link to="/albums">Albums</Link>
              </Button>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {recentAlbums.length > 0 ? (
                <div className="space-y-2">
                  {recentAlbums.slice(0, 3).map((album) => (
                    <Link
                      key={album.id}
                      to={`/albums/${album.id}`}
                      className="flex items-center gap-3 rounded-lg border border-border bg-surface-muted/40 p-2 hover:border-accent/50 transition-colors"
                    >
                      <div className="h-10 w-10 rounded-md overflow-hidden bg-surface border border-border flex items-center justify-center shrink-0">
                        {album.cover_url ? (
                          <img src={album.cover_url} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <FolderHeart className="h-4 w-4 text-accent" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{album.title}</p>
                        <p className="text-[11px] text-subtle">{album.media_count} item(s)</p>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<FolderHeart className="h-5 w-5" />}
                  title="No albums yet"
                  description="Organize memories into curated collections."
                  action={
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/albums?create=1">Create album</Link>
                    </Button>
                  }
                />
              )}
              {(() => {
                const recentPlaces = data.recent_places as unknown as SavedPlace[];
                return recentPlaces.length > 0 ? (
                  <div className="space-y-2">
                    {recentPlaces.slice(0, 3).map((pl) => (
                      <Link
                        key={pl.id}
                        to="/places"
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted/40 p-2.5 hover:border-accent/50 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate">{pl.name}</p>
                          <p className="text-[11px] text-subtle truncate">{pl.address_label || pl.travel_collection || "Location"}</p>
                        </div>
                        <Badge variant={pl.has_visited ? "success" : "muted"} className="text-[10px] shrink-0">
                          {pl.has_visited ? "Visited" : "Saved"}
                        </Badge>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    icon={<MapPin className="h-5 w-5" />}
                    title="No places saved"
                    description="Pin places you want to remember or visit."
                    action={
                      <Button size="sm" variant="outline" asChild>
                        <Link to="/places?new=1">Save place</Link>
                      </Button>
                    }
                  />
                );
              })()}
            </CardContent>
          </Card>
        );
      }

      case "activity":
        return (
          <Card key="activity" className="lg:col-span-6">
            <CardHeader>
              <CardTitle>Recent Activity</CardTitle>
              <CardDescription>Live events recorded for your account.</CardDescription>
            </CardHeader>
            <CardContent>
              {data.recent_activity.length === 0 ? (
                <EmptyState
                  icon={<Activity className="h-5 w-5" />}
                  title="No activity yet"
                  description="Your sign-ins and archive updates will appear here."
                />
              ) : (
                <ul className="divide-y divide-border/70">
                  {data.recent_activity.slice(0, 6).map((log) => (
                    <li key={log.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">{log.summary}</p>
                        <p className="text-[11px] text-subtle">
                          {formatRelativeDateTime(log.created_at, timezone, timeFormat)}
                        </p>
                      </div>
                      <Badge variant="muted" className="shrink-0 text-[10px]">
                        {log.action.split(".")[0]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        );

      case "storage":
        return (
          <Card key="storage" className="lg:col-span-12">
            <CardHeader className="flex-row items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center">
                  <HardDrive className="h-4.5 w-4.5" />
                </div>
                <div>
                  <CardTitle>Storage Usage</CardTitle>
                  <CardDescription>
                    {formatBytes(data.storage.used_bytes)} of {formatBytes(data.storage.quota_bytes)} used
                  </CardDescription>
                </div>
              </div>
              <span className="text-sm font-semibold text-foreground">
                {data.storage.used_percentage.toFixed(1)}%
              </span>
            </CardHeader>
            <CardContent>
              <div className="h-2.5 w-full rounded-full bg-surface-muted overflow-hidden">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${Math.max(data.storage.used_bytes > 0 ? 1 : 0, data.storage.used_percentage)}%` }}
                />
              </div>
              <p className="mt-2.5 text-xs text-subtle">
                Original files and optimized thumbnails are stored in separate object storage buckets.
              </p>
            </CardContent>
          </Card>
        );

      default:
        return null;
    }
  };

  return (
    <div className="space-y-6">
      {/* Unverified email notice */}
      {user && !user.email_verified && (
        <div className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-warning">
            <MailWarning className="h-4.5 w-4.5 shrink-0 mt-0.5" />
            <span>
              Please verify <strong>{user.email}</strong> so you can recover your archive if you ever lose access to your device.
            </span>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={handleResendVerification}
            disabled={resending}
            className="shrink-0 bg-surface"
          >
            {resending ? "Sending…" : "Resend verification"}
          </Button>
        </div>
      )}

      {/* Hero Greeting */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="rounded-2xl card-surface paper-grain p-6 sm:p-7 flex flex-col md:flex-row md:items-end justify-between gap-5"
      >
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-accent">
            {formattedDate} · {formattedTime}
          </p>
          <h2 className="mt-1.5 font-display text-3xl sm:text-4xl font-semibold text-foreground tracking-tight">
            {getGreeting(timezone)}, {firstName}.
          </h2>
          <p className="mt-1.5 text-sm text-muted max-w-xl">
            Your personal archive is private, secure, and ready to hold the stories you want to keep forever.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setCustomizerOpen(true)}>
          <SlidersHorizontal className="h-4 w-4" />
          Customize dashboard
        </Button>
      </motion.section>

      {/* Quick Actions */}
      <section className="flex flex-wrap gap-2.5">
        {QUICK_ACTIONS.map((action) => {
          const Icon = action.icon;
          return (
            <Link
              key={action.label}
              to={action.to}
              className="shrink-0 inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground hover:border-accent/50 hover:bg-accent-soft/60 transition-colors"
            >
              <Icon className="h-3.5 w-3.5 text-accent" />
              {action.label}
            </Link>
          );
        })}
      </section>

      {/* Widget Grid */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {[...Array(4)].map((_, idx) => (
            <div
              key={idx}
              className="lg:col-span-6 h-44 rounded-xl bg-surface-muted/70 animate-pulse border border-border"
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {widgets.map((widget) => renderWidget(widget))}
        </div>
      )}

      <WidgetCustomizerDialog
        open={customizerOpen}
        onOpenChange={setCustomizerOpen}
        widgets={widgets}
        onSave={handleSaveWidgets}
      />
    </div>
  );
}
