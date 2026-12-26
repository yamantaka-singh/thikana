import { CalendarClock, History, Info } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { campusNow } from "@/lib/freeRooms";
import { inExamWeek, isStale, updatedLabel } from "@/lib/freshness";
import { CONFIG } from "../config";

export type ExamWeeks = readonly { from: string; to: string }[];

type FreshnessBannersProps = {
  /** ISO time of the data being shown. */
  updatedAt: string;
  /** Exam-week ranges: the index's own, else CONFIG's. */
  examWeeks: ExamWeeks;
  now: Date;
  /** ISO date the screen is showing, for exam week; today on campus when left out. */
  date?: string;
};

/**
 * Calm notices above the list: the timetable is a sample (`CONFIG.sampleData`), the data is old,
 * or it is exam week. Renders nothing otherwise.
 */
export function FreshnessBanners({ updatedAt, examWeeks, now, date }: FreshnessBannersProps) {
  const today = campusNow(now).isoDate;
  const shown = date ?? today;
  const stale = isStale(updatedAt, now);
  const exam = inExamWeek(shown, examWeeks);
  const sample = CONFIG.sampleData;
  if (!sample && !stale && !exam) return null;
  return (
    <div className="flex flex-col gap-3">
      {sample && (
        <Banner icon={<Info aria-hidden="true" />} title="Sample timetable">
          Not the real Chandigarh University schedule yet: check the door.
        </Banner>
      )}
      {stale && (
        <Banner icon={<History aria-hidden="true" />} title="This timetable may be out of date">
          The last update was {updatedLabel(updatedAt, now)}. Rooms may have changed since, so check
          the door before you settle in.
        </Banner>
      )}
      {exam && (
        <Banner
          icon={<CalendarClock aria-hidden="true" />}
          title={shown === today ? "It’s exam week" : "It’s exam week that day"}
        >
          Thikana shows the regular timetable, which may not match exam seating.
        </Banner>
      )}
    </div>
  );
}

type BannerProps = { icon: ReactNode; title: string; children: ReactNode };

function Banner({ icon, title, children }: BannerProps) {
  const titleId = useId();
  return (
    <Alert role="status" aria-labelledby={titleId}>
      {icon}
      <AlertTitle id={titleId}>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

/** The quiet provenance line under the list. Never moves, never animates. */
export function FreshnessFooter({ updatedAt, now }: { updatedAt: string; now: Date }) {
  return (
    <footer className="text-muted-foreground text-sm">
      {`per timetable · updated ${updatedLabel(updatedAt, now)}`}
    </footer>
  );
}
