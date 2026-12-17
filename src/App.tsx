import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { BlockPicker } from "@/components/BlockPicker";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BLOCK_ID, type BlockFile, type BlockIndex } from "../shared/types";

const STORAGE_KEY = "thikana:block";
const BLOCK_PARAM = "block";
const MAX_BLOCKS = 64;
const MAX_NAME_LENGTH = 64;

// ---------------------------------------------------------------------------
// Data: fetch, shape checks, block memory. Our own API is trusted (ADR 0001),
// so these are cheap structural checks, not a schema library in the bundle.
// ---------------------------------------------------------------------------

type Failure = "not-synced" | "unreachable" | "malformed";
type Loaded<T> = { ok: true; value: T } | { ok: false; failure: Failure };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function isBlockIndex(v: unknown): v is BlockIndex {
  return (
    isRecord(v) &&
    typeof v.updatedAt === "string" &&
    Array.isArray(v.blocks) &&
    v.blocks.length <= MAX_BLOCKS &&
    v.blocks.every(
      (b) =>
        isRecord(b) &&
        typeof b.id === "string" &&
        BLOCK_ID.test(b.id) &&
        typeof b.name === "string" &&
        b.name.length > 0 &&
        b.name.length <= MAX_NAME_LENGTH,
    )
  );
}

function isBlockFile(v: unknown, id: string): v is BlockFile {
  return (
    isRecord(v) &&
    v.block === id &&
    typeof v.updatedAt === "string" &&
    Array.isArray(v.rooms) &&
    v.rooms.every((r) => isRecord(r) && typeof r.id === "string" && typeof r.floor === "number") &&
    Array.isArray(v.busy) &&
    v.busy.every(
      (e) =>
        isRecord(e) &&
        typeof e.room === "string" &&
        typeof e.day === "number" &&
        typeof e.start === "string" &&
        typeof e.end === "string",
    )
  );
}

async function getJson<T>(url: string, accept: (v: unknown) => v is T): Promise<Loaded<T>> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { accept: "application/json" } });
  } catch {
    return { ok: false, failure: "unreachable" };
  }
  if (response.status === 503) return { ok: false, failure: "not-synced" };
  if (!response.ok) return { ok: false, failure: "unreachable" };
  try {
    const body: unknown = await response.json();
    return accept(body) ? { ok: true, value: body } : { ok: false, failure: "malformed" };
  } catch {
    return { ok: false, failure: "malformed" };
  }
}

const fetchIndex = () => getJson("/api/blocks", isBlockIndex);
const fetchBlock = (id: string) =>
  getJson(`/api/blocks/${encodeURIComponent(id)}`, (v): v is BlockFile => isBlockFile(v, id));

// localStorage can throw (blocked storage, private modes): Thikana then simply
// does not remember the block.
function readStoredBlock(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeBlock(id: string | null): void {
  try {
    if (id === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Storage unavailable: nothing to remember or forget.
  }
}

function setBlockParam(id: string | null): void {
  const url = new URL(window.location.href);
  if (id === null) url.searchParams.delete(BLOCK_PARAM);
  else url.searchParams.set(BLOCK_PARAM, id);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/** `?block=` if it is in the index, else the stored block if it is, else null. Drops stale values. */
function resolveBlock(index: BlockIndex): string | null {
  const known = new Set(index.blocks.map((b) => b.id));
  const fromUrl = new URLSearchParams(window.location.search).get(BLOCK_PARAM);
  if (fromUrl !== null) {
    if (known.has(fromUrl)) return fromUrl;
    setBlockParam(null);
  }
  const stored = readStoredBlock();
  if (stored !== null) {
    if (known.has(stored)) return stored;
    storeBlock(null);
  }
  return null;
}

/** Only shapes the first skeleton; the real choice waits for the index. */
const hasBlockHint = () =>
  new URLSearchParams(window.location.search).has(BLOCK_PARAM) || readStoredBlock() !== null;

// ---------------------------------------------------------------------------
// Screen state
// ---------------------------------------------------------------------------

type Screen =
  | { kind: "loading"; index: BlockIndex | null; blockId: string | null }
  | { kind: "not-synced" }
  | { kind: "error"; index: BlockIndex | null; blockId: string | null }
  | { kind: "picker"; index: BlockIndex; currentId: string | null }
  | { kind: "block"; index: BlockIndex; file: BlockFile };

const blockName = (index: BlockIndex, id: string) =>
  index.blocks.find((b) => b.id === id)?.name ?? id;

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: "loading", index: null, blockId: null });
  // Each load takes a ticket; answers to an older ticket are ignored.
  const ticket = useRef(0);

  const loadBlock = useCallback(async (index: BlockIndex, id: string) => {
    const mine = ++ticket.current;
    setScreen({ kind: "loading", index, blockId: id });
    const result = await fetchBlock(id);
    if (mine !== ticket.current) return;
    if (result.ok) {
      setScreen({ kind: "block", index, file: result.value });
      return;
    }
    if (result.failure === "malformed") storeBlock(null);
    setScreen({ kind: "error", index, blockId: id });
  }, []);

  const loadAll = useCallback(async () => {
    const mine = ++ticket.current;
    setScreen({ kind: "loading", index: null, blockId: null });
    const result = await fetchIndex();
    if (mine !== ticket.current) return;
    if (!result.ok) {
      if (result.failure === "malformed") storeBlock(null);
      setScreen(
        result.failure === "not-synced"
          ? { kind: "not-synced" }
          : { kind: "error", index: null, blockId: null },
      );
      return;
    }
    const index = result.value;
    if (index.blocks.length === 0) {
      setScreen({ kind: "not-synced" });
      return;
    }
    const id = resolveBlock(index);
    if (id === null) setScreen({ kind: "picker", index, currentId: null });
    else await loadBlock(index, id);
  }, [loadBlock]);

  useEffect(() => {
    void loadAll();
    return () => {
      ticket.current++;
    };
  }, [loadAll]);

  const pick = (index: BlockIndex, id: string) => {
    storeBlock(id);
    setBlockParam(id);
    void loadBlock(index, id);
  };

  const changeBlock = (index: BlockIndex, currentId: string) => {
    ticket.current++;
    setBlockParam(null);
    setScreen({ kind: "picker", index, currentId });
  };

  const retry = () => {
    if (screen.kind === "error" && screen.index && screen.blockId) {
      void loadBlock(screen.index, screen.blockId);
    } else {
      void loadAll();
    }
  };

  // The header's block switcher, whenever a block is chosen or being opened.
  const chosen =
    screen.kind === "block"
      ? { index: screen.index, id: screen.file.block }
      : (screen.kind === "loading" || screen.kind === "error") && screen.index && screen.blockId
        ? { index: screen.index, id: screen.blockId }
        : null;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-column flex-col px-5 sm:px-6">
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-border border-b">
        <h1 className="flex items-baseline gap-0.5 font-semibold font-serif text-display-sm">
          Thikana
          <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
        </h1>
        {chosen && (
          <Button variant="outline" size="sm" onClick={() => changeBlock(chosen.index, chosen.id)}>
            <span className="font-serif text-base">{chosen.id}</span>{" "}
            <span aria-hidden="true" className="h-4 w-px bg-border" />
            Change block
          </Button>
        )}
      </header>

      <main aria-busy={screen.kind === "loading"} className="flex-1 pt-10 pb-16">
        {screen.kind === "loading" &&
          (screen.blockId || (!screen.index && hasBlockHint()) ? (
            <BlockSkeleton />
          ) : (
            <PickerSkeleton />
          ))}
        {screen.kind === "not-synced" && (
          <StatePanel role="status" title="No timetable yet">
            Thikana loads the timetable from the university each night. Check back tomorrow morning.
          </StatePanel>
        )}
        {screen.kind === "error" && (
          <StatePanel
            role="alert"
            title="Can't reach Thikana. Check your connection."
            action={<Button onClick={retry}>Retry</Button>}
          />
        )}
        {screen.kind === "picker" && (
          <BlockPicker
            blocks={screen.index.blocks}
            currentId={screen.currentId}
            onPick={(id) => pick(screen.index, id)}
          />
        )}
        {screen.kind === "block" && (
          <BlockSummary name={blockName(screen.index, screen.file.block)} file={screen.file} />
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Presentational pieces
// ---------------------------------------------------------------------------

type StatePanelProps = {
  role: "status" | "alert";
  title: string;
  children?: ReactNode;
  action?: ReactNode;
};

function StatePanel({ role, title, children, action }: StatePanelProps) {
  return (
    <section role={role} className="flex flex-col items-start gap-6">
      <div className="flex flex-col gap-3">
        <h2 className="max-w-[22ch] font-serif text-display-lg">{title}</h2>
        {children && <p className="max-w-[36ch] text-muted-foreground">{children}</p>}
      </div>
      {action}
    </section>
  );
}

/** Placeholder for the list area until T5's room list replaces it. */
function BlockSummary({ name, file }: { name: string; file: BlockFile }) {
  const count = file.rooms.length;
  return (
    <section aria-labelledby="block-heading" className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h2 id="block-heading" className="font-serif text-display-xl">
          {name}
        </h2>
        <p className="text-muted-foreground">
          {count} lecture {count === 1 ? "hall" : "halls"}
        </p>
      </div>
      <div className="min-h-48 border-border border-t pt-6 text-muted-foreground text-sm">
        Free rooms will appear here.
      </div>
    </section>
  );
}

const PICKER_RUN_SIZES = [3, 5, 8]; // CU's A, B and D blocks: the real layout, so no shift.

function Bar({ className }: { className: string }) {
  return <div className={cn("rounded-sm bg-muted motion-safe:animate-skeleton", className)} />;
}

function PickerSkeleton() {
  return (
    <div className="flex flex-col gap-10">
      <span className="sr-only">Loading blocks</span>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <Bar className="my-1 h-7 w-4/5" />
        <Bar className="my-1 h-4 w-3/5" />
      </div>
      <div aria-hidden="true" className="flex flex-col">
        {PICKER_RUN_SIZES.map((size) => (
          <div
            key={size}
            className="grid grid-cols-[1.5rem_1fr] gap-x-3 border-border border-t py-4"
          >
            <span className="flex h-14 items-center">
              <Bar className="h-3 w-2.5" />
            </span>
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: size }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders, never reordered
                <div key={i} className="h-14 rounded-lg border border-border bg-card" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function BlockSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      <span className="sr-only">Loading timetable</span>
      <div aria-hidden="true" className="flex flex-col gap-2">
        <Bar className="my-1 h-9 w-44" />
        <Bar className="my-1 h-4 w-28" />
      </div>
      <div aria-hidden="true" className="min-h-48 border-border border-t pt-6">
        <Bar className="h-4 w-40" />
      </div>
    </div>
  );
}
