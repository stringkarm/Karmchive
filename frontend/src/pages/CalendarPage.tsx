import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BookOpen,
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Pencil,
  Repeat,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { MediaUploadModal } from "@/components/archive/MediaUploadModal";
import { MediaViewerModal } from "@/components/archive/MediaViewerModal";
import { PendingUploadCard } from "@/components/archive/PendingUploadCard";
import { useUploadQueue } from "@/contexts/UploadQueueContext";
import { EventFormModal } from "@/components/memories/EventFormModal";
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
import { Input } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import type {
  CalendarDayDetail,
  CalendarDaySummary,
  CalendarEvent,
  CalendarSummaryResponse,
  MediaItem,
} from "@/lib/types";
import { cn } from "@/lib/utils";

type CalendarView = "month" | "week" | "day" | "year";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function toIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function CalendarPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const todayIso = useMemo(() => toIso(new Date()), []);

  const [view, setView] = useState<CalendarView>("month");
  const [selectedDate, setSelectedDate] = useState(() => searchParams.get("date") || todayIso);
  const [cursorDate, setCursorDate] = useState(() => {
    const dp = searchParams.get("date");
    if (dp) {
      const parsed = new Date(`${dp}T12:00:00`);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  });

  const [summaryDays, setSummaryDays] = useState<Record<string, CalendarDaySummary>>({});
  const [dayDetail, setDayDetail] = useState<CalendarDayDetail | null>(null);
  const [loadingDay, setLoadingDay] = useState(false);

  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [dayModalOpen, setDayModalOpen] = useState(() => searchParams.get("open") === "1");
  const [viewerItems, setViewerItems] = useState<MediaItem[]>([]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const monthSectionRefs = useRef<(HTMLElement | null)[]>([]);
  const hasInitialScrolledRef = useRef(false);
  const [visibleMonth, setVisibleMonth] = useState(() => cursorDate.getMonth());
  const [scrollTick, setScrollTick] = useState(0);

  const {
    items: pendingUploads,
    retryUpload,
    dismissUpload,
    subscribeUploaded,
  } = useUploadQueue();
  const dayPending = useMemo(
    () => pendingUploads.filter((p) => p.takenDate === selectedDate),
    [pendingUploads, selectedDate]
  );

  useEffect(() => {
    if (searchParams.get("open") === "1") {
      setDayModalOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("open");
      setSearchParams(next, { replace: true });
    }
    if (searchParams.get("create") === "1") {
      setEditingEvent(null);
      setEventModalOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const summaryRange = useMemo(() => {
    const y = cursorDate.getFullYear();
    if (view === "year" || view === "month") {
      return { start: `${y}-01-01`, end: `${y}-12-31` };
    }
    const m = cursorDate.getMonth();
    const start = new Date(y, m, 1);
    start.setDate(start.getDate() - 7);
    const end = new Date(y, m + 1, 0);
    end.setDate(end.getDate() + 7);
    return { start: toIso(start), end: toIso(end) };
  }, [cursorDate, view]);

  const loadSummary = useCallback(async () => {
    try {
      const resp = await apiRequest<CalendarSummaryResponse>(
        `/calendar/summary?start_date=${summaryRange.start}&end_date=${summaryRange.end}`
      );
      setSummaryDays(resp.days);
    } catch {
      setSummaryDays({});
    }
  }, [summaryRange]);

  useEffect(() => {
    return subscribeUploaded(({ item, takenDate, replaced }) => {
      if (replaced) {
        setDayDetail((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            photos: prev.photos.map((p) => (p.id === item.id ? item : p)),
            videos: prev.videos.map((v) => (v.id === item.id ? item : v)),
          };
        });
      } else if (takenDate === selectedDate) {
        setDayDetail((prev) => {
          if (!prev) return prev;
          if (item.media_type === "video") {
            if (prev.videos.some((v) => v.id === item.id)) return prev;
            return { ...prev, videos: [item, ...prev.videos] };
          }
          if (prev.photos.some((p) => p.id === item.id)) return prev;
          return { ...prev, photos: [item, ...prev.photos] };
        });
      }
      void loadSummary();
    });
  }, [selectedDate, subscribeUploaded, loadSummary]);

  const loadDayDetail = useCallback(async (iso: string) => {
    setLoadingDay(true);
    try {
      const detail = await apiRequest<CalendarDayDetail>(`/calendar/day/${iso}`);
      setDayDetail(detail);
    } catch {
      setDayDetail(null);
    } finally {
      setLoadingDay(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    void loadDayDetail(selectedDate);
  }, [selectedDate, loadDayDetail]);

  const selectDate = (iso: string) => {
    setSelectedDate(iso);
    const parsed = new Date(`${iso}T12:00:00`);
    if (!Number.isNaN(parsed.getTime())) {
      setCursorDate(parsed);
      setVisibleMonth(parsed.getMonth());
      setScrollTick((t) => t + 1);
    }
  };

  const navigatePeriod = (delta: number) => {
    const next = new Date(cursorDate);
    if (view === "year") next.setFullYear(next.getFullYear() + delta);
    else if (view === "month") next.setMonth(next.getMonth() + delta);
    else if (view === "week") next.setDate(next.getDate() + delta * 7);
    else next.setDate(next.getDate() + delta);
    setCursorDate(next);
    setVisibleMonth(next.getMonth());
    if (view === "month") setScrollTick((t) => t + 1);
    if (view === "day" || view === "week") setSelectedDate(toIso(next));
  };

  const deleteEvent = async (ev: CalendarEvent) => {
    try {
      await apiRequest(`/calendar/events/${ev.id}`, { method: "DELETE" });
      toast.success("Event removed.");
      void loadSummary();
      void loadDayDetail(selectedDate);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete event.");
    }
  };

  const activeYear = cursorDate.getFullYear();

  const yearMonths = useMemo(() => {
    return MONTHS.map((name, mIdx) => {
      const firstDow = new Date(activeYear, mIdx, 1).getDay();
      const daysInMonth = new Date(activeYear, mIdx + 1, 0).getDate();
      const blanks = Array.from({ length: firstDow }, (_, i) => i);
      const days = Array.from({ length: daysInMonth }, (_, i) => {
        const d = i + 1;
        return { iso: toIso(new Date(activeYear, mIdx, d)), day: d };
      });
      return { index: mIdx, name, blanks, days };
    });
  }, [activeYear]);

  // Scroll the active month section into view on mount or explicit navigation.
  useEffect(() => {
    if (view !== "month") return;
    const container = scrollContainerRef.current;
    const target = monthSectionRefs.current[cursorDate.getMonth()];
    if (!container || !target) return;
    const top = Math.max(0, target.offsetTop - 44);
    container.scrollTo({
      top,
      behavior: hasInitialScrolledRef.current ? "smooth" : "auto",
    });
    hasInitialScrolledRef.current = true;
    setVisibleMonth(cursorDate.getMonth());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, activeYear, scrollTick]);

  const handleCalendarScroll = () => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const anchor = container.scrollTop + 72;
    let current = 0;
    for (let i = 0; i < monthSectionRefs.current.length; i += 1) {
      const el = monthSectionRefs.current[i];
      if (el && el.offsetTop <= anchor) {
        current = i;
      }
    }
    setVisibleMonth((prev) => (prev === current ? prev : current));
  };

  const weekDays = useMemo(() => {
    const base = new Date(`${selectedDate}T12:00:00`);
    const sunday = new Date(base);
    sunday.setDate(base.getDate() - base.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(sunday);
      d.setDate(sunday.getDate() + i);
      return { iso: toIso(d), dateObj: d };
    });
  }, [selectedDate]);

  const years = useMemo(() => {
    const cur = new Date().getFullYear();
    return Array.from({ length: 40 }, (_, i) => cur + 5 - i);
  }, []);

  const dayMedia = [...(dayDetail?.photos || []), ...(dayDetail?.videos || [])];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">Memory Calendar</h2>
          <p className="text-sm text-muted mt-0.5">
            Select any date to revisit photos, videos, journal entries, and important milestones.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setEditingEvent(null);
            setEventModalOpen(true);
          }}
        >
          <CalendarPlus className="h-4 w-4" />
          Add event
        </Button>
      </div>

      {/* Controls */}
      <div className="rounded-xl card-surface p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => navigatePeriod(-1)} aria-label="Previous">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              selectDate(todayIso);
            }}
          >
            Today
          </Button>
          <Button variant="outline" size="icon" onClick={() => navigatePeriod(1)} aria-label="Next">
            <ChevronRight className="h-4 w-4" />
          </Button>

          <select
            value={view === "month" ? visibleMonth : cursorDate.getMonth()}
            onChange={(e) => {
              const next = new Date(cursorDate);
              next.setMonth(Number(e.target.value));
              setCursorDate(next);
              setVisibleMonth(next.getMonth());
              setScrollTick((t) => t + 1);
            }}
            className="h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-foreground"
          >
            {MONTHS.map((m, i) => (
              <option key={m} value={i}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={cursorDate.getFullYear()}
            onChange={(e) => {
              const next = new Date(cursorDate);
              next.setFullYear(Number(e.target.value));
              setCursorDate(next);
              setScrollTick((t) => t + 1);
            }}
            className="h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-foreground"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <Input
            type="date"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) selectDate(e.target.value);
            }}
            className="w-40 h-9 text-xs"
            title="Jump to date"
          />
        </div>

        <div className="inline-flex rounded-lg bg-surface-muted p-0.5 border border-border">
          {(["month", "week", "day", "year"] as CalendarView[]).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={cn(
                "px-3 py-1.5 rounded-md text-xs font-medium capitalize cursor-pointer transition-colors",
                view === v ? "bg-surface text-accent shadow-sm" : "text-muted hover:text-foreground"
              )}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {/* Main Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className={cn(view === "day" ? "lg:col-span-4" : "lg:col-span-8")}>
          {view === "month" && (
            <div className="rounded-2xl card-surface overflow-hidden">
              <div
                ref={scrollContainerRef}
                onScroll={handleCalendarScroll}
                className="relative max-h-[70dvh] lg:max-h-[74vh] overflow-y-auto overscroll-contain scroll-smooth"
              >
                {/* Sticky weekday header */}
                <div className="sticky top-0 z-20 grid grid-cols-7 bg-surface/95 backdrop-blur-md border-b border-border/70 px-3 sm:px-5 py-2.5">
                  {WEEKDAYS.map((d) => (
                    <div
                      key={d}
                      className="text-center text-[11px] font-semibold uppercase tracking-widest text-subtle"
                    >
                      {d}
                    </div>
                  ))}
                </div>

                <div className="px-3 sm:px-5 py-4 space-y-8">
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const next = new Date(activeYear - 1, 11, 1);
                        setCursorDate(next);
                        setVisibleMonth(11);
                        setScrollTick((t) => t + 1);
                      }}
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      View {activeYear - 1}
                    </Button>
                  </div>

                  {yearMonths.map((month) => (
                    <section
                      key={`${activeYear}-${month.index}`}
                      data-month={month.index}
                      ref={(el) => {
                        monthSectionRefs.current[month.index] = el;
                      }}
                      className="scroll-mt-12"
                    >
                      <div className="flex items-baseline justify-between mb-3.5 px-1">
                        <h3 className="font-display text-2xl sm:text-3xl font-semibold text-foreground">
                          {month.name}
                        </h3>
                        <span className="text-xs text-subtle font-medium">{activeYear}</span>
                      </div>
                      <div className="grid grid-cols-7 gap-y-4 sm:gap-y-5 gap-x-1 sm:gap-x-2">
                        {month.blanks.map((b) => (
                          <div key={`blank-${month.index}-${b}`} />
                        ))}
                        {month.days.map((cell) => {
                          const summary = summaryDays[cell.iso];
                          const isToday = cell.iso === todayIso;
                          const isSelected = cell.iso === selectedDate;
                          const mediaCount =
                            (summary?.photos_count || 0) + (summary?.videos_count || 0);
                          const hasPhoto = Boolean(summary?.sample_thumbnail_url);
                          const hasOther = Boolean(
                            summary && (summary.journals_count > 0 || summary.events_count > 0)
                          );
                          return (
                            <button
                              key={cell.iso}
                              type="button"
                              onClick={() => {
                                selectDate(cell.iso);
                                setDayModalOpen(true);
                              }}
                              className="group flex flex-col items-center gap-1.5 focus:outline-none cursor-pointer"
                              aria-label={`${cell.iso}${mediaCount ? `, ${mediaCount} photo(s)/video(s)` : ""}`}
                            >
                              <div
                                className={cn(
                                  "relative flex h-11 w-11 sm:h-15 sm:w-15 items-center justify-center rounded-full overflow-hidden transition-transform duration-200 group-hover:scale-105",
                                  hasPhoto
                                    ? cn(
                                        "ring-2 ring-offset-2 ring-offset-surface bg-surface-muted",
                                        isSelected ? "ring-foreground" : "ring-foreground/75"
                                      )
                                    : isToday
                                      ? "bg-accent text-accent-fg font-semibold shadow-sm"
                                      : isSelected
                                        ? "ring-2 ring-foreground bg-accent-soft text-foreground font-semibold"
                                        : hasOther
                                          ? "border-2 border-foreground/50 bg-surface-muted/70 text-foreground font-medium"
                                          : "border border-border/80 bg-surface-muted/35 text-foreground/85 group-hover:bg-surface-muted"
                                )}
                              >
                                {hasPhoto ? (
                                  <>
                                    <img
                                      src={summary!.sample_thumbnail_url!}
                                      alt=""
                                      loading="lazy"
                                      className="h-full w-full object-cover"
                                    />
                                    <div className="absolute inset-0 bg-black/20 group-hover:bg-black/10 transition-colors" />
                                    <span className="relative z-10 text-xs sm:text-sm font-bold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
                                      {cell.day}
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-xs sm:text-sm font-medium">{cell.day}</span>
                                )}
                              </div>

                              <div className="flex items-center justify-center gap-1 min-h-[14px]">
                                {mediaCount > 1 && (
                                  <span className="rounded-full bg-foreground px-1.5 py-0 text-[9px] font-semibold leading-tight text-background">
                                    {mediaCount}
                                  </span>
                                )}
                                {summary?.journals_count ? (
                                  <span
                                    className="h-1.5 w-1.5 rounded-full bg-foreground/65"
                                    title="Journal"
                                  />
                                ) : null}
                                {summary?.events_count ? (
                                  <span
                                    className="h-1.5 w-1.5 rounded-full border border-foreground"
                                    title="Event"
                                  />
                                ) : null}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))}

                  <div className="flex justify-center pt-2 pb-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const next = new Date(activeYear + 1, 0, 1);
                        setCursorDate(next);
                        setVisibleMonth(0);
                        setScrollTick((t) => t + 1);
                      }}
                    >
                      View {activeYear + 1}
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
              <p className="px-4 py-2.5 border-t border-border/60 text-center text-[11px] text-subtle">
                Scroll through months smoothly. Every circle shows your most recent photo — tap any date to open all memories.
              </p>
            </div>
          )}

          {view === "week" && (
            <div className="flex overflow-x-auto snap-x snap-mandatory gap-2.5 pb-2 sm:grid sm:grid-cols-7 sm:overflow-visible sm:pb-0">
              {weekDays.map((w) => {
                const summary = summaryDays[w.iso];
                const isSelected = w.iso === selectedDate;
                return (
                  <button
                    key={w.iso}
                    type="button"
                    onClick={() => selectDate(w.iso)}
                    className={cn(
                      "rounded-xl card-surface p-3.5 text-left flex flex-col gap-2 cursor-pointer transition-all min-h-[140px] min-w-[145px] shrink-0 snap-start sm:min-w-0 sm:shrink",
                      isSelected && "ring-2 ring-accent bg-accent-soft/40"
                    )}
                  >
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-subtle">
                        {WEEKDAYS[w.dateObj.getDay()]}
                      </p>
                      <p className={cn("font-display text-2xl font-semibold", w.iso === todayIso && "text-accent")}>
                        {w.dateObj.getDate()}
                      </p>
                    </div>
                    {summary && summary.total_count > 0 ? (
                      <div className="space-y-1 text-[11px] text-muted mt-auto">
                        {summary.photos_count > 0 && <p>{summary.photos_count} photo(s)</p>}
                        {summary.videos_count > 0 && <p>{summary.videos_count} video(s)</p>}
                        {summary.journals_count > 0 && <p>{summary.journals_count} journal(s)</p>}
                        {summary.events_count > 0 && <p className="text-danger">{summary.events_count} event(s)</p>}
                      </div>
                    ) : (
                      <p className="text-[11px] text-subtle mt-auto">Quiet day</p>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {view === "year" && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {MONTHS.map((mName, mIdx) => {
                const y = cursorDate.getFullYear();
                const firstDow = new Date(y, mIdx, 1).getDay();
                const days = new Date(y, mIdx + 1, 0).getDate();
                const blanks = Array.from({ length: firstDow }, (_, i) => i);
                const nums = Array.from({ length: days }, (_, i) => i + 1);
                return (
                  <div key={mName} className="rounded-xl card-surface p-3 space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCursorDate(new Date(y, mIdx, 1));
                        setView("month");
                      }}
                      className="text-sm font-semibold text-foreground hover:text-accent cursor-pointer"
                    >
                      {mName}
                    </button>
                    <div className="grid grid-cols-7 gap-0.5 text-center">
                      {blanks.map((b) => (
                        <span key={`b-${b}`} />
                      ))}
                      {nums.map((d) => {
                        const iso = `${y}-${String(mIdx + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
                        const hasMemory = (summaryDays[iso]?.total_count || 0) > 0;
                        return (
                          <button
                            key={d}
                            type="button"
                            onClick={() => {
                              selectDate(iso);
                              setView("month");
                            }}
                            className={cn(
                              "h-5 w-5 mx-auto rounded text-[10px] flex items-center justify-center cursor-pointer",
                              hasMemory
                                ? "bg-accent text-accent-fg font-semibold"
                                : "text-muted hover:bg-surface-muted"
                            )}
                          >
                            {d}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {view === "day" && (
            <Card>
              <CardHeader>
                <CardTitle>Selected Date</CardTitle>
                <CardDescription>Quick actions for {selectedDate}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                <Button className="w-full" size="sm" onClick={() => setUploadOpen(true)}>
                  <Upload className="h-3.5 w-3.5" />
                  Upload media for this day
                </Button>
                <Button className="w-full" size="sm" variant="outline" asChild>
                  <Link to={`/journal?new=1&date=${selectedDate}`}>
                    <BookOpen className="h-3.5 w-3.5" />
                    Write journal entry
                  </Link>
                </Button>
                <Button
                  className="w-full"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditingEvent(null);
                    setEventModalOpen(true);
                  }}
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  Add event or milestone
                </Button>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right Day Memory Details */}
        <Card className={cn(view === "day" ? "lg:col-span-8" : "lg:col-span-4", "h-fit lg:sticky lg:top-20")}>
          <CardHeader className="flex-row items-start justify-between gap-2">
            <div>
              <CardTitle className="text-2xl">
                {new Date(`${selectedDate}T12:00:00`).toLocaleDateString("en-US", {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                })}
              </CardTitle>
              <CardDescription>Complete memories attached to this date.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setUploadOpen(true)}>
                <Upload className="h-3.5 w-3.5" />
                Media
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link to={`/journal?new=1&date=${selectedDate}`}>
                  <BookOpen className="h-3.5 w-3.5" />
                  Journal
                </Link>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditingEvent(null);
                  setEventModalOpen(true);
                }}
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                Event
              </Button>
            </div>

            {loadingDay ? (
              <p className="text-sm text-muted py-4">Loading memories…</p>
            ) : !dayDetail ||
              (dayMedia.length === 0 && dayDetail.journals.length === 0 && dayDetail.events.length === 0) ? (
              <EmptyState
                icon={<CalendarDays className="h-5 w-5" />}
                title="No memories on this day yet"
                description="Add a photo, journal reflection, birthday, or reminder to bring this date to life."
              />
            ) : (
              <>
                {dayDetail.events.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                      Events & Milestones
                    </p>
                    {dayDetail.events.map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-lg border border-border bg-surface-muted/40 p-3 flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-sm font-medium text-foreground">{ev.title}</p>
                            <Badge variant="muted" className="text-[10px] capitalize">
                              {ev.event_type.replace("_", " ")}
                            </Badge>
                            {ev.is_recurring_yearly && (
                              <span title="Repeats yearly" className="text-accent">
                                <Repeat className="h-3 w-3" />
                              </span>
                            )}
                          </div>
                          {ev.description && (
                            <p className="text-xs text-muted mt-1">{ev.description}</p>
                          )}
                        </div>
                        <div className="flex gap-1 shrink-0">
                          <button
                            onClick={() => {
                              setEditingEvent(ev);
                              setEventModalOpen(true);
                            }}
                            className="p-1 rounded hover:bg-surface text-muted hover:text-foreground cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => deleteEvent(ev)}
                            className="p-1 rounded hover:bg-danger-soft text-muted hover:text-danger cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {dayMedia.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                      Photos & Videos ({dayMedia.length})
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {dayMedia.map((m, idx) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setViewerItems(dayMedia);
                            setViewerIndex(idx);
                          }}
                          className="aspect-square rounded-lg overflow-hidden border border-border bg-surface-muted cursor-pointer"
                        >
                          {m.thumbnail_url ? (
                            <img src={m.thumbnail_url} alt="" className="w-full h-full object-cover" />
                          ) : m.media_type === "video" ? (
                            <video
                              src={`${m.original_url}#t=0.1`}
                              muted
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover bg-black pointer-events-none"
                            />
                          ) : (
                            <img src={m.preview_url || m.original_url} alt="" className="w-full h-full object-cover" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {dayDetail.journals.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                      Journal Entries ({dayDetail.journals.length})
                    </p>
                    {dayDetail.journals.map((j) => (
                      <Link
                        key={j.id}
                        to={`/journal?entry=${j.id}`}
                        className="block rounded-lg border border-border bg-surface-muted/40 p-3 hover:border-accent/50 transition-colors"
                      >
                        <p className="text-sm font-medium text-foreground">{j.title}</p>
                        <p className="text-xs text-muted line-clamp-2 mt-1">{j.content_text}</p>
                      </Link>
                    ))}
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <EventFormModal
        open={eventModalOpen}
        onOpenChange={setEventModalOpen}
        event={editingEvent}
        defaultDate={selectedDate}
        onSaved={() => {
          void loadSummary();
          void loadDayDetail(selectedDate);
        }}
      />

      {/* Instagram-Style Date Photos & Memories Modal */}
      <Dialog open={dayModalOpen} onOpenChange={setDayModalOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="text-3xl">
              {new Date(`${selectedDate}T12:00:00`).toLocaleDateString("en-US", {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </DialogTitle>
            <DialogDescription>
              {dayMedia.length > 0
                ? `${dayMedia.length} photo(s)/video(s) captured on this day — click any photo to view in full original phone quality.`
                : "All photos, videos, journal reflections, and events for this date."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setUploadOpen(true)}>
                <Upload className="h-3.5 w-3.5" />
                Upload photos to this date
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link to={`/journal?new=1&date=${selectedDate}`}>
                  <BookOpen className="h-3.5 w-3.5" />
                  Write journal
                </Link>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditingEvent(null);
                  setEventModalOpen(true);
                }}
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                Add event
              </Button>
            </div>

            {loadingDay && dayPending.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted">Loading memories…</p>
            ) : dayMedia.length === 0 && dayPending.length === 0 && (!dayDetail || (dayDetail.journals.length === 0 && dayDetail.events.length === 0)) ? (
              <EmptyState
                icon={<ImageIcon className="h-5 w-5" />}
                title="No photos or memories on this date yet"
                description="Upload one or multiple photos right here — they will be preserved in exact original phone quality and appear inside this date's circle."
              />
            ) : (
              <>
                {(dayMedia.length > 0 || dayPending.length > 0) && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                    {dayPending.map((p) => (
                      <PendingUploadCard
                        key={p.tempId}
                        item={p}
                        onRetry={retryUpload}
                        onDismiss={dismissUpload}
                      />
                    ))}
                    {dayMedia.map((m, idx) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setViewerItems(dayMedia);
                          setViewerIndex(idx);
                        }}
                        className="group relative aspect-square rounded-xl overflow-hidden border border-border bg-surface-muted cursor-pointer"
                      >
                        {m.thumbnail_url ? (
                          <img
                            src={m.thumbnail_url}
                            alt={m.caption || m.original_filename}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        ) : m.media_type === "video" ? (
                          <video
                            src={`${m.original_url}#t=0.1`}
                            muted
                            playsInline
                            preload="metadata"
                            className="h-full w-full object-cover bg-black pointer-events-none"
                          />
                        ) : (
                          <img
                            src={m.preview_url || m.original_url}
                            alt={m.caption || m.original_filename}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        )}
                        {m.media_type === "video" && (
                          <span className="absolute right-2 top-2 rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
                            VIDEO
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {dayDetail && dayDetail.events.length > 0 && (
                  <div className="space-y-2 border-t border-border pt-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                      Events &amp; Milestones ({dayDetail.events.length})
                    </p>
                    {dayDetail.events.map((ev) => (
                      <div key={ev.id} className="rounded-lg border border-border bg-surface-muted/40 p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">{ev.title}</p>
                          {ev.description && <p className="text-xs text-muted mt-0.5">{ev.description}</p>}
                        </div>
                        <Badge variant="muted" className="text-[10px] capitalize shrink-0">
                          {ev.event_type.replace("_", " ")}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}

                {dayDetail && dayDetail.journals.length > 0 && (
                  <div className="space-y-2 border-t border-border pt-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                      Journal Entries ({dayDetail.journals.length})
                    </p>
                    {dayDetail.journals.map((j) => (
                      <Link
                        key={j.id}
                        to={`/journal?entry=${j.id}`}
                        className="block rounded-lg border border-border bg-surface-muted/40 p-3 hover:border-foreground/50 transition-colors"
                      >
                        <p className="text-sm font-medium text-foreground">{j.title}</p>
                        <p className="text-xs text-muted line-clamp-2 mt-1">{j.content_text}</p>
                      </Link>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <MediaUploadModal
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        defaultTakenDate={selectedDate}
        onUploaded={() => {
          void loadSummary();
          void loadDayDetail(selectedDate);
        }}
      />

      <MediaViewerModal
        items={viewerItems}
        currentIndex={viewerIndex}
        onClose={() => setViewerIndex(null)}
        onIndexChange={setViewerIndex}
        onUpdated={() => void loadDayDetail(selectedDate)}
        onTrashed={() => {
          setViewerIndex(null);
          void loadSummary();
          void loadDayDetail(selectedDate);
        }}
      />
    </div>
  );
}
