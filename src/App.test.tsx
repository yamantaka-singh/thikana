// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BlockFile, BlockIndex } from "../shared/types";
import { App } from "./App";

const STORAGE_KEY = "thikana:block";
const IDS = [
  "A1",
  "A2",
  "A3",
  "B1",
  "B2",
  "B3",
  "B4",
  "B5",
  "D1",
  "D2",
  "D3",
  "D4",
  "D5",
  "D6",
  "D7",
  "D8",
];
const INDEX: BlockIndex = {
  updatedAt: "2026-12-17T02:00:00.000Z",
  blocks: IDS.map((id) => ({ id, name: `Block ${id}` })),
};
const ERROR_TEXT = "Can't reach Thikana. Check your connection.";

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

/** fetch stub: `/api/blocks` → index (or override), `/api/blocks/<id>` → that block's file. */
function mockFetch(overrides: { index?: Route; block?: Route } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/blocks") return overrides.index ? overrides.index(url) : json(INDEX);
    const match = /^\/api\/blocks\/([A-Z0-9]+)$/.exec(url);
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
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("App: block resolution", () => {
  it("shows the picker with all 16 blocks in index order on first run", async () => {
    const fetchMock = mockFetch();
    render(<App />);

    await pickerHeading();
    const names = blockButtons().map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(IDS.map((id) => `Block ${id}`));
    expect(screen.getByRole("button", { name: "Block B3" }).tagName).toBe("BUTTON");
    expect(calledUrls(fetchMock)).toEqual(["/api/blocks"]);
  });

  it("picking B3 saves it, puts ?block=B3 in the URL and fetches the block file", async () => {
    const fetchMock = mockFetch();
    render(<App />);
    await pickerHeading();

    fireEvent.click(screen.getByRole("button", { name: "Block B3" }));

    expect(await screen.findByRole("heading", { name: "Block B3" })).toBeTruthy();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("B3");
    expect(window.location.search).toBe("?block=B3");
    expect(calledUrls(fetchMock)).toEqual(["/api/blocks", "/api/blocks/B3"]);
    expect(screen.getByText("3 lecture halls")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Which block are you in?" })).toBeNull();
  });

  it("skips the picker when a stored block is in the index", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    const fetchMock = mockFetch();
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Block B3" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Which block are you in?" })).toBeNull();
    expect(calledUrls(fetchMock)).toEqual(["/api/blocks", "/api/blocks/B3"]);
  });

  it("?block=D8 pre-selects D8, ahead of the stored block", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    window.history.replaceState(null, "", "/?block=D8");
    const fetchMock = mockFetch();
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Block D8" })).toBeTruthy();
    expect(calledUrls(fetchMock)).toEqual(["/api/blocks", "/api/blocks/D8"]);
  });

  it("?block=C1 (not in the index) shows the picker and fetches no block", async () => {
    window.history.replaceState(null, "", "/?block=C1");
    const fetchMock = mockFetch();
    render(<App />);

    await pickerHeading();
    expect(calledUrls(fetchMock)).toEqual(["/api/blocks"]);
    expect(window.location.search).toBe("");
  });

  it("a stale stored id shows the picker and clears the key", async () => {
    window.localStorage.setItem(STORAGE_KEY, "Z9");
    const fetchMock = mockFetch();
    render(<App />);

    await pickerHeading();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(calledUrls(fetchMock)).toEqual(["/api/blocks"]);
  });

  it("Change block returns to the picker with the current block marked", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    mockFetch();
    render(<App />);
    await screen.findByRole("heading", { name: "Block B3" });

    fireEvent.click(screen.getByRole("button", { name: /change block/i }));

    await pickerHeading();
    expect(blockButtons()).toHaveLength(16);
    expect(screen.getByRole("button", { name: "Block B3" }).getAttribute("aria-current")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Block B2" }).hasAttribute("aria-current")).toBe(
      false,
    );
    expect(screen.queryByRole("button", { name: /change block/i })).toBeNull();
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

  it("503 shows the calm 'No timetable yet' state", async () => {
    mockFetch({ index: () => json({ error: "not synced" }, 503) });
    render(<App />);

    expect(await screen.findByRole("heading", { name: "No timetable yet" })).toBeTruthy();
    expect(screen.getByText(/each night/i)).toBeTruthy();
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
    expect(calledUrls(fetchMock)).toEqual(["/api/blocks", "/api/blocks"]);
  });

  it("a non-OK block fetch shows the error, keeps the key, and Retry refetches the block", async () => {
    window.localStorage.setItem(STORAGE_KEY, "B3");
    const fetchMock = mockFetch({ block: () => json({ error: "unavailable" }, 500) });
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(ERROR_TEXT);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("B3");

    fetchMock.mockImplementation(async (input) =>
      String(input) === "/api/blocks" ? json(INDEX) : json(blockFile("B3", 1)),
    );
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("1 lecture hall")).toBeTruthy();
    expect(calledUrls(fetchMock)).toEqual(["/api/blocks", "/api/blocks/B3", "/api/blocks/B3"]);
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
