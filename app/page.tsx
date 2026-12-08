"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Archive, Plus, Redo2, Search, Undo2, X } from "lucide-react";

type Script = { id: string; text: string; shippedAt: string; title: string; words: number; box?: string };
type Snapshot = { value: string; end: number; locked: boolean };
type EditBox = { x: number; y: number; quote: string; phase: "ask" | "working" | "answer" | "error"; text: string };

// Pace is words a minute in the finished Reel, after the 1.07x speed-up and pause trims.
// It starts at 150 spoken x 1.07 and is replaced by the pace measured from a real video.
const DEFAULT_PACE = 160;
const countWords = (text: string) => (text.trim().match(/\S+/g) || []).length;
const titleOf = (text: string) => (text.trim().split("\n")[0] || "").replace(/^[#*\-\s]+/, "").slice(0, 80);
const latestOf = (list: Script[]) => [...list].sort((a, b) => b.shippedAt.localeCompare(a.shippedAt))[0];

async function call(path: string, options?: RequestInit) {
  const response = await fetch(path, { ...options, headers: { "content-type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || "Something went wrong."), { status: response.status });
  return body;
}

// The page and the lists are kept on this device first, so typing and dictation never wait on the
// network and the app opens instantly. The server copy follows a moment later.
const local = {
  get<T>(key: string): T | null {
    try { return JSON.parse(localStorage.getItem(`scripter:${key}`) || "null"); } catch { return null; }
  },
  set(key: string, value: unknown) {
    try { localStorage.setItem(`scripter:${key}`, JSON.stringify(value)); } catch {}
  },
};
type Kept = { id: string | null; text: string; savedText: string; savedAt?: string };

const listRow = "h-auto min-w-0 flex-1 flex-col items-start gap-0.5 whitespace-normal px-3 py-2.5 text-left text-[15px] font-normal";
// Big enough to hit easily with a mouse or a thumb.
const rowAction = "h-9 px-3.5 text-sm";

export default function Scripter() {
  const pageRef = useRef<HTMLTextAreaElement>(null);
  // This device keeps the page so nothing waits on the network. The server copy is what the
  // computer and the phone share. Whichever device saved last wins.
  const S = useRef({
    currentId: null as string | null,
    savedText: "",
    edits: 0,
    saveTimer: null as ReturnType<typeof setTimeout> | null,
    saving: Promise.resolve() as Promise<void>,
    inbox: [] as Script[],
    loaded: false,
    pace: DEFAULT_PACE,
    past: [{ value: "", end: 0, locked: true }] as Snapshot[],
    at: 0,
    lastRecord: 0,
    stepStarted: 0,
    range: [0, 0] as [number, number],
    lastAsk: "",
    frame: 0,
    unkept: false,
    lastSync: 0,
    savedAt: "",
    pasteSeq: 0,
    shipping: false,
    part: "",
  }).current;

  const [title, setTitle] = useState("New script");
  const [count, setCount] = useState("0 words · 0:00");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [inbox, setInbox] = useState<Script[]>([]);
  const [shipped, setShipped] = useState<Script[]>([]);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [shippedOpen, setShippedOpen] = useState(false);
  const [paceOpen, setPaceOpen] = useState(false);
  const [history, setHistory] = useState({ undo: false, redo: false });
  const [chip, setChip] = useState<{ x: number; y: number } | null>(null);
  const [edit, setEdit] = useState<EditBox | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [filming, setFilming] = useState<string | null>(null);
  const [archived, setArchived] = useState<Script[]>([]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [shipping, setShipping] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const page = () => pageRef.current!;
  const reel = (n: number) => {
    const seconds = Math.round((n / S.pace) * 60);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  };

  // ---- Word count and Reel time ----
  function updateCount() {
    const el = pageRef.current;
    if (!el) return;
    const picked = countWords(el.value.slice(el.selectionStart, el.selectionEnd));
    const total = countWords(el.value);
    setCount(picked ? `${picked} of ${total} words · ${reel(picked)}` : `${total} words · ${reel(total)}`);
  }
  function refresh() {
    updateCount();
    setTitle(page().value.trim() ? titleOf(page().value) : "New script");
  }

  // Dictation apps such as Wispr Flow can deliver text in many small pieces. Each piece only
  // records the change; the count, title, status and buttons are redrawn once per frame, so the
  // text lands as fast as the browser can show it.
  function redraw() {
    if (S.frame) return;
    S.frame = requestAnimationFrame(() => {
      S.frame = 0;
      if (S.unkept) keep();
      refresh();
      showHistory();
      if (S.saveTimer && page().value.trim()) setStatus("Saving…");
    });
  }

  // ---- Dictation ----
  // Wispr Flow sometimes presses ⌘V a split second before its words reach the clipboard, so Chrome
  // pastes nothing. When a paste arrives empty, the clipboard is read again over the next half
  // second and the words go in where the cursor is. Chrome asks once for permission to read it.
  // Each paste cancels any rescue still waiting, so words are never inserted twice, and words that
  // turn up later than the window (for example after Chrome's permission prompt) are not inserted,
  // since by then the clipboard may hold something else.
  async function rescuePaste() {
    const seq = S.pasteSeq;
    const deadline = Date.now() + 700;
    for (const delay of [30, 80, 150, 250]) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (seq !== S.pasteSeq) return;
      let text = "";
      try {
        text = await navigator.clipboard.readText();
      } catch {
        return;
      }
      if (seq !== S.pasteSeq || Date.now() > deadline) return;
      if (!text) continue;
      S.pasteSeq += 1;
      page().focus();
      if (!document.execCommand("insertText", false, text)) {
        page().setRangeText(text, page().selectionStart, page().selectionEnd, "end");
        page().dispatchEvent(new Event("input", { bubbles: true }));
      }
      return;
    }
  }

  // ---- Saving ----
  // Every change is kept on this device at once; the server copy waits for a pause in the words.
  function keep() {
    S.unkept = false;
    local.set("page", { id: S.currentId, text: page().value, savedText: S.savedText, savedAt: S.savedAt } satisfies Kept);
  }
  function changed() {
    S.edits += 1;
    S.unkept = true;
    if (S.saveTimer) clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(() => save(), 1500);
    redraw();
  }
  // An emptied page is never saved, so clearing the page cannot erase the saved script.
  function save(keepalive = false) {
    if (S.saveTimer) clearTimeout(S.saveTimer);
    S.saveTimer = null;
    S.saving = S.saving.then(async () => {
      const text = page().value;
      if (!text.trim() || text.trim() === S.savedText) return;
      try {
        const { id, shippedAt } = await call("/api/scripts?box=inbox", { method: "POST", keepalive, body: JSON.stringify({ text, id: S.currentId || undefined }) });
        S.currentId = id;
        S.savedAt = shippedAt || "";
        setOpenId(id);
        S.savedText = text.trim();
        keep();
        setStatus(page().value.trim() === S.savedText ? "Saved." : "Saving…");
        // The inbox list is updated here instead of fetched again after every save.
        const saved = { id, text: S.savedText, shippedAt: shippedAt || new Date().toISOString(), title: titleOf(text), words: countWords(text) };
        S.inbox = S.inbox.some((item) => item.id === id) ? S.inbox.map((item) => (item.id === id ? saved : item)) : [saved, ...S.inbox];
        setInbox(S.inbox);
        local.set("inbox", S.inbox);
      } catch (error) {
        if ((error as { status?: number }).status === 409) {
          // The script was shipped or filmed from the other device. What is on this page is kept
          // and saved as a new draft instead of putting the shipped one back in the inbox.
          S.currentId = null;
          setOpenId(null);
          S.savedText = "";
          S.savedAt = "";
          keep();
          setStatus("That script was shipped from your other device. This page is now a new draft.");
          S.saveTimer = setTimeout(() => save(), 0);
          return;
        }
        setStatus(`Kept on this device. Not synced yet: ${(error as Error).message}`);
      }
    });
    return S.saving;
  }
  function show(text: string, id: string | null, focus = true, savedAt = "") {
    S.edits += 1;
    page().value = text;
    S.savedAt = savedAt;
    S.currentId = id;
    setOpenId(id);
    S.savedText = text.trim();
    keep();
    refresh();
    resetHistory();
    if (focus) page().focus();
  }

  // ---- Undo and redo ----
  // Kept here instead of relying on the browser, whose own undo forgets after an accepted change.
  const snapshot = (locked = false): Snapshot => ({ value: page().value, end: page().selectionEnd, locked });
  // Only redraws when a button actually changes, so dictation does not redraw the page per word.
  const showHistory = () => {
    const undo = S.at > 0, redo = S.at < S.past.length - 1;
    setHistory((now) => (now.undo === undo && now.redo === redo ? now : { undo, redo }));
  };
  function resetHistory() {
    S.past = [snapshot(true)];
    S.at = 0;
    S.lastRecord = 0;
    showHistory();
  }
  function record(whole = false) {
    if (S.past[S.at].value === page().value) return;
    const now = Date.now();
    // One step is about one word: typing joins the current step only while it is the same word
    // and the step is under two seconds old. An accepted change is always its own step.
    const sameWord = !/\s/.test(page().value.slice(page().selectionEnd - 1, page().selectionEnd));
    if (!whole && !S.past[S.at].locked && sameWord && now - S.lastRecord < 700 && now - S.stepStarted < 2000) S.past[S.at] = snapshot();
    else {
      S.past.length = S.at + 1;
      S.past.push(snapshot(whole));
      S.at += 1;
      S.stepStarted = now;
      if (S.past.length > 2000) { S.past.shift(); S.at -= 1; }
    }
    S.lastRecord = now;
  }
  function step(direction: number) {
    const next = S.at + direction;
    if (next < 0 || next >= S.past.length) return;
    S.at = next;
    page().value = S.past[S.at].value;
    page().focus();
    page().setSelectionRange(S.past[S.at].end, S.past[S.at].end);
    S.lastRecord = 0;
    S.past[S.at].locked = true;
    setEdit(null);
    changed();
    showHistory();
  }

  // ---- Highlight, then optionally say what should change ----
  // Selecting text behaves normally. A small Edit button appears beside the selection and only
  // opens the box if it is clicked, so typing over or copying a selection is never interrupted.
  function openEdit(x: number, y: number) {
    const start = page().selectionStart, end = page().selectionEnd;
    if (start === end) return;
    S.range = [start, end];
    S.part = page().value.slice(start, end);
    setChip(null);
    setEdit({ x, y, quote: page().value.slice(start, end).trim().replace(/\s+/g, " "), phase: "ask", text: "" });
  }
  function closeEdit(refocus = true) {
    setEdit(null);
    if (refocus) { page().focus(); page().setSelectionRange(S.range[0], S.range[1]); }
  }
  async function ask(note: string) {
    S.lastAsk = note;
    const part = page().value.slice(S.range[0], S.range[1]);
    setEdit((box) => box && { ...box, phase: "working", text: "Working…" });
    try {
      const { text } = await call("/api/help", { method: "POST", body: JSON.stringify({ note, text: part, script: page().value }) });
      setEdit((box) => box && { ...box, phase: "answer", text });
    } catch (error) {
      setEdit((box) => box && { ...box, phase: "error", text: (error as Error).message });
    }
  }
  function accept() {
    if (!edit) return;
    // The page may have changed while waiting for the answer, so the selected words are found again.
    let [start, end] = S.range;
    if (page().value.slice(start, end) !== S.part) {
      start = page().value.indexOf(S.part);
      end = start + S.part.length;
    }
    if (start < 0) {
      setStatus("Those words changed while waiting. Select them again.");
      setEdit(null);
      return;
    }
    page().focus();
    page().setRangeText(edit.text, start, end, "select");
    record(true);
    changed();
    setEdit(null);
  }

  // ---- Inbox: every script that has not been shipped ----
  async function checkInbox() {
    try {
      const { scripts } = await call("/api/scripts?box=inbox");
      S.inbox = scripts;
      setInbox(scripts);
      local.set("inbox", scripts);
      return true;
    } catch {
      return false;
    }
  }
  async function switchTo(text: string, id: string | null, savedAt = "") {
    setInboxOpen(false);
    setEdit(null);
    await save();
    show(text, id, true, savedAt);
    checkInbox();
  }
  // Deleting is permanent, so it takes a second click.
  async function remove(item: Script) {
    if (armed !== item.id) {
      setArmed(item.id);
      setTimeout(() => setArmed((id) => (id === item.id ? null : id)), 3000);
      return;
    }
    setArmed(null);
    // A pending autosave would put the script straight back, so it is stopped first.
    const isOpen = item.id === S.currentId;
    if (isOpen && S.saveTimer) clearTimeout(S.saveTimer);
    if (isOpen) S.saveTimer = null;
    try {
      await S.saving;
      await call(`/api/scripts?box=inbox&id=${encodeURIComponent(item.id)}`, { method: "DELETE" });
      if (item.id === S.currentId) show("", null, false);
      setStatus("Deleted.");
      checkInbox();
    } catch (error) {
      setStatus((error as Error).message);
    }
  }

  // ---- Shipped: scripts waiting to be filmed, each with a Copy button ----
  async function checkOutbox() {
    try {
      const { scripts } = await call("/api/scripts");
      const list = scripts.map((s: Script) => ({ ...s, box: "scripts" }));
      setShipped(list);
      local.set("shipped", list);
      return list as Script[];
    } catch {
      return null;
    }
  }
  // ---- Archive: everything that has been filmed ----
  async function checkArchive() {
    try {
      const { scripts } = await call("/api/scripts?box=done");
      const list = scripts.map((s: Script) => ({ ...s, box: "done" }));
      setArchived(list);
      local.set("archived", list);
    } catch {}
  }
  function openArchive() {
    setShippedOpen(false);
    setQuery("");
    setArchiveOpen(true);
    checkArchive();
  }
  async function editAgain(item: Script) {
    setShippedOpen(false);
    setArchiveOpen(false);
    await save();
    try {
      const { id, shippedAt } = await call("/api/scripts?box=inbox", { method: "POST", body: JSON.stringify({ text: item.text, id: item.id, from: item.box }) });
      show(item.text, id, true, shippedAt);
      setStatus("Back on the page.");
    } catch (error) {
      setStatus((error as Error).message);
    }
    checkInbox();
    checkOutbox();
    checkArchive();
  }
  // Copying a shipped script asks whether it was filmed. Filmed moves it to the archive.
  async function copy(item: Script, ask = false) {
    try {
      await navigator.clipboard.writeText(item.text);
      setCopied(item.id);
      if (ask) setFilming(item.id);
    } catch {
      setStatus("Could not copy.");
    }
    setTimeout(() => setCopied((id) => (id === item.id ? null : id)), 1500);
  }
  async function film(item: Script) {
    setFilming(null);
    setShipped((list) => list.filter((s) => s.id !== item.id));
    try {
      await call("/api/scripts?box=done", { method: "POST", body: JSON.stringify({ text: item.text, id: item.id, from: "scripts" }) });
      setStatus("Filmed. Moved to the archive.");
    } catch (error) {
      setStatus((error as Error).message);
    }
    checkOutbox();
  }
  // Ship moves the script out of the inbox and into Shipped, and clears the page.
  async function ship() {
    if (S.shipping) return;
    if (!page().value.trim()) { setStatus("Nothing to ship."); return; }
    S.shipping = true;
    setShipping(true);
    setStatus("Shipping…");
    if (S.saveTimer) clearTimeout(S.saveTimer);
    S.saveTimer = null;
    await S.saving;
    const text = page().value.trim();
    try {
      // One request: the draft leaves the inbox and lands in Shipped together.
      const id = S.currentId || undefined;
      await call("/api/scripts", { method: "POST", body: JSON.stringify({ text, id, from: id && "inbox" }) });
      setEdit(null);
      if (page().value.trim() === text) {
        show("", null);
        setStatus("Shipped.");
      } else {
        // Words added while shipping stay on the page as a new draft.
        S.currentId = null;
        setOpenId(null);
        S.savedText = "";
        S.savedAt = "";
        changed();
        setStatus("Shipped. What you added since is kept as a new draft.");
      }
      checkOutbox();
      checkInbox();
    } catch (error) {
      setStatus(`Not shipped. ${(error as Error).message}`);
    }
    S.shipping = false;
    setShipping(false);
  }

  // ---- Loading, and staying in step with the other device ----
  async function start() {
    // What this device last had opens at once; the server is checked right after.
    const kept = local.get<Kept>("page");
    S.inbox = local.get<Script[]>("inbox") || [];
    setInbox(S.inbox);
    setShipped(local.get<Script[]>("shipped") || []);
    setArchived(local.get<Script[]>("archived") || []);
    if (kept && !page().value) {
      page().value = kept.text;
      S.currentId = kept.id;
      setOpenId(kept.id);
      S.savedText = kept.savedText;
      S.savedAt = kept.savedAt || "";
      refresh();
      resetHistory();
    }
    if (kept) {
      S.loaded = true;
      setLoading(false);
      return sync();
    }
    const loaded = await checkInbox();
    const latest = latestOf(S.inbox);
    if (!loaded) setStatus("Could not reach your scripts. Anything you write is kept on this device.");
    // Anything written while the scripts were loading stays on the page as a new script.
    else if (page().value.trim()) save();
    else show(latest ? latest.text : "", latest ? latest.id : null, false, latest?.shippedAt);
    S.loaded = true;
    setLoading(false);
  }
  // Coming back to the page picks up whatever the other device saved.
  async function sync() {
    if (!S.loaded || S.saveTimer) return;
    // Focus can flicker while a dictation app types into the page, so it checks at most every few seconds.
    if (Date.now() - S.lastSync < 5000) return;
    S.lastSync = Date.now();
    const before = S.edits;
    await S.saving;
    const outbox = checkOutbox();
    if (page().value.trim() !== S.savedText) { if (page().value.trim()) save(); return; }
    if (!(await checkInbox()) || S.edits !== before || S.saveTimer || !S.currentId) return;
    // The page is never rewritten while it is being written in. Replacing the text under an open
    // keyboard cuts off dictation apps such as Wispr Flow, so the next dictation never arrives.
    // The other device's version is picked up the next time the page is not in use.
    if (document.activeElement === pageRef.current) return;
    const remote = S.inbox.find((item) => item.id === S.currentId);
    if (!remote) {
      // A script missing from a just-fetched list may only be slow to appear, so it counts as
      // shipped elsewhere only when it is actually in Shipped.
      if (!(await outbox)?.some((item) => item.id === S.currentId) || S.edits !== before) return;
      const latest = latestOf(S.inbox);
      show(latest ? latest.text : "", latest ? latest.id : null, false, latest?.shippedAt);
      setStatus("That script was shipped from your other device.");
    } else if (remote.text !== S.savedText && remote.shippedAt > S.savedAt) {
      // Only a copy saved after this device's own save replaces it, never an older one.
      show(remote.text, remote.id, false, remote.shippedAt);
      setStatus("Updated from your other device.");
    }
  }

  useEffect(() => {
    S.pace = Number(localStorage.getItem("reelPace")) || DEFAULT_PACE;
    start();
    checkOutbox();
    const flush = () => { if (S.unkept) keep(); if (S.saveTimer) save(true); };
    const onVisible = () => (document.hidden ? flush() : sync());
    const onKey = (event: KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      const inPage = document.activeElement === pageRef.current;
      if (event.key === "Escape") { setEdit(null); setChip(null); setArchiveOpen(false); }
      // Keyboard route to the same box, for a selection made without the mouse.
      if (command && event.key === "k") { event.preventDefault(); openEdit(innerWidth / 2, innerHeight / 3); }
      if (command && event.key === "Enter") ship();
      if (command && event.key.toLowerCase() === "z" && inPage) { event.preventDefault(); step(event.shiftKey ? 1 : -1); }
      if (command && event.key.toLowerCase() === "y" && inPage) { event.preventDefault(); step(1); }
    };
    addEventListener("focus", sync);
    addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("selectionchange", redraw);
    document.addEventListener("keydown", onKey);
    return () => {
      removeEventListener("focus", sync);
      removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("selectionchange", redraw);
      cancelAnimationFrame(S.frame);
      document.removeEventListener("keydown", onKey);
    };
    // The handlers read everything through refs, so they are wired once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clampX = (x: number, width: number) => Math.max(12, Math.min(x, (typeof window === "undefined" ? 1200 : innerWidth) - width - 12));
  const clampY = (y: number, height: number) => Math.max(12, Math.min(y, (typeof window === "undefined" ? 800 : innerHeight) - height - 12));

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="grid shrink-0 grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-x-4 gap-y-3 max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:gap-x-1.5 px-8 pb-4 pt-[calc(env(safe-area-inset-top)+1.25rem)] max-sm:px-4 max-sm:pt-[calc(env(safe-area-inset-top)+1rem)] [&_button]:h-10 [&_button]:px-4 [&_button]:text-[15px] max-sm:[&_button]:h-11 max-sm:[&_button]:px-3">
        <div className="flex min-w-0 items-center">
          <Popover
            open={inboxOpen}
            onOpenChange={async (open) => {
              if (open) { await save(); await checkInbox(); }
              setInboxOpen(open);
            }}
          >
            <PopoverTrigger render={<Button variant="outline" />}>{inbox.length ? `Inbox ${inbox.length}` : "Inbox"}</PopoverTrigger>
            <PopoverContent align="start" className="max-h-[70dvh] w-[min(400px,calc(100vw-2rem))] gap-0 overflow-y-auto p-2">
              <Button className="h-12 w-full justify-start gap-2 px-4 text-base" onClick={() => switchTo("", null)}>
                <Plus className="size-5" />
                New script
              </Button>
              {inbox.length > 0 && <div className="my-2 h-px bg-border" />}
              {inbox.map((item) => (
                <div key={item.id} className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    className={`${listRow} ${item.id === openId ? "font-semibold" : ""}`}
                    onClick={() => (item.id === openId ? setInboxOpen(false) : switchTo(item.text, item.id, item.shippedAt))}
                  >
                    <span className="w-full truncate">{item.title}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {item.words} words · {reel(item.words)}{item.id === openId ? " · on the page" : ""}
                    </span>
                  </Button>
                  <Button variant="outline" className={rowAction} onClick={() => remove(item)}>
                    {armed === item.id ? "Really delete?" : "Delete"}
                  </Button>
                </div>
              ))}
            </PopoverContent>
          </Popover>
        </div>
        <h1 className="max-w-[min(36rem,40vw)] truncate text-center font-[family-name:var(--font-title)] text-[28px] font-medium leading-tight tracking-[-0.01em] max-sm:order-last max-sm:col-span-2 max-sm:max-w-none max-sm:pt-1 max-sm:text-[23px]">{title}</h1>

        <div className="flex items-center justify-end gap-3 max-sm:gap-1.5">
          <div className="flex items-center gap-2.5 max-sm:gap-1.5">
            <Button variant="outline" disabled={!history.undo} onClick={() => step(-1)} aria-label="Undo" className="max-sm:w-11 max-sm:px-0"><Undo2 className="size-5 sm:hidden" /><span className="max-sm:hidden">Undo</span></Button>
            <Button variant="outline" disabled={!history.redo} onClick={() => step(1)} aria-label="Redo" className="max-sm:w-11 max-sm:px-0"><Redo2 className="size-5 sm:hidden" /><span className="max-sm:hidden">Redo</span></Button>
          </div>
          <div className="flex items-center gap-2.5 max-sm:gap-1.5">
            <Popover
              open={shippedOpen}
              onOpenChange={async (open) => {
                if (open) await checkOutbox();
                if (!open) setFilming(null);
                setShippedOpen(open);
              }}
            >
              <PopoverTrigger render={<Button variant="outline" />}>{shipped.length ? `Shipped ${shipped.length}` : "Shipped"}</PopoverTrigger>
              <PopoverContent align="end" className="max-h-[70dvh] w-[min(400px,calc(100vw-2rem))] gap-0 overflow-y-auto p-2">
                {!shipped.length && <p className="px-3 py-2.5 text-[15px] text-muted-foreground">Nothing shipped yet. Ship a script and it lands here, ready to copy.</p>}
                {shipped.map((item) => (
                  <div key={item.id} className="flex items-center gap-2">
                    <Button variant="ghost" className={listRow} title="Bring back to the page to edit" onClick={() => editAgain(item)}>
                      <span className="w-full truncate">{item.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {filming === item.id ? "Copied. Filmed it?" : `${item.words} words · ${reel(item.words)}`}
                      </span>
                    </Button>
                    {filming === item.id ? (
                      <>
                        <Button className={rowAction} onClick={() => film(item)}>Filmed</Button>
                        <Button variant="outline" className={rowAction} onClick={() => setFilming(null)}>Not yet</Button>
                      </>
                    ) : (
                      <Button variant="outline" className={rowAction} onClick={() => copy(item, true)}>{copied === item.id ? "Copied" : "Copy"}</Button>
                    )}
                  </div>
                ))}
                <div className="my-2 h-px bg-border" />
                <Button variant="outline" className="h-12 w-full justify-start gap-2 px-4 text-base" onClick={openArchive}>
                  <Archive className="size-5" />
                  Archive
                </Button>
              </PopoverContent>
            </Popover>
            <Button disabled={shipping} onClick={ship}>Ship</Button>
          </div>
        </div>
      </header>

      <textarea
        ref={pageRef}
        defaultValue=""
        placeholder={loading ? "Loading…" : "Write."}
        spellCheck
        className="mx-auto min-h-0 w-full max-w-[740px] flex-1 resize-none border-0 bg-transparent px-6 pb-10 pt-6 font-[family-name:var(--font-script)] text-[20px] leading-[1.65] outline-none [scrollbar-width:none] placeholder:text-muted-foreground max-sm:px-4 max-sm:pt-3 max-sm:text-[18px] [&::-webkit-scrollbar]:hidden"
        onInput={() => { setChip(null); record(); changed(); }}
        onPaste={(event) => { S.pasteSeq += 1; if (!event.clipboardData.getData("text/plain")) rescuePaste(); }}
        onMouseDown={() => { setEdit(null); setChip(null); }}
        onMouseUp={(event) => {
          const { clientX, clientY } = event;
          setTimeout(() => setChip(page().selectionStart === page().selectionEnd ? null : { x: clientX, y: clientY }), 0);
        }}
        onKeyDown={(event) => { if (!event.metaKey && !event.ctrlKey) setChip(null); }}
        onBlur={() => setChip(null)}
      />

      <footer className="flex shrink-0 items-center justify-between gap-3 px-8 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-2 text-sm text-muted-foreground max-sm:px-4">
        <Popover open={paceOpen} onOpenChange={setPaceOpen}>
          <PopoverTrigger
            render={<button type="button" className="-mx-2 rounded-md px-2 py-1.5 tabular-nums outline-none hover:bg-muted focus-visible:underline" title="Set your pace from a finished Reel" />}
          >
            {count}
          </PopoverTrigger>
          <PopoverContent align="start" side="top" className="w-[min(340px,calc(100vw-1.5rem))] text-sm">
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const n = Number(data.get("words")), seconds = Number(data.get("seconds"));
                if (!(n > 0 && seconds > 0)) return;
                S.pace = Math.round((n / seconds) * 60);
                localStorage.setItem("reelPace", String(S.pace));
                setPaceOpen(false);
                updateCount();
                setStatus(`Pace set to ${S.pace} words a minute.`);
              }}
            >
              <p className="text-muted-foreground">Reel time uses your pace. Set it from one finished video.</p>
              <div className="flex items-center gap-2">
                <Input name="words" type="number" min={10} max={2000} inputMode="numeric" required className="w-20" aria-label="Words" />
                <span>words ran</span>
                <Input name="seconds" type="number" min={5} max={600} inputMode="numeric" required className="w-20" aria-label="Seconds" />
                <span>seconds</span>
              </div>
              <Button type="submit" variant="outline" className="self-start">Set</Button>
            </form>
          </PopoverContent>
        </Popover>
        <span className="truncate text-right" aria-live="polite">{status}</span>
      </footer>

      {archiveOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 px-4 pt-[calc(env(safe-area-inset-top)+4rem)] max-sm:pt-[calc(env(safe-area-inset-top)+1rem)]" onMouseDown={(event) => { if (event.target === event.currentTarget) setArchiveOpen(false); }}>
          <div className="flex max-h-[75dvh] w-[min(560px,100%)] flex-col rounded-lg border bg-popover p-2 text-popover-foreground shadow-lg">
            <div className="flex items-center gap-2 p-1">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${archived.length} filmed scripts`} aria-label="Search the archive" className="h-11 pl-9 text-base" />
              </div>
              <Button variant="ghost" className="size-11" aria-label="Close" onClick={() => setArchiveOpen(false)}><X className="size-5" /></Button>
            </div>
            <div className="mt-1 min-h-0 overflow-y-auto">
              {(() => {
                const words = query.toLowerCase().split(/\s+/).filter(Boolean);
                const found = archived.filter((item) => words.every((word) => item.text.toLowerCase().includes(word)));
                if (!found.length) return <p className="px-3 py-2.5 text-[15px] text-muted-foreground">{archived.length ? "Nothing matches." : "Nothing filmed yet. Copy a shipped script and mark it filmed to archive it."}</p>;
                return found.map((item) => (
                  <div key={item.id} className="flex items-center gap-2">
                    <Button variant="ghost" className={listRow} title="Bring back to the page to edit" onClick={() => editAgain(item)}>
                      <span className="w-full truncate">{item.title}</span>
                      <span className="text-xs text-muted-foreground">
                        Filmed {new Date(item.shippedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · {item.words} words · {reel(item.words)}
                      </span>
                    </Button>
                    <Button variant="outline" className={rowAction} onClick={() => copy(item)}>{copied === item.id ? "Copied" : "Copy"}</Button>
                  </div>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

      {chip && !edit && (
        <Button
          variant="outline"
          className="fixed z-50 h-9 bg-popover px-3.5 shadow-md"
          style={{ left: clampX(chip.x + 10, 64), top: clampY(chip.y + 26, 40) }}
          // Keep the selection and the cursor in the page when the button is pressed.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => openEdit(chip.x, chip.y)}
        >
          Edit
        </Button>
      )}

      {edit && (
        <div
          className="fixed z-50 w-[min(440px,calc(100vw-1.5rem))] rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg"
          style={{ left: clampX(edit.x - 220, 440), top: clampY(edit.y + 18, edit.phase === "ask" ? 96 : 260) }}
        >
          <p className="mb-2 truncate text-[13px] text-muted-foreground">“{edit.quote}”</p>
          {edit.phase === "ask" ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const note = String(new FormData(event.currentTarget).get("note") || "").trim();
                if (note) ask(note);
              }}
            >
              <Input name="note" autoFocus autoComplete="off" placeholder="What should change?" aria-label="What should change?" />
            </form>
          ) : (
            <>
              <pre className="mb-2.5 max-h-[40dvh] overflow-auto whitespace-pre-wrap break-words font-[family-name:var(--font-script)] text-[17px] leading-normal">{edit.text}</pre>
              <div className="flex gap-2">
                {edit.phase === "answer" && <Button variant="outline" size="sm" autoFocus onClick={accept}>Use it</Button>}
                <Button variant="outline" size="sm" disabled={edit.phase === "working"} onClick={() => ask(S.lastAsk)}>Try again</Button>
                <Button variant="outline" size="sm" disabled={edit.phase === "working"} onClick={() => closeEdit()}>Discard</Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
