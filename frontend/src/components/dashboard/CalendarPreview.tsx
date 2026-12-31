import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { apiRequest } from "@/lib/api";
import type { CalendarDaySummary, CalendarSummaryResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export function CalendarPreview({ timezone }: { timezone: string }) {
  const navigate = useNavigate();
  const todayInfo = useMemo(() => {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        year: "numeric",
        month: "numeric",
        day: "numeric",
        timeZone: timezone || "Asia/Manila",
      }).formatToParts(new Date());
      const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 1);
      return { year: get("year"), month: get("month") - 1, day: get("day") };
    } catch {
      const d = new Date();
      return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
    }
  }, [timezone]);

  const [viewYear, setViewYear] = useState(todayInfo.year);
  const [viewMonth, setViewMonth] = useState(todayInfo.month);
  const [summary, setSummary] = useState<Record<string, CalendarDaySummary>>({});

  useEffect(() => {
    const start = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-01`;
    const lastDay = new Date(viewYear, viewMonth + 1, 0).getDate();
    const end = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    void apiRequest<CalendarSummaryResponse>(`/calendar/summary?start_date=${start}&end_date=${end}`)
      .then((res) => setSummary(res.days))
      .catch(() => setSummary({}));
  }, [viewYear, viewMonth]);

  const monthLabel = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
  }).format(new Date(viewYear, viewMonth, 1));

  const firstDayOffset = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDayOffset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-foreground">{monthLabel}</p>
        <div className="flex items-center gap-1">
          <button
            onClick={prevMonth}
            className="p-1 rounded-md hover:bg-surface-muted text-muted hover:text-foreground transition-colors cursor-pointer"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={() => {
              setViewYear(todayInfo.year);
              setViewMonth(todayInfo.month);
            }}
            className="px-2 py-0.5 text-[11px] font-medium rounded hover:bg-surface-muted text-accent cursor-pointer"
          >
            Today
          </button>
          <button
            onClick={nextMonth}
            className="p-1 rounded-md hover:bg-surface-muted text-muted hover:text-foreground transition-colors cursor-pointer"
            aria-label="Next month"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((day) => (
          <div key={day} className="text-[11px] font-medium text-subtle py-1">
            {day}
          </div>
        ))}
        {cells.map((day, idx) => {
          const isToday =
            day === todayInfo.day && viewMonth === todayInfo.month && viewYear === todayInfo.year;
          const iso =
            day !== null
              ? `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
              : "";
          const daySummary = iso ? summary[iso] : undefined;
          const hasMemory = Boolean(daySummary && daySummary.total_count > 0);
          const photoUrl = daySummary?.sample_thumbnail_url || null;
          return (
            <button
              key={`${idx}-${day ?? "empty"}`}
              type="button"
              disabled={day === null}
              onClick={() => day !== null && navigate(`/calendar?date=${iso}&open=1`)}
              className={cn(
                "mx-auto h-9 w-9 flex items-center justify-center rounded-full text-xs transition-transform relative cursor-pointer disabled:pointer-events-none overflow-hidden hover:scale-105",
                day === null && "invisible",
                photoUrl
                  ? "ring-2 ring-foreground ring-offset-1 ring-offset-surface bg-surface-muted"
                  : isToday
                    ? "bg-accent text-accent-fg font-semibold shadow-sm"
                    : hasMemory
                      ? "border border-foreground/60 bg-surface-muted text-foreground font-medium"
                      : "text-foreground/85 hover:bg-surface-muted"
              )}
            >
              {photoUrl ? (
                <>
                  <img src={photoUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
                  <span className="absolute inset-0 bg-black/25" />
                  <span className="relative z-10 font-bold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                    {day}
                  </span>
                </>
              ) : (
                <span>{day}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
