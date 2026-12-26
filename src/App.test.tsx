// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BlockFile, BlockIndex } from "../shared/types";
import { App, loadMotionFeatures } from "./App";
import { CONFIG } from "./config";

const STORAGE_KEY = "thikana:block";
/** The main campus tiles, D6 (the library) included; C1-C3, DD1 and DD2 are main campus too. */
const MAIN_TILES = [
  "A1",
  "A2",
  "A3",
  "B1",
  "B2",
  "B3",
  "B4",
  "B5",
  "C1",
  "C2",
  "C3",
  "D1",
  "D2",
  "D3",
  "D4",
  "D5",
  "D6",
  "D7",
  "D8",
  "DD1",
  "DD2",
];
const LIBRARY_ID = "D6";
const LIBRARY_NAME = "Block D6, library";
/** Main campus blocks with lecture halls: the data index has no D6. */
const MAIN_IDS = MAIN_TILES.filter((id) => id !== LIBRARY_ID);
const ADESH_IDS = ["E1", "E2", "E3", "E4", "E5", "E6", "E7"];
const IDS = [...MAIN_IDS, ...ADESH_IDS];
const tileName = (id: string) => (id === LIBRARY_ID ? LIBRARY_NAME : `Block ${id}`);
const INDEX: BlockIndex = {
  updatedAt: "2026-12-17T02:00:00.000Z",
  blocks: IDS.map((id) => ({ id, name: `Block ${id}` })),
};
/** The blocks with a timetable, live and in the copy (FAQ, llms.txt): D2 only for now. */
const COPY_IDS = ["D2"];
const indexOf = (ids: readonly string[]): BlockIndex => ({
  updatedAt: INDEX.updatedAt,
  blocks: ids.map((id) => ({ id, name: `Block ${id}` })),
});
const ERROR_TEXT = "Can’t reach Thikana. Check your connection.";
/** Thursday 11:52 in Asia/Kolkata. */
const NOW = new Date("2026-12-17T06:22:00Z");

function blockFile(id: string, roomCount = 3): BlockFile {
  return {
    block: id,
    updatedAt: INDEX.updatedAt,
    rooms: Array.from({ length: roomCount }, (_, i) => ({ id: `${id}-10${i}`, floor: 1 })),
    busy: [],
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

type Route = (url: string) => Response | Promise<Response>;

/** fetch stub: `/data/blocks.json` → index (or override), `/data/<id>.json` → that block's file. */
function mockFetch(overrides: { index?: Route; block?: Route } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/data/blocks.json") return overrides.index ? overrides.index(url) : json(INDEX);
    const match = /^\/data\/([A-Z0-9]+)\.json$/.exec(url);
    if (match?.[1]) return overrides.block ? overrides.block(url) : json(blockFile(match[1]));
    return json({ error: "not found" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const calledUrls = (fetchMock: ReturnType<typeof mockFetch>) =>
  fetchMock.mock.calls.map(([input]) => String(input));

const pickerHeading = () => screen.findByRole("heading", { name: "Which block are you in?" });

function blockButtons() {
  return screen
    .getAllByRole("button")
    .filter((b) => /^Block /.test(b.getAttribute("aria-label") ?? ""));
}

beforeEach(() => {
  // Only the clock is fake by default; Testing Library's waits keep real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("App: block resolution", () => {
  it("shows the picker with the 18 main-campus blocks in index order on first run", async () => {
    const fetchMock = mockFetch();
    render(<App />);

    await pickerHeading();
    const names = blockButtons().map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(MAIN_TILES.map(tileName));
    expect(screen.getByRole("button", { name: "Block B3" }).tagName).toBe("BUTTON");
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json"]);
  });

  it("picking B3 saves it, puts ?block=B3 in the URL and fetches the block file", async () => {
    const fetchMock = mockFetch();
    render(<App />);
    await pickerHeading();

    fireEvent.click(screen.getByRole("button", { name: "Block B3" }));

    expect(await screen.findByRole("heading", { name: "Block B3" })).toBeTruthy();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("B3");
    expect(window.location.search).toBe("?block=B3");
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/B3.json"]);
    expect(screen.getByText("3 lecture halls")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Which block are you in?" })).toBeNull();
  });

  it("skips the picker when a stored block is in the index", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    const fetchMock = mockFetch();
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Block B3" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Which block are you in?" })).toBeNull();
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/B3.json"]);
  });

  it("?block=D8 pre-selects D8, ahead of the stored block", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    window.history.replaceState(null, "", "/?block=D8");
    const fetchMock = mockFetch();
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Block D8" })).toBeTruthy();
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/D8.json"]);
  });

  it("?block=D8 requests the block file alongside the index and waits for the index", async () => {
    window.history.replaceState(null, "", "/?block=D8");
    let releaseIndex: (r: Response) => void = () => {};
    let releaseBlock: (r: Response) => void = () => {};
    const fetchMock = mockFetch({
      index: () => new Promise<Response>((resolve) => (releaseIndex = resolve)),
      block: () => new Promise<Response>((resolve) => (releaseBlock = resolve)),
    });
    render(<App />);

    // Both requests are in flight while neither has answered.
    await waitFor(() =>
      expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/D8.json"]),
    );

    // The block file alone is not enough: the index must list D8 first.
    releaseBlock(json(blockFile("D8")));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(screen.queryByRole("heading", { name: "Block D8" })).toBeNull();
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("true");

    releaseIndex(json(INDEX));
    expect(await screen.findByRole("heading", { name: "Block D8" })).toBeTruthy();
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/D8.json"]);
  });

  it("?block=C9 (not in the index) shows the picker and ignores C9's block file", async () => {
    window.history.replaceState(null, "", "/?block=C9");
    let releaseIndex: (r: Response) => void = () => {};
    const fetchMock = mockFetch({
      index: () => new Promise<Response>((resolve) => (releaseIndex = resolve)),
    });
    render(<App />);
    await waitFor(() =>
      expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/C9.json"]),
    );
    // C9's (valid) file arrives before the index does.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    releaseIndex(json(INDEX));

    await pickerHeading();
    expect(screen.queryByRole("heading", { name: "Block C9" })).toBeNull();
    expect(screen.queryByRole("button", { name: /change block/i })).toBeNull();
    expect(window.location.search).toBe("");
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/C9.json"]);
  });

  it("drops an unlisted ?block= file unread and opens the stored block instead", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    window.history.replaceState(null, "", "/?block=C9");
    // Read, C9's malformed file would clear the stored key.
    const fetchMock = mockFetch({
      block: (url) =>
        url.endsWith("/C9") ? new Response("{ not json", { status: 200 }) : json(blockFile("B3")),
    });
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Block B3" })).toBeTruthy();
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/C9.json", "/data/B3.json"]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("B3");
    expect(window.location.search).toBe("");
  });

  it("never requests an id that fails BLOCK_ID, from the URL or from storage", async () => {
    window.localStorage.setItem(STORAGE_KEY, "../../admin");
    window.history.replaceState(null, "", "/?block=../x");
    const fetchMock = mockFetch();
    render(<App />);

    await pickerHeading();
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json"]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("a stale stored id shows the picker and clears the key", async () => {
    window.localStorage.setItem(STORAGE_KEY, "Z9");
    const fetchMock = mockFetch();
    render(<App />);

    await pickerHeading();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Block Z9" })).toBeNull();
    // Z9 is shaped like an id, so its file was requested early, then ignored.
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/Z9.json"]);
  });

  it("Change block returns to the picker with the current block marked", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch();
    render(<App />);
    await screen.findByRole("heading", { name: "Block B3" });

    fireEvent.click(screen.getByRole("button", { name: /change block/i }));

    await pickerHeading();
    expect(blockButtons()).toHaveLength(MAIN_TILES.length);
    expect(screen.getByRole("button", { name: "Block B3" }).getAttribute("aria-current")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Block B2" }).hasAttribute("aria-current")).toBe(
      false,
    );
    expect(screen.queryByRole("button", { name: /change block/i })).toBeNull();
  });
});

/** The ids of the tiles in the same letter row as `id`'s tile, in DOM order. */
function rowIds(id: string): string[] {
  const row = screen.getByRole("button", { name: `Block ${id}` }).parentElement;
  if (!row) throw new Error(`no row around ${id}`);
  return within(row)
    .getAllByRole("button")
    .map((b) => b.textContent ?? "");
}

/** The picker's row letters, top to bottom (the letter column is aria-hidden). */
function rowLetters(): string[] {
  return [...document.querySelectorAll("main span[aria-hidden='true']")]
    .map((el) => el.textContent ?? "")
    .filter((text) => /^[A-Z]+$/.test(text));
}

const campusRadio = (name: string) => {
  const radio = screen.getByRole("radio", { name });
  if (!(radio instanceof HTMLInputElement)) throw new Error(`${name} is not a native radio`);
  return radio;
};

describe("App: campus tabs", () => {
  it("offers Main campus and Adesh campus as one radio group, Main checked first", async () => {
    mockFetch();
    render(<App />);
    await pickerHeading();

    const group = screen.getByRole("radiogroup", { name: "Campus" });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(radios[0]).toBe(campusRadio("Main campus"));
    expect(radios[1]).toBe(campusRadio("Adesh campus"));
    expect(campusRadio("Main campus").checked).toBe(true);
    expect(campusRadio("Adesh campus").checked).toBe(false);
  });

  it("keeps native radio keyboard semantics: one shared name, both focusable, the label names each", async () => {
    mockFetch();
    render(<App />);
    await pickerHeading();

    const main = campusRadio("Main campus");
    const adesh = campusRadio("Adesh campus");
    // One `name` makes the pair a single tab stop whose arrow keys move the choice.
    expect(main.name).not.toBe("");
    expect(adesh.name).toBe(main.name);
    for (const radio of [main, adesh]) {
      expect(radio.type).toBe("radio");
      expect(radio.tabIndex).not.toBe(-1);
      expect(radio.closest("label")?.textContent).toBe(
        radio.value === "main" ? "Main campus" : "Adesh campus",
      );
    }

    adesh.focus();
    expect(document.activeElement).toBe(adesh);
    fireEvent.click(adesh);
    expect(adesh.checked).toBe(true);
    expect(main.checked).toBe(false);
    expect(document.activeElement).toBe(adesh);
  });

  it("switching to Adesh campus shows only E1-E7, and back to Main shows the rest", async () => {
    mockFetch();
    render(<App />);
    await pickerHeading();

    fireEvent.click(campusRadio("Adesh campus"));

    expect(campusRadio("Adesh campus").checked).toBe(true);
    expect(blockButtons().map((b) => b.textContent)).toEqual(ADESH_IDS);

    fireEvent.click(campusRadio("Main campus"));

    expect(blockButtons().map((b) => b.textContent)).toEqual(MAIN_TILES);
  });

  it("groups rows by the leading letters: A, B, C, D and DD on main, E on Adesh", async () => {
    mockFetch();
    render(<App />);
    await pickerHeading();

    expect(rowLetters()).toEqual(["A", "B", "C", "D", "DD"]);
    expect(rowIds("B1")).toEqual(["B1", "B2", "B3", "B4", "B5"]);
    expect(rowIds("C1")).toEqual(["C1", "C2", "C3"]);

    expect(rowIds("D1")).toEqual(["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"]);
    expect(rowIds("DD1")).toEqual(["DD1", "DD2"]);
    expect(screen.getByText("DD").getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByText("E")).toBeNull();

    fireEvent.click(campusRadio("Adesh campus"));

    expect(rowIds("E1")).toEqual(ADESH_IDS);
    expect(screen.getByText("E").getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByText("D")).toBeNull();
    expect(screen.queryByText("DD")).toBeNull();
  });

  it("opens on the main campus with DD1 marked when the stored block is DD1", async () => {
    window.localStorage.setItem(STORAGE_KEY, "DD1");
    mockFetch();
    render(<App />);
    await screen.findByRole("heading", { name: "Block DD1" });

    fireEvent.click(screen.getByRole("button", { name: /change block/i }));

    await pickerHeading();
    expect(campusRadio("Main campus").checked).toBe(true);
    expect(screen.getByRole("button", { name: "Block DD1" }).getAttribute("aria-current")).toBe(
      "true",
    );
  });

  it("opens on Adesh campus with E3 marked when the stored block is E3", async () => {
    window.localStorage.setItem(STORAGE_KEY, "E3");
    mockFetch();
    render(<App />);
    await screen.findByRole("heading", { name: "Block E3" });

    fireEvent.click(screen.getByRole("button", { name: /change block/i }));

    await pickerHeading();
    expect(campusRadio("Adesh campus").checked).toBe(true);
    expect(blockButtons().map((b) => b.textContent)).toEqual(ADESH_IDS);
    expect(screen.getByRole("button", { name: "Block E3" }).getAttribute("aria-current")).toBe(
      "true",
    );
  });

  it("?block=E7 opens E7 and Change block lands on Adesh campus", async () => {
    window.history.replaceState(null, "", "/?block=E7");
    mockFetch();
    render(<App />);
    await screen.findByRole("heading", { name: "Block E7" });

    fireEvent.click(screen.getByRole("button", { name: /change block/i }));

    await pickerHeading();
    expect(campusRadio("Adesh campus").checked).toBe(true);
  });
});

describe("App: blocks without a timetable are coming soon", () => {
  const soonName = (id: string) => `Block ${id}, coming soon`;
  const openPicker = async () => {
    const fetchMock = mockFetch({ index: () => json(indexOf(COPY_IDS)) });
    render(<App />);
    await pickerHeading();
    return fetchMock;
  };
  const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  it("shows every campus block, and names the ones without a timetable as coming soon", async () => {
    await openPicker();

    expect(blockButtons().map((b) => b.textContent)).toEqual(MAIN_TILES);
    expect(screen.getByRole("button", { name: "Block D2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: soonName("D3") })).toBeTruthy();
  });

  it("a campus without any timetable is one coming soon card, with no block names", async () => {
    await openPicker();

    fireEvent.click(campusRadio("Adesh campus"));

    expect(screen.getByText("Adesh campus is coming soon")).toBeTruthy();
    expect(screen.getByText("Thikana does not have its timetables yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Block / })).toBeNull();
    expect(rowLetters()).toEqual([]);

    fireEvent.click(campusRadio("Main campus"));
    expect(screen.queryByText("Adesh campus is coming soon")).toBeNull();
    expect(blockButtons().map((b) => b.textContent)).toEqual(MAIN_TILES);
  });

  it("tapping one says so, and neither fetches, stores nor puts it in the URL", async () => {
    const fetchMock = await openPicker();

    tap(soonName("A1"));

    const heading = await screen.findByRole("heading", { name: "A1 is coming soon" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText("Thikana does not have this block’s timetable yet.")).toBeTruthy();
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json"]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("Back to blocks returns to the picker with the student's own block marked", async () => {
    window.localStorage.setItem(STORAGE_KEY, "D2");
    mockFetch({ index: () => json(indexOf(COPY_IDS)) });
    render(<App />);
    await screen.findByRole("heading", { name: "Block D2" });
    tap("D2 Change block");
    await pickerHeading();

    tap(soonName("A1"));
    await screen.findByRole("heading", { name: "A1 is coming soon" });
    tap("Back to blocks");
    await pickerHeading();

    expect(screen.getByRole("button", { name: "Block D2" }).getAttribute("aria-current")).toBe(
      "true",
    );
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("D2");
  });

  it("a stored block that left the index (E3) opens the picker, not its coming soon page", async () => {
    window.localStorage.setItem(STORAGE_KEY, "E3");
    await openPicker();

    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(screen.queryByRole("heading", { name: /E3/ })).toBeNull();
  });
});

describe("App: D6 is the library", () => {
  const card = () => screen.findByRole("heading", { name: "D6 is the library" });

  it("keeps a D6 tile in the D row, named as the library, though the index has no D6", async () => {
    mockFetch();
    render(<App />);
    await pickerHeading();

    expect(INDEX.blocks.some((b) => b.id === LIBRARY_ID)).toBe(false);
    expect(screen.getByRole("button", { name: LIBRARY_NAME }).textContent).toBe("D6");
    expect(rowIds("D1")).toEqual(["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"]);
  });

  it("tapping D6 shows the library joke and neither fetches nor stores a block", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    const fetchMock = mockFetch();
    render(<App />);
    await screen.findByRole("heading", { name: "Block B3" });
    fireEvent.click(screen.getByRole("button", { name: /change block/i }));
    await pickerHeading();

    fireEvent.click(screen.getByRole("button", { name: LIBRARY_NAME }));

    expect(await card()).toBeTruthy();
    expect(screen.getByText(/404/).textContent).toBe(
      "Lecture halls: 404 Not Found. Quiet: 200 OK. Shh.",
    );
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/B3.json"]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("B3");
    expect(window.location.search).toBe("");
  });

  it("Back to blocks returns to the picker with the previous block still marked", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch();
    render(<App />);
    await screen.findByRole("heading", { name: "Block B3" });
    fireEvent.click(screen.getByRole("button", { name: /change block/i }));
    await pickerHeading();
    fireEvent.click(screen.getByRole("button", { name: LIBRARY_NAME }));
    await card();

    fireEvent.click(screen.getByRole("button", { name: "Back to blocks" }));

    expect(await pickerHeading()).toBeTruthy();
    expect(screen.getByRole("button", { name: "Block B3" }).getAttribute("aria-current")).toBe(
      "true",
    );
    expect(screen.queryByRole("heading", { name: "D6 is the library" })).toBeNull();
  });

  it.each([
    ["?block=D6", () => window.history.replaceState(null, "", "/?block=D6")],
    ["a stored D6", () => window.localStorage.setItem(STORAGE_KEY, LIBRARY_ID)],
  ])("%s opens the library card without requesting a block file", async (_label, arrange) => {
    arrange();
    const fetchMock = mockFetch();
    render(<App />);

    expect(await card()).toBeTruthy();
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json"]);
  });

  it("the Shh wobbles once, except under reduced motion", async () => {
    window.localStorage.setItem(STORAGE_KEY, LIBRARY_ID);
    mockFetch();
    const first = render(<App />);
    await card();
    expect(screen.getByText("Shh.").className).toContain("animate-shh");
    first.unmount();

    stubReducedMotion();
    render(<App />);
    await card();

    expect(screen.getByText("Shh.").className).not.toContain("animate-shh");
  });
});

describe("App: loading and failure states", () => {
  it("shows a loading skeleton, not a blank screen, while the index loads", async () => {
    let release: (r: Response) => void = () => {};
    mockFetch({ index: () => new Promise<Response>((resolve) => (release = resolve)) });
    render(<App />);

    const busy = screen.getByRole("main");
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Loading blocks")).toBeTruthy();

    release(json(INDEX));
    await pickerHeading();
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("false");
  });

  it("the picker skeleton has the real picker's tabs and rows, so nothing shifts", async () => {
    let release: (r: Response) => void = () => {};
    mockFetch({ index: () => new Promise<Response>((resolve) => (release = resolve)) });
    const { container } = render(<App />);

    const skeletonRows = [...container.querySelectorAll("[data-picker-skeleton-row]")];
    const skeletonSizes = skeletonRows.map(
      (row) => row.querySelectorAll(".h-14.rounded-lg").length,
    );
    expect(container.querySelector("[data-picker-skeleton-tabs]")).not.toBeNull();

    release(json(indexOf(COPY_IDS)));
    await pickerHeading();
    const rows = [...container.querySelectorAll("main .grid-cols-4")];
    expect(skeletonSizes).toEqual(rows.map((row) => row.children.length));
    expect(skeletonSizes).toEqual([3, 5, 3, 8, 2]);
    expect(screen.getByRole("radiogroup", { name: "Campus" })).toBeTruthy();
  });

  it("an index without blocks shows the calm 'No timetable yet' state", async () => {
    mockFetch({ index: () => json(indexOf([])) });
    render(<App />);

    expect(await screen.findByRole("heading", { name: "No timetable yet" })).toBeTruthy();
    expect(screen.getByText(/check back soon/i)).toBeTruthy();
    // The copy must not promise nightly university data while the feed is a sample.
    expect(screen.queryByText(/each night|from the university/i)).toBeNull();
    expect(screen.queryByText(ERROR_TEXT)).toBeNull();
  });

  it("network failure shows the error and Retry loads the picker", async () => {
    const fetchMock = mockFetch({
      index: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(ERROR_TEXT);
    expect(alert.textContent).not.toContain("Failed to fetch");

    fetchMock.mockImplementation(async () => json(INDEX));
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));

    await pickerHeading();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/blocks.json"]);
  });

  it("a non-OK block fetch shows the error, keeps the key, and Retry refetches the block", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    const fetchMock = mockFetch({ block: () => json({ error: "unavailable" }, 500) });
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(ERROR_TEXT);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("B3");

    fetchMock.mockImplementation(async (input) =>
      String(input) === "/data/blocks.json" ? json(INDEX) : json(blockFile("B3", 1)),
    );
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("1 lecture hall")).toBeTruthy();
    expect(calledUrls(fetchMock)).toEqual(["/data/blocks.json", "/data/B3.json", "/data/B3.json"]);
  });

  it("a rejected block request shows the error with Retry and keeps the key", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch({ block: () => Promise.reject(new TypeError("Failed to fetch")) });
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(ERROR_TEXT);
    expect(alert.textContent).not.toContain("Failed to fetch");
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("B3");
  });

  it("malformed block JSON shows the error and clears the stored block", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch({ block: () => new Response("{ not json", { status: 200 }) });
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(ERROR_TEXT);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("a block file for the wrong block counts as malformed", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch({ block: () => json(blockFile("D1")) });
    render(<App />);

    expect((await screen.findByRole("alert")).textContent).toContain(ERROR_TEXT);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("a malformed index shows the error and clears the stored block", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch({ index: () => json({ blocks: "nope" }) });
    render(<App />);

    expect((await screen.findByRole("alert")).textContent).toContain(ERROR_TEXT);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe("App: document structure", () => {
  it("has one <main> and a single <h1> in every state", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch();
    render(<App />);
    await screen.findByRole("heading", { name: "Block B3" });

    await waitFor(() => expect(screen.getAllByRole("main")).toHaveLength(1));
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Thikana");
  });
});

// ---------------------------------------------------------------------------
// T5: free rooms, time picker, freshness
// ---------------------------------------------------------------------------

/** B3's lecture halls with the fixture's Thursday timetable. */
const B3: BlockFile = {
  block: "B3",
  updatedAt: INDEX.updatedAt,
  rooms: [
    { id: "B3-101", floor: 1 },
    { id: "B3-102", floor: 1 },
    { id: "B3-204", floor: 2 },
    { id: "B3-205", floor: 2 },
  ],
  busy: [
    { room: "B3-101", day: 4, start: "09:00", end: "09:50" },
    { room: "B3-101", day: 4, start: "13:00", end: "13:50" },
    { room: "B3-102", day: 4, start: "10:00", end: "11:00" },
    { room: "B3-102", day: 4, start: "11:00", end: "11:50" },
    { room: "B3-102", day: 4, start: "14:40", end: "15:30" },
    { room: "B3-205", day: 4, start: "11:30", end: "12:20" },
    { room: "B3-205", day: 4, start: "15:00", end: "15:50" },
  ],
};

/** Opens B3 (stored) with `file` as its block file and `index` as the index. */
async function openB3(file: BlockFile = B3, index: BlockIndex = INDEX) {
  window.localStorage.setItem(STORAGE_KEY, "B3");
  mockFetch({ index: () => json(index), block: () => json(file) });
  render(<App />);
  await screen.findByRole("heading", { name: "Block B3" });
}

const rowLabels = () =>
  within(screen.getByRole("list", { name: "Free rooms" }))
    .getAllByRole("listitem")
    .map((li) => li.getAttribute("aria-label"));

function timeSelect(): HTMLSelectElement {
  const select = screen.getByRole("combobox", { name: "Time" });
  if (!(select instanceof HTMLSelectElement)) throw new Error("the Time control is not a <select>");
  return select;
}
/** Picks an option of the time select by its value: "now" or a slot's `HH:MM`. */
const pickTime = (value: string) => fireEvent.change(timeSelect(), { target: { value } });
const timeOptions = () => Array.from(timeSelect().options, (o) => [o.value, o.textContent]);

describe("App: free rooms now", () => {
  it("lists B3's free rooms at 11:52 IST, best first, under 'Free now · 11:52'", async () => {
    await openB3();

    expect(screen.getByRole("heading", { name: "Free now · 11:52" })).toBeTruthy();
    expect(rowLabels()).toEqual([
      "Free longest: B3-204, level 2, free for the rest of the day",
      "B3-102, level 1, free until 14:40",
      "B3-101, level 1, free until 13:00",
    ]);
    expect(timeSelect().value).toBe("now");
    expect(screen.queryByRole("button", { name: "Now" })).toBeNull();
  });

  it("offers 'Now' first, then the period starts from CONFIG", async () => {
    await openB3();

    const options = timeOptions();
    expect(options[0]).toEqual(["now", "Now"]);
    const slots = options.slice(1).map(([value]) => value);
    expect(slots).toEqual(CONFIG.periodStarts);
    expect(slots).toEqual(["09:30", "10:20", "11:20", "12:10", "13:05", "13:55", "14:45", "15:35"]);
    expect(slots[0]).toBe(CONFIG.campusOpen);
    expect(options.slice(1).every(([value, label]) => value === label)).toBe(true);
  });

  it("picking 13:55 re-lists the rooms for 13:55 under 'Free at 13:55'", async () => {
    await openB3();

    pickTime("13:55");

    expect(screen.getByRole("heading", { name: "Free at 13:55" })).toBeTruthy();
    expect(rowLabels()).toEqual([
      "Free longest: B3-101, level 1, free for the rest of the day",
      "B3-204, level 2, free for the rest of the day",
      "B3-205, level 2, free until 15:00",
      "B3-102, level 1, free until 14:40",
    ]);
    expect(timeSelect().value).toBe("13:55");
  });

  it("picking 'Now' returns to the current time and follows the clock again", async () => {
    await openB3();
    pickTime("13:55");

    pickTime("now");

    expect(screen.getByRole("heading", { name: "Free now · 11:52" })).toBeTruthy();
    expect(rowLabels()[0]).toBe("Free longest: B3-204, level 2, free for the rest of the day");
    expect(timeSelect().value).toBe("now");
  });

  it("refreshes 'Free now' every 30 s with one interval, cleared on unmount", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(NOW);
    await openB3();
    expect(vi.getTimerCount()).toBe(1);

    act(() => vi.advanceTimersByTime(30_000));
    expect(screen.getByRole("heading", { name: "Free now · 11:52" })).toBeTruthy();

    act(() => vi.advanceTimersByTime(30_000));
    expect(screen.getByRole("heading", { name: "Free now · 11:53" })).toBeTruthy();

    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("App: no free rooms", () => {
  const busyAllMorning: BlockFile = {
    ...B3,
    rooms: [{ id: "B3-101", floor: 1 }],
    busy: [{ room: "B3-101", day: 4, start: "11:00", end: "12:30" }],
  };

  it("says no rooms are free right now and when the next one frees", async () => {
    await openB3(busyAllMorning);

    expect(screen.queryByRole("list", { name: "Free rooms" })).toBeNull();
    expect(screen.getByText("No rooms free right now")).toBeTruthy();
    expect(screen.getByText(/^Next room frees at/).textContent).toBe("Next room frees at 12:30.");
  });

  it("at a picked time with nothing left today, says so", async () => {
    await openB3({
      ...busyAllMorning,
      busy: [...busyAllMorning.busy, { room: "B3-101", day: 4, start: "15:30", end: "17:00" }],
    });

    pickTime("15:35");

    expect(screen.getByText("No rooms free at 15:35")).toBeTruthy();
    expect(screen.getByText("Nothing frees up again today.")).toBeTruthy();
  });
});

describe("App: campus closed", () => {
  const closedCardTitle = (text: string) => screen.getByText(text);
  const noRoomsUi = () => {
    expect(screen.queryByRole("list", { name: "Free rooms" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Rooms free later" })).toBeNull();
    expect(screen.queryByText("Free later")).toBeNull();
    expect(screen.queryByText(/^No rooms free/)).toBeNull();
    expect(screen.queryByText(/Nothing frees up again/)).toBeNull();
  };

  it("before opening (07:30 IST): closed card with 'See 09:30', heading and time select stay", async () => {
    vi.setSystemTime(new Date("2026-12-17T02:00:00Z"));
    await openB3();

    expect(screen.getByRole("heading", { name: "Now · 07:30" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /^Free/ })).toBeNull();
    expect(timeSelect().value).toBe("now");
    expect(timeOptions()[0]).toEqual(["now", "Now"]);
    closedCardTitle("Campus is closed");
    expect(screen.getByText("Lecture halls open at 09:30.")).toBeTruthy();
    noRoomsUi();
  });

  it("'See 09:30' selects 09:30 and switches to the 09:30 list", async () => {
    vi.setSystemTime(new Date("2026-12-17T02:00:00Z"));
    await openB3();

    fireEvent.click(screen.getByRole("button", { name: "See 09:30" }));

    expect(screen.getByRole("heading", { name: "Free at 09:30" })).toBeTruthy();
    expect(timeSelect().value).toBe("09:30");
    expect(screen.queryByText("Campus is closed")).toBeNull();
    expect(rowLabels()).toEqual([
      "Free longest: B3-204, level 2, free for the rest of the day",
      "B3-205, level 2, free until 11:30",
      "B3-102, level 1, free until 10:00",
    ]);
  });

  it("'See 09:30' puts focus on the time select", async () => {
    vi.setSystemTime(new Date("2026-12-17T02:00:00Z"));
    await openB3();
    expect(document.activeElement).toBe(document.body);

    fireEvent.click(screen.getByRole("button", { name: "See 09:30" }));

    expect(document.activeElement).toBe(timeSelect());
  });

  it("the heading says 'Free' only while the campus is open: the first and last slots are open", async () => {
    await openB3();
    const heading = (name: string) => screen.getByRole("heading", { name });

    pickTime("09:30");
    expect(heading("Free at 09:30")).toBeTruthy();

    pickTime("15:35");
    expect(heading("Free at 15:35")).toBeTruthy();
  });

  it("after close (17:00 IST): says closed at 16:25, back at 09:30, no 'See 09:30'", async () => {
    vi.setSystemTime(new Date("2026-12-17T11:30:00Z"));
    await openB3();

    expect(screen.getByRole("heading", { name: "Now · 17:00" })).toBeTruthy();
    closedCardTitle("Campus is closed");
    expect(screen.getByText("Lecture halls closed at 16:25. Back at 09:30.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "See 09:30" })).toBeNull();
    noRoomsUi();
  });

  it("on Sunday at 11:52: closed all day, back Monday, no 'See 09:30'", async () => {
    vi.setSystemTime(new Date("2026-12-20T06:22:00Z"));
    await openB3();

    expect(screen.getByRole("heading", { name: "Now · 11:52" })).toBeTruthy();
    closedCardTitle("Campus is closed");
    expect(screen.getByText("Closed on Sundays. Back Monday at 09:30.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "See 09:30" })).toBeNull();
    noRoomsUi();
  });

  it("on Saturday at 11:52 the campus is open and lists rooms", async () => {
    vi.setSystemTime(new Date("2026-12-19T06:22:00Z"));
    await openB3();

    expect(screen.queryByText("Campus is closed")).toBeNull();
    expect(screen.getByRole("list", { name: "Free rooms" })).toBeTruthy();
  });

  it("on Sunday a picked slot says closed at that time, and 'Now' goes back to the live card", async () => {
    vi.setSystemTime(new Date("2026-12-20T06:22:00Z"));
    await openB3();

    pickTime("10:20");

    expect(screen.getByRole("heading", { name: "At 10:20" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /^Free/ })).toBeNull();
    closedCardTitle("Campus closed at 10:20");
    expect(screen.getByText("Closed on Sundays. Back Monday at 09:30.")).toBeTruthy();
    noRoomsUi();

    pickTime("now");

    expect(screen.getByRole("heading", { name: "Now · 11:52" })).toBeTruthy();
    closedCardTitle("Campus is closed");
  });

  it("from 'See 09:30', picking 'Now' returns to the live closed card", async () => {
    vi.setSystemTime(new Date("2026-12-17T02:00:00Z"));
    await openB3();
    fireEvent.click(screen.getByRole("button", { name: "See 09:30" }));

    pickTime("now");

    expect(screen.getByRole("heading", { name: "Now · 07:30" })).toBeTruthy();
    closedCardTitle("Campus is closed");
    expect(screen.getByRole("button", { name: "See 09:30" })).toBeTruthy();
  });

  it("keeps the freshness banners and footer while closed", async () => {
    vi.setSystemTime(new Date("2026-12-20T06:22:00Z"));
    await openB3({ ...B3, updatedAt: "2026-12-09T06:22:00.000Z" });

    closedCardTitle("Campus is closed");
    expect(screen.getByRole("status", { name: /out of date/i })).toBeTruthy();
    expect(screen.getByText(/^per timetable · updated/)).toBeTruthy();
  });
});

describe("App: rooms free later", () => {
  const laterLabels = () =>
    within(screen.getByRole("list", { name: "Rooms free later" }))
      .getAllByRole("listitem")
      .map((li) => li.getAttribute("aria-label"));

  it("lists unlisted rooms under 'Free later' with when each frees, and follows a picked time", async () => {
    await openB3();

    expect(screen.getByText("Free later")).toBeTruthy();
    expect(laterLabels()).toEqual(["B3-205, level 2, free at 12:20 until 15:00"]);

    pickTime("14:45");

    expect(screen.getByText("Free later")).toBeTruthy();
    expect(laterLabels()).toEqual(["B3-102, level 1, free at 15:30 for the rest of the day"]);

    pickTime("13:55");

    expect(screen.queryByRole("list", { name: "Rooms free later" })).toBeNull();
  });

  it("never drops a room free for under 15 minutes: it shows under 'Free later'", async () => {
    // B3-101 is free 11:52-12:00 only (8 minutes) on this Thursday.
    await openB3({
      ...B3,
      busy: [...B3.busy, { room: "B3-101", day: 4, start: "12:00", end: "12:50" }],
    });

    expect(rowLabels().some((label) => label?.includes("B3-101"))).toBe(false);
    expect(laterLabels()).toEqual([
      "B3-205, level 2, free at 12:20 until 15:00",
      "B3-101, level 1, free at 13:50 for the rest of the day", // 12:50-13:00 is too short
    ]);
  });

  it("leaves out a room that is not free again today", async () => {
    // B3-101 is busy from 11:00 to past close, so it never frees up again.
    await openB3({
      ...B3,
      busy: [...B3.busy, { room: "B3-101", day: 4, start: "11:00", end: "17:00" }],
    });

    expect(laterLabels()).toEqual(["B3-205, level 2, free at 12:20 until 15:00"]);
    expect(screen.queryByText(/not free again/)).toBeNull();
    expect(screen.queryByText("B3-101")).toBeNull();
  });

  it("hides 'Free later' when no room frees later", async () => {
    await openB3({
      ...B3,
      rooms: [{ id: "B3-101", floor: 1 }],
      busy: [{ room: "B3-101", day: 4, start: "11:00", end: "17:00" }],
    });

    expect(screen.getByText("No rooms free right now")).toBeTruthy();
    expect(screen.getByText("Nothing frees up again today.")).toBeTruthy();
    expect(screen.queryByText("Free later")).toBeNull();
    expect(screen.queryByRole("list", { name: "Rooms free later" })).toBeNull();
  });

  it("shows the later list under the empty card when nothing is free", async () => {
    await openB3({
      ...B3,
      rooms: [{ id: "B3-101", floor: 1 }],
      busy: [{ room: "B3-101", day: 4, start: "11:00", end: "12:30" }],
    });

    expect(screen.getByText("No rooms free right now")).toBeTruthy();
    expect(laterLabels()).toEqual(["B3-101, level 1, free at 12:30 for the rest of the day"]);
  });
});

/**
 * B3 with 9 level-1 and 8 level-2 rooms, every one busy 11:00-12:20 on Thursday: at 11:52
 * (and at the 12:10 slot) nothing is free and all 17 free up at 12:20.
 */
function manyLater(): BlockFile {
  const rooms = [
    ...Array.from({ length: 9 }, (_, i) => ({ id: `B3-10${i + 1}`, floor: 1 })),
    ...Array.from({ length: 8 }, (_, i) => ({ id: `B3-20${i + 1}`, floor: 2 })),
  ];
  return {
    ...B3,
    rooms,
    busy: rooms.map((r) => ({ room: r.id, day: 4, start: "11:00", end: "12:20" })),
  };
}

describe("App: Free later shows 6 rows, then Show all", () => {
  const laterRows = () =>
    within(screen.getByRole("list", { name: "Rooms free later" })).getAllByRole("listitem");
  const showAll = () => screen.getByRole("button", { name: /^Show all \d+$|^Show fewer$/ });

  it("shows the first 6 rows and a 'Show all 17' button that expands in place", async () => {
    await openB3(manyLater());

    expect(laterRows()).toHaveLength(6);
    const button = screen.getByRole("button", { name: "Show all 17" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    const list = screen.getByRole("list", { name: "Rooms free later" });
    expect(button.getAttribute("aria-controls")).toBe(list.id);
    const firstSix = laterRows().map((li) => li.getAttribute("aria-label"));

    button.focus();
    fireEvent.click(button);

    expect(laterRows()).toHaveLength(17);
    expect(
      laterRows()
        .slice(0, 6)
        .map((li) => li.getAttribute("aria-label")),
    ).toEqual(firstSix);
    expect(showAll().getAttribute("aria-expanded")).toBe("true");
    expect(showAll().textContent).toBe("Show fewer");
    // The same button, still focused: expanding never throws focus away.
    expect(showAll()).toBe(button);
    expect(document.activeElement).toBe(button);

    fireEvent.click(button);

    expect(laterRows()).toHaveLength(6);
    expect(button.textContent).toBe("Show all 17");
  });

  it("collapses again when the time changes", async () => {
    await openB3(manyLater());
    fireEvent.click(screen.getByRole("button", { name: "Show all 17" }));
    expect(laterRows()).toHaveLength(17);

    pickTime("12:10");

    expect(laterRows()).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Show all 17" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
  });

  it("collapses again when the level changes, and counts only that level", async () => {
    await openB3(manyLater());
    fireEvent.click(screen.getByRole("button", { name: "Show all 17" }));

    pickLevel("1");

    expect(laterRows()).toHaveLength(6);
    const button = screen.getByRole("button", { name: "Show all 9" });
    expect(button.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(button);
    expect(laterRows()).toHaveLength(9);

    pickLevel("2");

    expect(laterRows()).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Show all 8" })).toBeTruthy();
  });

  it("opening a block again starts collapsed", async () => {
    await openB3(manyLater());
    fireEvent.click(screen.getByRole("button", { name: "Show all 17" }));

    fireEvent.click(screen.getByRole("button", { name: /change block/i }));
    await pickerHeading();
    fireEvent.click(screen.getByRole("button", { name: "Block B3" }));
    await screen.findByRole("heading", { name: "Block B3" });

    expect(laterRows()).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Show all 17" })).toBeTruthy();
  });

  it("has no button when 6 or fewer rooms free later", async () => {
    const file = manyLater();
    await openB3({ ...file, rooms: file.rooms.slice(0, 6) });

    expect(laterRows()).toHaveLength(6);
    expect(screen.queryByRole("button", { name: /^Show (all|fewer)/ })).toBeNull();
  });
});

function levelSelect(): HTMLSelectElement {
  const select = screen.getByRole("combobox", { name: "Level" });
  if (!(select instanceof HTMLSelectElement))
    throw new Error("the Level control is not a <select>");
  return select;
}
/** Picks an option of the level select by its value: "all" or a floor number. */
const pickLevel = (value: string) => fireEvent.change(levelSelect(), { target: { value } });

describe("App: level filter", () => {
  const laterLabels = () =>
    within(screen.getByRole("list", { name: "Rooms free later" }))
      .getAllByRole("listitem")
      .map((li) => li.getAttribute("aria-label"));

  it("offers 'All levels' first, then the file's floors in order, named like the rows", async () => {
    await openB3({
      ...B3,
      rooms: [
        { id: "B3-204", floor: 2 },
        { id: "B3-001", floor: 0 },
        { id: "B3-101", floor: 1 },
        { id: "B3-205", floor: 2 },
      ],
    });

    const options = Array.from(levelSelect().options, (o) => [o.value, o.textContent]);
    expect(options).toEqual([
      ["all", "All levels"],
      ["0", "Ground level"],
      ["1", "Level 1"],
      ["2", "Level 2"],
    ]);
    expect(levelSelect().value).toBe("all");
  });

  it("Level 2 shows only level-2 rooms in the free and later lists; the hall count stays the block's", async () => {
    await openB3();

    pickLevel("2");

    expect(rowLabels()).toEqual(["Free longest: B3-204, level 2, free for the rest of the day"]);
    expect(laterLabels()).toEqual(["B3-205, level 2, free at 12:20 until 15:00"]);
    expect(screen.getByText("4 lecture halls")).toBeTruthy();

    pickLevel("1");

    expect(rowLabels()).toEqual([
      "Free longest: B3-102, level 1, free until 14:40",
      "B3-101, level 1, free until 13:00",
    ]);
    expect(screen.queryByRole("list", { name: "Rooms free later" })).toBeNull();

    pickLevel("all");

    expect(rowLabels()).toHaveLength(3);
  });

  it("keeps the level when the time changes", async () => {
    await openB3();
    pickLevel("2");

    pickTime("13:55");

    expect(rowLabels()).toEqual([
      "Free longest: B3-204, level 2, free for the rest of the day",
      "B3-205, level 2, free until 15:00",
    ]);
    expect(levelSelect().value).toBe("2");
  });

  it("at a level with nothing free, shows the empty card and when that level next frees", async () => {
    await openB3({
      ...B3,
      rooms: [...B3.rooms, { id: "B3-301", floor: 3 }],
      busy: [...B3.busy, { room: "B3-301", day: 4, start: "11:30", end: "12:30" }],
    });
    expect(screen.queryByText("No rooms free right now")).toBeNull();

    pickLevel("3");

    expect(screen.queryByRole("list", { name: "Free rooms" })).toBeNull();
    expect(screen.getByText("No rooms free right now")).toBeTruthy();
    // 12:20 frees B3-205 on level 2; level 3's room frees at 12:30.
    expect(screen.getByText(/^Next room frees at/).textContent).toBe("Next room frees at 12:30.");
    expect(laterLabels()).toEqual(["B3-301, level 3, free at 12:30 for the rest of the day"]);
  });

  it("switching block resets the filter to all levels", async () => {
    await openB3();
    pickLevel("2");
    expect(levelSelect().value).toBe("2");

    fireEvent.click(screen.getByRole("button", { name: /change block/i }));
    await pickerHeading();
    fireEvent.click(screen.getByRole("button", { name: "Block B3" }));
    await screen.findByRole("heading", { name: "Block B3" });

    expect(levelSelect().value).toBe("all");
    expect(rowLabels()).toHaveLength(3);
  });
});

describe("App: freshness", () => {
  it("shows the footer with the block file's age", async () => {
    await openB3();

    expect(screen.getByText("per timetable · updated 4 hours ago")).toBeTruthy();
    expect(screen.queryByRole("status", { name: /out of date/i })).toBeNull();
    expect(screen.queryByRole("status", { name: /exam/i })).toBeNull();
  });

  it("shows the stale banner when the data is 8 days old", async () => {
    await openB3({ ...B3, updatedAt: "2026-12-09T06:22:00.000Z" });

    const banner = screen.getByRole("status", { name: /out of date/i });
    expect(banner.textContent).toContain("8 days ago");
    expect(screen.getByText("per timetable · updated 8 days ago")).toBeTruthy();
  });

  it("shows the exam banner when today is in CONFIG.examWeeks", async () => {
    const saved = CONFIG.examWeeks;
    CONFIG.examWeeks = [{ from: "2026-12-14", to: "2026-12-19" }];
    try {
      await openB3();
      const banner = screen.getByRole("status", { name: /exam/i });
      expect(banner.textContent).toContain("exam seating");
    } finally {
      CONFIG.examWeeks = saved;
    }
  });

  it("index.examWeeks wins over CONFIG.examWeeks", async () => {
    await openB3(B3, { ...INDEX, examWeeks: [{ from: "2026-12-17", to: "2026-12-17" }] });
    expect(screen.getByRole("status", { name: /exam/i })).toBeTruthy();

    cleanup();
    const saved = CONFIG.examWeeks;
    CONFIG.examWeeks = [{ from: "2026-12-14", to: "2026-12-19" }];
    try {
      await openB3(B3, { ...INDEX, examWeeks: [{ from: "2027-01-04", to: "2027-01-09" }] });
      expect(screen.queryByRole("status", { name: /exam/i })).toBeNull();
    } finally {
      CONFIG.examWeeks = saved;
    }
  });

  it("an index with malformed examWeeks counts as malformed", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch({ index: () => json({ ...INDEX, examWeeks: [{ from: "soon", to: 3 }] }) });
    render(<App />);

    expect((await screen.findByRole("alert")).textContent).toContain(ERROR_TEXT);
  });

  it("a block file with a malformed time counts as malformed instead of crashing", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch({
      block: () => json({ ...B3, busy: [{ room: "B3-101", day: 4, start: "9am", end: "10:00" }] }),
    });
    render(<App />);

    expect((await screen.findByRole("alert")).textContent).toContain(ERROR_TEXT);
  });
});

describe("App: sample-data notice", () => {
  const withSampleData = async (value: boolean, run: () => Promise<void>) => {
    const saved = CONFIG.sampleData;
    CONFIG.sampleData = value;
    try {
      await run();
    } finally {
      CONFIG.sampleData = saved;
    }
  };

  it("ships with the flag off: the user turned the notice off (2026-12-18)", () => {
    expect(CONFIG.sampleData).toBe(false);
  });

  it("shows a status banner above the time heading when sampleData is true", async () => {
    await withSampleData(true, async () => {
      await openB3();

      const banner = screen.getByRole("status", { name: "Sample timetable" });
      expect(banner.textContent).toContain("Not the real Chandigarh University schedule yet");
      expect(banner.textContent).toContain("check the door");
      const heading = screen.getByRole("heading", { name: /^Free now/ });
      expect(
        banner.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
  });

  it("shows no sample banner when sampleData is false", async () => {
    await withSampleData(false, async () => {
      await openB3();

      expect(screen.queryByRole("status", { name: "Sample timetable" })).toBeNull();
      expect(screen.queryByText(/Not the real Chandigarh University/)).toBeNull();
    });
  });

  it("keeps the sample banner next to the stale and exam banners", async () => {
    await withSampleData(true, async () => {
      await openB3({ ...B3, updatedAt: "2026-12-09T06:22:00.000Z" });

      expect(screen.getByRole("status", { name: "Sample timetable" })).toBeTruthy();
      expect(screen.getByRole("status", { name: /out of date/i })).toBeTruthy();
    });
  });

  it("adds a short line to the picker, and only while sampleData is true", async () => {
    await withSampleData(true, async () => {
      mockFetch();
      render(<App />);
      await pickerHeading();
      expect(screen.getByText("Sample timetable for now: check the door.")).toBeTruthy();
    });
    cleanup();
    await withSampleData(false, async () => {
      mockFetch();
      render(<App />);
      await pickerHeading();
      expect(screen.queryByText(/Sample timetable for now/)).toBeNull();
    });
  });

  it("shows the notice in the block skeleton too, so nothing shifts when the file arrives", async () => {
    await withSampleData(true, async () => {
      window.localStorage.setItem(STORAGE_KEY, "B3");
      let release: (r: Response) => void = () => {};
      mockFetch({ index: () => new Promise<Response>((resolve) => (release = resolve)) });
      render(<App />);

      expect(await screen.findByRole("status", { name: "Sample timetable" })).toBeTruthy();
      release(json(INDEX));
      await screen.findByRole("heading", { name: "Block B3" });
    });
  });
});

function daySelect(): HTMLSelectElement {
  const select = screen.getByRole("combobox", { name: "Day" });
  if (!(select instanceof HTMLSelectElement)) throw new Error("the Day control is not a <select>");
  return select;
}
/** Picks an option of the day select by its ISO date. */
const pickDay = (isoDate: string) => fireEvent.change(daySelect(), { target: { value: isoDate } });
const dayLabels = () => Array.from(daySelect().options, (o) => o.textContent);
const chosenDayLabel = () => daySelect().selectedOptions[0]?.textContent;

describe("App: day picker", () => {
  // The clock is NOW, Thursday 2026-12-17 11:52 IST, unless a test moves it.
  const FRI = "2026-12-18";
  const SAT = "2026-12-19";
  const MON = "2026-12-21";
  const THU = "2026-12-17";
  /** B3 plus a Friday class in B3-204 and a whole-day Monday class in B3-101. */
  const WEEK: BlockFile = {
    ...B3,
    busy: [
      ...B3.busy,
      { room: "B3-204", day: 5, start: "09:30", end: "12:00" },
      { room: "B3-101", day: 1, start: "09:30", end: "17:00" },
    ],
  };
  const laterLabels = () =>
    within(screen.getByRole("list", { name: "Rooms free later" }))
      .getAllByRole("listitem")
      .map((li) => li.getAttribute("aria-label"));
  const heading = (name: string) => screen.getByRole("heading", { name });
  const hasNow = () => timeOptions().some(([value]) => value === "now");

  it("offers Day first, then Time and Level: Today, Tomorrow, then dates without Sunday", async () => {
    await openB3();

    const selects = screen.getAllByRole("combobox").map((s) => s.getAttribute("aria-label"));
    expect(selects).toEqual(["Day", "Time", "Level"]);
    expect(dayLabels()).toEqual([
      "Today",
      "Tomorrow",
      "Sat 19 Dec",
      "Mon 21 Dec",
      "Tue 22 Dec",
      "Wed 23 Dec",
    ]);
    expect(chosenDayLabel()).toBe("Today");
  });

  it("a later day lists that day's rooms under its own heading, at 09:30, without 'Now'", async () => {
    await openB3(WEEK);

    pickDay(FRI);

    expect(heading("Free tomorrow at 09:30")).toBeTruthy();
    expect(timeSelect().value).toBe("09:30");
    expect(hasNow()).toBe(false);
    expect(rowLabels()).toEqual([
      "Free longest: B3-101, level 1, free for the rest of the day",
      "B3-102, level 1, free for the rest of the day",
      "B3-205, level 2, free for the rest of the day",
    ]);
    expect(laterLabels()).toEqual(["B3-204, level 2, free at 12:00 for the rest of the day"]);

    pickDay(MON);

    expect(heading("Free on Mon 21 Dec at 09:30")).toBeTruthy();
    expect(rowLabels()).toEqual([
      "Free longest: B3-102, level 1, free for the rest of the day",
      "B3-204, level 2, free for the rest of the day",
      "B3-205, level 2, free for the rest of the day",
    ]);
  });

  it("keeps a picked time across later days, and Today goes back to Now", async () => {
    await openB3(WEEK);
    pickTime("11:20");

    pickDay(FRI);
    expect(heading("Free tomorrow at 11:20")).toBeTruthy();
    pickDay(MON);
    expect(heading("Free on Mon 21 Dec at 11:20")).toBeTruthy();

    pickDay(THU);

    expect(heading("Free now · 11:52")).toBeTruthy();
    expect(timeSelect().value).toBe("now");
    expect(hasNow()).toBe(true);
    expect(rowLabels()).toHaveLength(3);
  });

  it("an empty later day says 'that day', not 'today'", async () => {
    await openB3({
      ...B3,
      rooms: [{ id: "B3-101", floor: 1 }],
      busy: [{ room: "B3-101", day: 5, start: "09:30", end: "17:00" }],
    });

    pickDay(FRI);

    expect(screen.getByText("No rooms free at 09:30")).toBeTruthy();
    expect(screen.getByText("Nothing frees up again that day.")).toBeTruthy();
    expect(screen.queryByText("Nothing frees up again today.")).toBeNull();
  });

  it.each([
    ["Friday", "2026-12-18T06:22:00Z", ["Today", "Tomorrow", "Mon 21 Dec", "Tue 22 Dec"]],
    ["Saturday", "2026-12-19T06:22:00Z", ["Today", "Mon 21 Dec", "Tue 22 Dec", "Wed 23 Dec"]],
    ["month end", "2027-02-27T06:22:00Z", ["Today", "Mon 1 Mar", "Tue 2 Mar", "Wed 3 Mar"]],
    ["year end", "2026-12-30T06:22:00Z", ["Today", "Tomorrow", "Fri 1 Jan", "Sat 2 Jan"]],
  ])("rolls over from a %s", async (_name, instant, firstFour) => {
    vi.setSystemTime(new Date(instant));
    await openB3();

    expect(dayLabels().slice(0, 4)).toEqual(firstFour);
  });

  it("picks across the year end: Fri 1 Jan lists Friday's rooms", async () => {
    vi.setSystemTime(new Date("2026-12-30T06:22:00Z"));
    await openB3(WEEK);

    pickDay("2027-01-01");

    expect(heading("Free on Fri 1 Jan at 09:30")).toBeTruthy();
    expect(laterLabels()).toEqual(["B3-204, level 2, free at 12:00 for the rest of the day"]);
  });

  it("uses the campus date, not the phone's zone", async () => {
    const saved = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      // 00:30 on Fri 1 Jan in India; still Thu 31 Dec in Los Angeles and in UTC.
      vi.setSystemTime(new Date("2026-12-31T19:00:00Z"));
      expect(new Date().getDate()).toBe(31);
      await openB3(WEEK);

      expect(heading("Now · 00:30")).toBeTruthy();
      expect(dayLabels().slice(0, 3)).toEqual(["Today", "Tomorrow", "Mon 4 Jan"]);
      expect(daySelect().value).toBe("2027-01-01");
      pickDay("2027-01-02");
      expect(heading("Free tomorrow at 09:30")).toBeTruthy();
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  });

  it("a chosen Tomorrow that becomes today shows Today and keeps the time; a passed date falls back", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(NOW);
    await openB3(WEEK);
    pickDay(FRI);

    // 00:00 on Friday in India.
    vi.setSystemTime(new Date("2026-12-17T18:30:00Z"));
    act(() => vi.advanceTimersByTime(30_000));

    expect(chosenDayLabel()).toBe("Today");
    expect(daySelect().value).toBe(FRI);
    expect(timeSelect().value).toBe("09:30");
    expect(heading("Free at 09:30")).toBeTruthy();
    expect(hasNow()).toBe(true);
    expect(laterLabels()).toEqual(["B3-204, level 2, free at 12:00 for the rest of the day"]);

    // Saturday: the chosen Friday has passed.
    vi.setSystemTime(new Date("2026-12-19T06:22:00Z"));
    act(() => vi.advanceTimersByTime(30_000));

    expect(chosenDayLabel()).toBe("Today");
    expect(daySelect().value).toBe(SAT);
    expect(heading("Free at 09:30")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Rooms free later" })).toBeNull();
  });

  it("judges exam week by the chosen date", async () => {
    await openB3(B3, { ...INDEX, examWeeks: [{ from: MON, to: "2026-12-26" }] });
    const examBanner = () => screen.queryByRole("status", { name: /exam/i });
    expect(examBanner()).toBeNull();

    pickDay(MON);
    // Not "It's exam week": today is not in one.
    expect(examBanner()?.textContent).toContain("It’s exam week that day");

    pickDay(THU);
    expect(examBanner()).toBeNull();
  });

  it("judges a stale timetable by now, not by the chosen date", async () => {
    // 6 days old now; it would be 12 days old on Wed 23 Dec.
    await openB3({ ...B3, updatedAt: "2026-12-11T06:22:00.000Z" });

    pickDay("2026-12-23");

    expect(screen.queryByRole("status", { name: /out of date/i })).toBeNull();
    expect(screen.getByText("per timetable · updated 6 days ago")).toBeTruthy();
  });

  it("collapses 'Show all' when the day changes, both ways", async () => {
    const file = manyLater();
    await openB3({
      ...file,
      busy: [...file.busy, ...file.busy.map((b) => ({ ...b, day: 5 as const }))],
    });
    pickTime("11:20");
    const laterRows = () =>
      within(screen.getByRole("list", { name: "Rooms free later" })).getAllByRole("listitem");
    fireEvent.click(screen.getByRole("button", { name: "Show all 17" }));

    pickDay(FRI);
    expect(laterRows()).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Show all 17" }));
    expect(laterRows()).toHaveLength(17);

    pickDay(THU);
    pickTime("11:20");
    expect(laterRows()).toHaveLength(6);
  });

  it.each([
    ["after close on Thursday", "2026-12-17T11:30:00Z", "See tomorrow", FRI, "Free tomorrow"],
    ["on Saturday evening", "2026-12-19T11:30:00Z", "See Mon 21 Dec", MON, "Free on Mon 21 Dec"],
    ["on Sunday", "2026-12-20T06:22:00Z", "See tomorrow", MON, "Free tomorrow"],
  ])(
    "closed card %s: '%s' shows that day at 09:30, focus on the time select",
    async (_name, instant, button, isoDate, title) => {
      vi.setSystemTime(new Date(instant));
      await openB3(WEEK);

      fireEvent.click(screen.getByRole("button", { name: button }));

      expect(heading(`${title} at 09:30`)).toBeTruthy();
      expect(daySelect().value).toBe(isoDate);
      expect(timeSelect().value).toBe("09:30");
      expect(document.activeElement).toBe(timeSelect());
      expect(screen.queryByText("Campus is closed")).toBeNull();
      expect(rowLabels().length).toBeGreaterThan(0);
    },
  );

  it("the closed card's button starts at 09:30 even after another time was picked", async () => {
    vi.setSystemTime(new Date("2026-12-20T06:22:00Z"));
    await openB3(WEEK);
    pickTime("13:05");

    fireEvent.click(screen.getByRole("button", { name: "See tomorrow" }));

    expect(heading("Free tomorrow at 09:30")).toBeTruthy();
  });

  it("the block skeleton draws the same three boxes in the same row, so nothing shifts", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    let release: (r: Response) => void = () => {};
    mockFetch({ block: () => new Promise<Response>((resolve) => (release = resolve)) });
    render(<App />);
    await screen.findByText("Loading timetable");
    const row = () => document.querySelector("[data-select-row]");
    const rowClass = row()?.className;
    /** Width, height and grid span: what decides the geometry. */
    const geometry = () =>
      Array.from(row()?.children ?? [], (el) =>
        ["h-11", "w-full", "col-span-2"].filter((c) => el.classList.contains(c)),
      );
    const skeleton = geometry();

    release(json(blockFile("B3")));
    await screen.findByRole("heading", { name: "Block B3" });

    expect(skeleton).toEqual([
      ["h-11", "w-full", "col-span-2"],
      ["h-11", "w-full"],
      ["h-11", "w-full"],
    ]);
    expect(geometry()).toEqual(skeleton);
    expect(row()?.className).toBe(rowClass);
  });
});

// ---------------------------------------------------------------------------
// T6: motion must degrade to plain updates
// ---------------------------------------------------------------------------

/** jsdom has no matchMedia: report `prefers-reduced-motion: reduce`. */
function stubReducedMotion() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

describe("App: motion fallbacks", () => {
  it("with reduced motion and no View Transitions API, rows render and blocks switch", async () => {
    stubReducedMotion();
    expect("startViewTransition" in document).toBe(false);
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch({ block: (url) => json(url.endsWith("/B3.json") ? B3 : blockFile("D1")) });
    render(<App />);
    await screen.findByRole("heading", { name: "Block B3" });
    expect(rowLabels()).toEqual([
      "Free longest: B3-204, level 2, free for the rest of the day",
      "B3-102, level 1, free until 14:40",
      "B3-101, level 1, free until 13:00",
    ]);

    fireEvent.click(screen.getByRole("button", { name: /change block/i }));
    await pickerHeading();
    fireEvent.click(screen.getByRole("button", { name: "Block D1" }));

    await screen.findByRole("heading", { name: "Block D1" });
    expect(rowLabels()).toEqual([
      "Free longest: D1-100, level 1, free for the rest of the day",
      "D1-101, level 1, free for the rest of the day",
      "D1-102, level 1, free for the rest of the day",
    ]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("D1");
  });

  it("fetches Motion's features only after the window load event", async () => {
    // Run idle work on the next task; jsdom has no requestIdleCallback.
    vi.stubGlobal("requestIdleCallback", (cb: IdleRequestCallback) =>
      window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0),
    );
    vi.stubGlobal("cancelIdleCallback", (id: number) => window.clearTimeout(id));
    Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
    try {
      const settled = vi.fn();
      const features = loadMotionFeatures().then((value) => {
        settled();
        return value;
      });

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(settled).not.toHaveBeenCalled();

      window.dispatchEvent(new Event("load"));

      const { domAnimation } = await import("motion/react");
      expect(await features).toBe(domAnimation);
      expect(settled).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(document, "readyState");
    }
  });

  it("swaps picker and list inside document.startViewTransition when it exists", async () => {
    const startViewTransition = vi.fn((update: () => void) => {
      update();
      const done = Promise.resolve();
      return { finished: done, ready: done, updateCallbackDone: done, skipTransition() {} };
    });
    Object.defineProperty(document, "startViewTransition", {
      value: startViewTransition,
      configurable: true,
    });
    try {
      await openB3();

      fireEvent.click(screen.getByRole("button", { name: /change block/i }));

      expect(startViewTransition).toHaveBeenCalledTimes(1);
      // flushSync: the picker is in the DOM by the time the transition's callback returns.
      expect(screen.getByRole("heading", { name: "Which block are you in?" })).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Block B3" }));

      expect(startViewTransition).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Loading timetable")).toBeTruthy();
      expect(await screen.findByRole("heading", { name: "Block B3" })).toBeTruthy();
    } finally {
      Reflect.deleteProperty(document, "startViewTransition");
    }
  });
});

describe("App: loading and focus", () => {
  it("while the block file loads, shows room-row skeletons and no list", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    let release: (r: Response) => void = () => {};
    mockFetch({ block: () => new Promise<Response>((resolve) => (release = resolve)) });
    const { container } = render(<App />);

    await waitFor(() =>
      expect(container.querySelectorAll("[data-skeleton-row]").length).toBeGreaterThan(0),
    );
    expect(screen.getByText("Loading timetable")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Free rooms" })).toBeNull();

    release(json(B3));
    expect(await screen.findByRole("list", { name: "Free rooms" })).toBeTruthy();
    expect(container.querySelectorAll("[data-skeleton-row]")).toHaveLength(0);
  });

  it("picking a block moves focus to the block heading", async () => {
    mockFetch({ block: () => json(B3) });
    render(<App />);
    await pickerHeading();

    fireEvent.click(screen.getByRole("button", { name: "Block B3" }));

    const heading = await screen.findByRole("heading", { name: "Block B3" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("Change block moves focus to the picker heading", async () => {
    await openB3();

    fireEvent.click(screen.getByRole("button", { name: /change block/i }));

    const heading = await pickerHeading();
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("does not steal focus on first load", async () => {
    await openB3();
    expect(document.activeElement).toBe(document.body);
  });
});

describe("App: Suggestions link and maker avatar, one corner group", () => {
  function expectSuggestions() {
    const link = screen.getByRole("link", { name: /^Suggestions/ });
    expect(link.getAttribute("href")).toBe(CONFIG.suggestionsUrl);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.textContent).toBe("Suggestions (opens GitHub in a new tab)");
    expect(within(link).getByText(/opens GitHub in a new tab/).className).toContain("sr-only");
  }

  function expectAvatar() {
    const link = screen.getByRole("link", { name: "Made by yamantaka-singh on GitHub" });
    expect(link.getAttribute("href")).toBe(CONFIG.makerUrl);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.textContent).toBe("");
    const img = link.querySelector("img");
    expect(img?.getAttribute("src")).toBe("/avatar.png");
    expect(img?.getAttribute("alt")).toBe("");
    expect(img?.getAttribute("width")).toBe("48");
    expect(img?.getAttribute("height")).toBe("48");
    expect(img?.getAttribute("decoding")).toBe("async");
  }

  /** Both links sit side by side in one box pinned to the content column, Suggestions first. */
  function expectCornerGroup() {
    const suggestions = screen.getByRole("link", { name: /^Suggestions/ });
    const avatar = screen.getByRole("link", { name: "Made by yamantaka-singh on GitHub" });
    const group = suggestions.parentElement;
    expect(group).not.toBeNull();
    expect(avatar.parentElement).toBe(group);
    expect(group?.className).toContain("max-w-column");
    expect(group?.className).toContain("justify-end");
    expect(group?.parentElement?.className).toContain("fixed");
    expect(
      suggestions.compareDocumentPosition(avatar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(group?.closest("footer")).toBeNull(); // the old Suggestions footer is gone
  }

  it("points at the maker's GitHub issues and profile", () => {
    expect(CONFIG.suggestionsUrl).toBe("https://github.com/yamantaka-singh/thikana/issues/new");
    expect(CONFIG.makerUrl).toBe("https://github.com/yamantaka-singh");
  });

  it("shows both on the picker", async () => {
    mockFetch();
    render(<App />);
    await pickerHeading();

    expectSuggestions();
    expectAvatar();
    expectCornerGroup();
  });

  it("shows both on a block screen", async () => {
    await openB3();

    expectSuggestions();
    expectAvatar();
    expectCornerGroup();
  });

  it("shows both while loading and on the error screen", async () => {
    mockFetch({ index: () => json({ error: "down" }, 500) });
    render(<App />);
    expectSuggestions();
    expectAvatar();

    await screen.findByText(ERROR_TEXT);
    expectSuggestions();
    expectAvatar();
  });

  it("puts the group after <main> and pads the column so content scrolls clear of it", async () => {
    mockFetch();
    render(<App />);
    await pickerHeading();

    const main = screen.getByRole("main");
    const suggestions = screen.getByRole("link", { name: /^Suggestions/ });
    expect(
      main.compareDocumentPosition(suggestions) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The 96 px fade under the group, plus the home bar: the last row ends above the fade.
    expect(main.parentElement?.className).toContain("pb-[calc(6rem+env(safe-area-inset-bottom))]");
  });

  it("lays a decorative fade under the group, before it, that never takes the pointer", async () => {
    mockFetch();
    render(<App />);
    await pickerHeading();

    const layer = screen.getByRole("link", { name: /^Suggestions/ }).parentElement?.parentElement;
    const fade = layer?.previousElementSibling;
    expect(fade?.getAttribute("aria-hidden")).toBe("true");
    expect(fade?.getAttribute("data-slot")).toBe("corner-fade");
  });
});

describe("index.html: search and answer-engine metadata", () => {
  const doc = new DOMParser().parseFromString(
    readFileSync(join(process.cwd(), "index.html"), "utf8"),
    "text/html",
  );
  const meta = (selector: string) => doc.querySelector(selector)?.getAttribute("content") ?? "";
  type Node_ = { "@type": string; mainEntity?: Question[] } & Record<string, unknown>;
  type Question = { name: string; acceptedAnswer: { text: string } };
  const ld = () => {
    const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
    expect(scripts).toHaveLength(1);
    return JSON.parse(scripts[0]?.textContent ?? "") as { "@graph": Node_[] };
  };
  const faq = () => ld()["@graph"].find((n) => n["@type"] === "FAQPage")?.mainEntity ?? [];

  it("has a one-sentence description of at most 155 characters naming the campus", () => {
    const description = meta('meta[name="description"]');
    expect(description.length).toBeGreaterThan(40);
    expect(description.length).toBeLessThanOrEqual(155);
    expect(description).toMatch(/Chandigarh University/);
    expect(description).toMatch(/no login/i);
    expect(doc.title.startsWith("Thikana")).toBe(true);
    // One theme colour per scheme: the cream and dark grounds of src/index.css.
    expect(meta('meta[name="theme-color"][media="(prefers-color-scheme: light)"]')).toBe("#FAF9F5");
    expect(meta('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]')).toBe("#1A1915");
    expect(doc.querySelectorAll('meta[name="theme-color"]')).toHaveLength(2);
  });

  it("has Open Graph and Twitter tags with the live URL as canonical", () => {
    expect(meta('meta[property="og:type"]')).toBe("website");
    expect(meta('meta[property="og:title"]')).toBe(doc.title);
    expect(meta('meta[property="og:description"]')).toBe(meta('meta[name="description"]'));
    expect(meta('meta[property="og:site_name"]')).toBe("Thikana");
    expect(meta('meta[property="og:image"]')).toBe(
      "https://thikana.yamantakasingh.workers.dev/pwa-512x512.png",
    );
    expect(meta('meta[name="twitter:card"]')).toBe("summary");
    expect(meta('meta[name="twitter:title"]')).toBe(doc.title);
    expect(meta('meta[name="twitter:description"]')).toBe(meta('meta[name="description"]'));
    expect(meta('meta[property="og:url"]')).toBe("https://thikana.yamantakasingh.workers.dev/");
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://thikana.yamantakasingh.workers.dev/",
    );
  });

  it("is noindex exactly while CONFIG.sampleData is true, and robots.txt still allows crawlers", () => {
    const robots = doc.querySelector('meta[name="robots"]')?.getAttribute("content") ?? null;
    if (CONFIG.sampleData) expect(robots).toBe("noindex");
    else expect(robots).toBeNull();
  });

  it("does not claim real or nightly university data anywhere in the page copy", () => {
    const description = meta('meta[name="description"]');
    const answers = faq().map((q) => q.acceptedAnswer.text);
    const official = faq().find((q) => /official/i.test(q.name))?.acceptedAnswer.text ?? "";
    if (CONFIG.sampleData) {
      expect(description).toMatch(/sample/i);
      expect(official).toMatch(/sample/i);
      expect(answers.join(" ")).not.toMatch(/published timetable|each night|nightly/i);
    }
  });

  it("has the PWA basics that need no JavaScript", () => {
    expect(meta('meta[name="apple-mobile-web-app-title"]')).toBe("Thikana");
    expect(meta('meta[name="color-scheme"]')).toBe("light dark");
    const fallback = doc.querySelector("body > noscript")?.textContent ?? "";
    expect(fallback).toMatch(/JavaScript/);
  });

  it("repeats the meta description in the manifest and sets the install identity", () => {
    const viteConfig = readFileSync(join(process.cwd(), "vite.config.ts"), "utf8");
    expect(viteConfig).toContain(JSON.stringify(meta('meta[name="description"]')));
    expect(viteConfig).toMatch(/\bid: "\/"/);
    expect(viteConfig).toContain('categories: ["education", "utilities"]');
    expect(viteConfig).toContain("maxEntries: 30");
  });

  it("describes a free WebApplication", () => {
    const app = ld()["@graph"].find((n) => n["@type"] === "WebApplication");
    expect(app).toMatchObject({
      name: "Thikana",
      applicationCategory: "EducationalApplication",
      operatingSystem: "Any",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
    });
  });

  it("answers four questions, the hours one from CONFIG so copy cannot drift", () => {
    const questions = faq();
    expect(questions).toHaveLength(4);
    const hours = questions.find((q) => /hours|open/i.test(q.name))?.acceptedAnswer.text ?? "";
    expect(hours).toContain(CONFIG.campusOpen);
    expect(hours).toContain(CONFIG.campusClose);
    expect(hours).toMatch(/Monday to Saturday/);
    expect(hours).toMatch(/Sunday/);
    const blocks = questions.find((q) => /block/i.test(q.name))?.acceptedAnswer.text ?? "";
    for (const id of COPY_IDS) expect(blocks).toContain(id);
    expect(blocks).toMatch(/more blocks as timetables arrive/i);
    expect(blocks).not.toMatch(/Adesh|Twenty-seven/);
    const official = questions.find((q) => /official/i.test(q.name))?.acceptedAnswer.text ?? "";
    expect(official).toMatch(/^No/);
  });
});

describe("public: robots.txt and llms.txt", () => {
  const read = (name: string) => readFileSync(join(process.cwd(), "public", name), "utf8");

  it("robots.txt allows everyone and points to the sitemap of the live URL", () => {
    const robots = read("robots.txt");
    expect(robots).toMatch(/^User-agent: \*$/m);
    expect(robots).toMatch(/^Allow: \/$/m);
    expect(robots).toContain("Sitemap: https://thikana.yamantakasingh.workers.dev/sitemap.xml");
    expect(read("sitemap.xml")).toContain("<loc>https://thikana.yamantakasingh.workers.dev/</loc>");
  });

  it("llms.txt follows llmstxt.org and repeats CONFIG's hours and suggestions URL", () => {
    const llms = read("llms.txt");
    expect(llms.startsWith("# Thikana\n")).toBe(true);
    expect(llms).toMatch(/^> .+/m);
    expect(llms).toContain(CONFIG.campusOpen);
    expect(llms).toContain(CONFIG.campusClose);
    expect(llms).toContain(CONFIG.suggestionsUrl);
    for (const id of COPY_IDS) expect(llms).toContain(id);
    expect(llms).toMatch(/more blocks as timetables arrive/i);
    expect(llms).not.toMatch(/Adesh|Twenty-seven/);
  });

  it("llms.txt says the timetable is a sample while CONFIG.sampleData is true", () => {
    const llms = read("llms.txt");
    if (CONFIG.sampleData) expect(llms).toMatch(/sample timetable/i);
    expect(llms).not.toMatch(/published timetable/i);
  });
});
