import { type FreeRoom, toHHMM, toMinutes } from "@/lib/freeRooms";
import { cn } from "@/lib/utils";

// One geometry for real rows and skeleton rows, so loading never shifts the page.
// 72 px: a 28 px serif id over a 20 px floor line, with 12 px above and below.
const ROW_CLASS =
  "grid h-18 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-border border-b";

type RoomListProps = {
  /** From `freeRooms`: already filtered and sorted, best first. */
  rooms: readonly FreeRoom[];
  /** The minute of the day the list is for. */
  at: number;
  /** True when the user picked a time; false while following the clock. */
  picked: boolean;
  /** From `nextFreeAt`, only read when `rooms` is empty. */
  nextFree: number | null;
};

/** `168` → `2h 48m`, `45` → `45m`, `120` → `2h`. */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

const floorName = (floor: number) => (floor === 0 ? "Ground floor" : `Floor ${floor}`);

function roomLabel(room: FreeRoom): string {
  const when = room.restOfDay ? "free for the rest of the day" : `free until ${room.freeUntil}`;
  return `${room.id}, ${floorName(room.floor).toLowerCase()}, ${when}`;
}

export function RoomList({ rooms, at, picked, nextFree }: RoomListProps) {
  if (rooms.length === 0) return <NoRooms at={at} picked={picked} nextFree={nextFree} />;
  return (
    <ul aria-label="Free rooms" className="border-border border-t">
      {rooms.map((room, i) => (
        // Stable keys and `data-best` are the hooks T6's row motion and circle attach to.
        <RoomRow key={room.id} room={room} at={at} best={i === 0} />
      ))}
    </ul>
  );
}

function RoomRow({ room, at, best }: { room: FreeRoom; at: number; best: boolean }) {
  return (
    <li aria-label={roomLabel(room)} data-best={best || undefined} className={ROW_CLASS}>
      <div className="flex min-w-0 flex-col">
        <span data-slot="room-id" className="truncate font-serif text-display-sm">
          {room.id}
        </span>
        <span className="text-muted-foreground text-sm">{floorName(room.floor)}</span>
      </div>
      {room.restOfDay ? (
        <p className="text-right font-medium text-sm">free for the rest of the day</p>
      ) : (
        <div className="flex flex-col items-end text-right">
          <p className="flex items-baseline gap-1.5">
            <span className="text-muted-foreground text-sm">free until</span>{" "}
            <time dateTime={room.freeUntil} className="font-serif text-display-sm">
              {room.freeUntil}
            </time>
          </p>
          <span className="text-muted-foreground text-sm">
            ({formatDuration(toMinutes(room.freeUntil) - at)})
          </span>
        </div>
      )}
    </li>
  );
}

function NoRooms({ at, picked, nextFree }: Omit<RoomListProps, "rooms">) {
  const title = picked ? `No rooms free at ${toHHMM(at)}` : "No rooms free right now";
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card px-5 py-8">
      <span aria-hidden="true" className="mb-2 h-px w-8 bg-primary" />
      <p className="font-serif text-display-sm">{title}</p>
      {nextFree === null ? (
        <p className="max-w-[36ch] text-muted-foreground">Nothing frees up again today.</p>
      ) : (
        <p className="max-w-[36ch] text-muted-foreground">
          Next room frees at{" "}
          <time dateTime={toHHMM(nextFree)} className="font-medium text-foreground">
            {toHHMM(nextFree)}
          </time>
          .
        </p>
      )}
    </div>
  );
}

/** A muted placeholder bar: 4 px radius, slow pulse unless reduced motion. */
export function SkeletonBar({ className }: { className: string }) {
  return <div className={cn("rounded-sm bg-muted motion-safe:animate-skeleton", className)} />;
}

const SKELETON_ROWS = 3;

/** Placeholder rows with exactly the real rows' geometry. */
export function RoomListSkeleton() {
  return (
    <div aria-hidden="true" className="border-border border-t">
      {Array.from({ length: SKELETON_ROWS }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders, never reordered
        <div key={i} data-skeleton-row className={ROW_CLASS}>
          <div className="flex flex-col gap-2">
            <SkeletonBar className="h-5 w-20" />
            <SkeletonBar className="h-3 w-14" />
          </div>
          <div className="flex flex-col items-end gap-2">
            <SkeletonBar className="h-5 w-28" />
            <SkeletonBar className="h-3 w-12" />
          </div>
        </div>
      ))}
    </div>
  );
}
