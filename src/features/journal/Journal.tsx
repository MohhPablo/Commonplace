import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { WritingMode } from "../../lib/WritingMode";
import { db, type Entry } from "../../lib/db";
import { EmptyState } from "../../components/EmptyState";
import { InlineError } from "../../components/InlineError";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { SaveStatus } from "../../components/SaveStatus";
import { UndoSnackbar } from "../../components/UndoSnackbar";
import { Icon } from "../../components/Icon";
import {
  BookOpen,
  CaretLeft,
  NotePencil,
  MagnifyingGlass,
  DotsThree,
  XCircle,
  Trash,
  ArrowRight,
  PushPin,
  Export,
  ArrowsClockwise,
  Plus,
  X,
} from "@phosphor-icons/react";
import { dayKey, formatDateline, fromDayKey } from "../../lib/date";
import { entryPreview, entryText, entryToMarkdown } from "../../lib/entryText";
import { downloadTextFile } from "../../lib/backup";
import { HeaderAction } from "../../components/FAB";
import { AnimatedNumber } from "../../components/AnimatedNumber";
import { useQuery } from "../../lib/useQuery";
import { useAutosave } from "../../lib/useAutosave";
import { useUndo } from "../../lib/useUndo";

const loadEditor = () =>
  import("./Editor").then((module) => ({ default: module.Editor }));
const Editor = lazy(loadEditor);
const loadEntries = async () =>
  (await db.entries.orderBy("createdAt").reverse().toArray()).filter(
    isEntryMeaningful,
  );

function isEntryMeaningful(entry: Entry): boolean {
  return (
    (entry.wordCount ?? 0) > 0 ||
    entryText(entry.content).trim().length > 0 ||
    Boolean(entry.pinned) ||
    Boolean(entry.tags?.length)
  );
}

export function Journal() {
  const setWriting = useContext(WritingMode);
  const [current, setCurrent] = useState<Entry | null>(null);
  const [search, setSearch] = useState("");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    setWriting(current !== null);
    return () => setWriting(false);
  }, [current, setWriting]);

  const undo = useUndo(() => {});

  function startNew() {
    void loadEditor();
    setError("");
    const now = Date.now();
    // Keep new drafts in memory until non-empty edits happen, avoiding 0-word ghosts.
    setCurrent({
      createdAt: now,
      updatedAt: now,
      content: "",
      wordCount: 0,
    });
  }

  return (
    <>
      {current ? (
        <WriteView
          key={current.id ?? `draft:${current.createdAt}`}
          entry={current}
          onBack={() => setCurrent(null)}
          onDeleted={(entry) => {
            setCurrent(null);
            undo.arm("Entry deleted", () => {
              const copy = { ...entry };
              if (copy.id == null) delete copy.id;
              return db.entries.add(copy);
            });
          }}
        />
      ) : (
        <div className="screen-pad">
          <HeaderAction>
            <button
              type="button"
              onClick={startNew}
              onPointerEnter={() => {
                void loadEditor();
              }}
              onFocus={() => {
                void loadEditor();
              }}
              aria-label="New entry"
              title="New entry"
              className="header-button is-primary press"
            >
              <Icon
                as={NotePencil}
                size={22}
                color="currentColor"
                weight="bold"
              />
            </button>
          </HeaderAction>
          <InlineError>{error}</InlineError>
          <EntryList
            search={search}
            tagFilter={tagFilter}
            onTagFilter={setTagFilter}
            onSearch={setSearch}
            onOpen={setCurrent}
            onStart={startNew}
          />
        </div>
      )}
      <UndoSnackbar
        pending={undo.pending}
        onUndo={() => {
          void undo
            .undo()
            .catch(() =>
              setError("Could not restore this entry. Please try Undo again."),
            );
        }}
        onDismiss={undo.dismiss}
      />
    </>
  );
}

const WRITING_PROMPTS = [
  "What happened today that you want to remember?",
  "What's been on your mind lately?",
  "Describe a small moment from today.",
  "What are you looking forward to?",
  "What did today teach you?",
  "What conversation stayed with you today?",
];

function journalStats(entries: Entry[], today: string) {
  const realEntries = entries.filter((entry) => entry.wordCount > 0);
  const days = new Set(
    realEntries.map((entry) => dayKey(new Date(entry.createdAt))),
  );
  const cursor = new Date();
  // A streak survives until the end of today, so start from yesterday if needed.
  if (!days.has(today)) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (days.has(dayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  const weekAgo = Date.now() - 7 * 86_400_000;
  const words = realEntries
    .filter((entry) => entry.createdAt >= weekAgo)
    .reduce((sum, entry) => sum + (entry.wordCount ?? 0), 0);
  return { streak, words, writtenToday: days.has(today) };
}

function EntryList({
  search,
  tagFilter,
  onTagFilter,
  onSearch,
  onOpen,
  onStart,
}: {
  search: string;
  tagFilter: string;
  onTagFilter: (tag: string) => void;
  onSearch: (value: string) => void;
  onOpen: (entry: Entry) => void;
  onStart: () => void;
}) {
  const { value: entries, error, loading } = useQuery(loadEntries, []);
  const today = dayKey();
  const basePromptIdx =
    Math.floor(fromDayKey(today).getTime() / 86_400_000) %
    WRITING_PROMPTS.length;
  const [promptOffset, setPromptOffset] = useState(0);

  if (loading)
    return (
      <div className="h-24" role="status" aria-label="Loading entries">
        <span className="sr-only">Loading entries…</span>
      </div>
    );

  const stats = journalStats(entries, today);
  const allTags = Array.from(
    new Set(entries.flatMap((entry) => entry.tags ?? [])),
  ).sort((a, b) => a.localeCompare(b));
  const hasPinned = entries.some((entry) => entry.pinned);
  const query = search.trim().toLocaleLowerCase();

  const filtered = entries.filter((entry) => {
    if (tagFilter === "pinned" && !entry.pinned) return false;
    if (
      tagFilter !== "all" &&
      tagFilter !== "pinned" &&
      !(entry.tags ?? []).includes(tagFilter)
    )
      return false;
    if (!query) return true;
    const tagText = (entry.tags ?? []).map((t) => `#${t}`).join(" ");
    return (
      entryText(entry.content).toLocaleLowerCase().includes(query) ||
      tagText.toLocaleLowerCase().includes(query)
    );
  });

  const pinnedEntries =
    !query && tagFilter === "all"
      ? filtered.filter((entry) => entry.pinned)
      : [];
  const regularEntries =
    !query && tagFilter === "all"
      ? filtered.filter((entry) => !entry.pinned)
      : filtered;

  const monthOf = (entry: Entry) =>
    new Date(entry.createdAt).toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
    });
  const months: { label: string; entries: Entry[] }[] = [];
  for (const entry of regularEntries) {
    const label = monthOf(entry);
    const last = months[months.length - 1];
    if (last?.label === label) last.entries.push(entry);
    else months.push({ label, entries: [entry] });
  }
  const prompt =
    WRITING_PROMPTS[(basePromptIdx + promptOffset) % WRITING_PROMPTS.length];

  return (
    <>
      <InlineError>
        {error
          ? "Could not load your journal. Please reopen the app to try again."
          : null}
      </InlineError>
      {!error && entries.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="Your journal starts here"
          message="A thought, a memory, a few lines about today. Everything stays on this device."
          action={
            <button
              type="button"
              onClick={onStart}
              className="native-primary press"
            >
              Write your first entry
            </button>
          }
        />
      ) : (
        <div className="journal-layout">
          <div className="journal-rail">
            <div className="summary-row">
              <div className="stat-tile">
                <strong>
                  <AnimatedNumber value={entries.length} />
                </strong>
                <span>{entries.length === 1 ? "Entry" : "Entries"}</span>
              </div>
              <div className="stat-tile">
                <strong>
                  <AnimatedNumber value={stats.streak} />
                </strong>
                <span>Day streak</span>
              </div>
              <div className="stat-tile">
                <strong>
                  <AnimatedNumber value={stats.words} />
                </strong>
                <span>Words this week</span>
              </div>
            </div>
            {!stats.writtenToday && !query && (
              <div className="prompt-card card">
                <div className="flex items-center justify-between gap-2">
                  <span className="eyebrow">Today's prompt</span>
                  <button
                    type="button"
                    onClick={() => setPromptOffset((n) => n + 1)}
                    aria-label="Next prompt"
                    title="Next prompt"
                    className="prompt-shuffle press"
                  >
                    <Icon as={ArrowsClockwise} size={14} weight="bold" />
                    Shuffle
                  </button>
                </div>
                <p>{prompt}</p>
                <button
                  type="button"
                  onClick={onStart}
                  className="prompt-cta press"
                >
                  Write about today
                  <ArrowRightIcon />
                </button>
              </div>
            )}
          </div>

          <div className="journal-feed">
            <div className="search-field">
              <Icon as={MagnifyingGlass} size={18} />
              <input
                type="search"
                aria-label="Search entries"
                value={search}
                onChange={(event) => onSearch(event.target.value)}
                placeholder="Search your writing"
                className="min-h-10 min-w-0 flex-1 bg-transparent text-[17px] text-ink outline-none placeholder:text-softink [&::-webkit-search-cancel-button]:hidden"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => onSearch("")}
                  aria-label="Clear search"
                  className="tap-target flex items-center justify-center"
                >
                  <Icon as={XCircle} size={18} weight="fill" />
                </button>
              )}
            </div>

            {(hasPinned || allTags.length > 0) && (
              <div
                className="filter-bar mt-3"
                role="tablist"
                aria-label="Filter entries"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tagFilter === "all"}
                  onClick={() => onTagFilter("all")}
                  className={`filter-tab ${tagFilter === "all" ? "is-active" : ""}`}
                >
                  All
                </button>
                {hasPinned && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tagFilter === "pinned"}
                    onClick={() => onTagFilter("pinned")}
                    className={`filter-tab ${tagFilter === "pinned" ? "is-active" : ""}`}
                  >
                    Pinned
                  </button>
                )}
                {allTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    role="tab"
                    aria-selected={tagFilter === tag}
                    onClick={() => onTagFilter(tag)}
                    className={`filter-tab ${tagFilter === tag ? "is-active" : ""}`}
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}

            <div className="entry-list">
              {pinnedEntries.length > 0 && (
                <section>
                  <h2 className="entry-month">Pinned</h2>
                  <ul className="entry-group">
                    {pinnedEntries.map((entry) => (
                      <EntryCard key={entry.id} entry={entry} onOpen={onOpen} />
                    ))}
                  </ul>
                </section>
              )}
              {months.map((month) => (
                <section key={month.label}>
                  <h2 className="entry-month">{month.label}</h2>
                  <ul className="entry-group">
                    {month.entries.map((entry) => (
                      <EntryCard key={entry.id} entry={entry} onOpen={onOpen} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
            {filtered.length === 0 && (
              <p
                role="status"
                className="py-10 text-center text-[15px] text-softink"
              >
                {search
                  ? `No entries match “${search}”.`
                  : "No entries in this filter yet."}
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function EntryCard({
  entry,
  onOpen,
}: {
  entry: Entry;
  onOpen: (entry: Entry) => void;
}) {
  const { title, excerpt } = entryPreview(entry.content);
  const created = new Date(entry.createdAt);
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(entry)}
        onPointerEnter={() => {
          void loadEditor();
        }}
        className="entry-card press"
      >
        <span className="entry-date" aria-hidden="true">
          <span className="entry-weekday">
            {created.toLocaleDateString(undefined, { weekday: "short" })}
          </span>
          <span className="entry-day">{created.getDate()}</span>
        </span>
        <span className="entry-body">
          <span className="entry-title">
            {entry.pinned && (
              <Icon
                as={PushPin}
                size={13}
                weight="fill"
                color="var(--tint)"
                className="mr-1.5 inline -translate-y-0.5"
              />
            )}
            {title || "New entry"}
          </span>
          {excerpt && (
            <span className="entry-excerpt line-clamp-2 block">{excerpt}</span>
          )}
          <span className="entry-meta">
            <span>
              {created.toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
              })}
              {" · "}
              {created.toLocaleTimeString(undefined, {
                hour: "numeric",
                minute: "2-digit",
              })}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {entry.wordCount} {entry.wordCount === 1 ? "word" : "words"}
            </span>
            {entry.tags && entry.tags.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">
                  {entry.tags.map((t) => `#${t}`).join(" ")}
                </span>
              </>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

function ArrowRightIcon() {
  return <Icon as={ArrowRight} size={16} color="currentColor" weight="bold" />;
}

function WriteView({
  entry,
  onBack,
  onDeleted,
}: {
  entry: Entry;
  onBack: () => void;
  onDeleted: (entry: Entry) => void;
}) {
  const latest = useRef<Entry>(entry);
  const [words, setWords] = useState(entry.wordCount);
  const [pinned, setPinned] = useState(Boolean(entry.pinned));
  const [tags, setTags] = useState<string[]>(entry.tags ?? []);
  const [addingTag, setAddingTag] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const { writer, status } = useAutosave<Entry>(async (value) => {
    if (latest.current.id == null) {
      if (!isEntryMeaningful(value)) return;
      const toCreate = { ...value };
      delete toCreate.id;
      const createdId = await db.entries.add(toCreate);
      latest.current.id = createdId;
      return;
    }
    if (
      !(await db.entries.update(latest.current.id, {
        updatedAt: value.updatedAt,
        content: value.content,
        wordCount: value.wordCount,
        pinned: value.pinned,
        tags: value.tags,
      }))
    )
      throw new Error("Entry no longer exists.");
  });

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menuRef.current?.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  function scheduleUpdate(patch: Partial<Entry>) {
    latest.current = {
      ...latest.current,
      ...patch,
      updatedAt: Date.now(),
    };
    writer.schedule(latest.current);
  }

  async function leave() {
    setBusy(true);
    try {
      await writer.flush();
      onBack();
    } catch {
      setError(
        "Your latest changes are still here. Retry saving before leaving.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setMenuOpen(false);
    try {
      if (latest.current.id == null && isEntryMeaningful(latest.current)) {
        await writer.flush();
      } else {
        await writer.discard();
      }
      if (latest.current.id != null) {
        await db.entries.delete(latest.current.id);
      }
      onDeleted(latest.current);
    } catch {
      writer.schedule(latest.current);
      setError("Could not delete this entry. Your draft is still here.");
    } finally {
      setBusy(false);
    }
  }

  function togglePin() {
    const next = !pinned;
    setPinned(next);
    setMenuOpen(false);
    scheduleUpdate({ pinned: next });
  }

  function exportEntryMarkdown() {
    setMenuOpen(false);
    const md = entryToMarkdown(latest.current.content);
    const header = `# ${formatDateline(latest.current.createdAt)}\n\n`;
    const body = md || entryText(latest.current.content);
    const stamp = dayKey(new Date(latest.current.createdAt));
    downloadTextFile(`commonplace-entry-${stamp}.md`, header + body + "\n");
  }

  function commitTag() {
    const clean = tagInput
      .trim()
      .replace(/^#+/, "")
      .replace(/\s+/g, "-")
      .toLowerCase()
      .slice(0, 24);
    setTagInput("");
    setAddingTag(false);
    if (!clean || tags.includes(clean)) return;
    const next = [...tags, clean];
    setTags(next);
    scheduleUpdate({ tags: next });
  }

  function removeTag(tag: string) {
    const next = tags.filter((t) => t !== tag);
    setTags(next);
    scheduleUpdate({ tags: next });
  }

  return (
    <div className="writer">
      <header className="writer-header">
        <button
          type="button"
          disabled={busy}
          onClick={leave}
          className="writer-back glass press"
        >
          <Icon as={CaretLeft} size={20} color="currentColor" weight="bold" />
          Entries
        </button>
        <SaveStatus
          status={status}
          onRetry={() => {
            void writer.flush().catch(() => {});
          }}
        />
        <div className="flex items-center gap-2">
          <div ref={menuRef} className="entry-menu">
            <button
              type="button"
              aria-label="Entry options"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              onClick={() => setMenuOpen((o) => !o)}
              className="header-button glass flex items-center justify-center press"
            >
              <Icon
                as={DotsThree}
                size={24}
                color="var(--color-ink)"
                weight="bold"
              />
            </button>
            {menuOpen && (
              <div className="entry-menu-panel glass">
                <button
                  type="button"
                  disabled={busy}
                  onClick={togglePin}
                  className="entry-menu-item"
                >
                  {pinned ? "Unpin entry" : "Pin entry"}
                  <Icon
                    as={PushPin}
                    size={19}
                    weight={pinned ? "fill" : "regular"}
                    color="var(--tint)"
                  />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={exportEntryMarkdown}
                  className="entry-menu-item"
                >
                  Export Markdown
                  <Icon as={Export} size={19} color="var(--color-ink)" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={remove}
                  aria-label="Delete entry"
                  className="entry-menu-item text-rust"
                >
                  Delete entry
                  <Icon as={Trash} size={19} color="var(--color-rust)" />
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={leave}
            className="writer-done press"
          >
            Done
          </button>
        </div>
      </header>
      <InlineError>{error}</InlineError>
      <div className="writer-body">
        <ErrorBoundary>
          <Suspense
            fallback={
              <p role="status" className="p-6 text-sm text-softink">
                Opening your page…
              </p>
            }
          >
            <Editor
              initialContent={entry.content}
              heading={new Date(entry.createdAt).toLocaleDateString(undefined, {
                day: "numeric",
                month: "long",
              })}
              eyebrow={`${new Date(entry.createdAt).toLocaleDateString(
                undefined,
                {
                  weekday: "long",
                },
              )}, ${new Date(entry.createdAt).getFullYear()}`}
              wordCount={words}
              headerExtra={
                <div className="writer-tags">
                  {tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => removeTag(tag)}
                      aria-label={`Remove tag ${tag}`}
                      className="writer-tag-link"
                    >
                      #{tag}
                      <Icon as={X} size={11} weight="bold" />
                    </button>
                  ))}
                  {addingTag ? (
                    <input
                      autoFocus
                      aria-label="New tag"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onBlur={commitTag}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitTag();
                        } else if (e.key === "Escape") {
                          setTagInput("");
                          setAddingTag(false);
                        }
                      }}
                      placeholder="tag"
                      className="writer-tag-input"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingTag(true)}
                      className="writer-add-tag"
                    >
                      <Icon as={Plus} size={12} weight="bold" />
                      Add tag
                    </button>
                  )}
                </div>
              }
              onChange={(content, wordCount) => {
                setWords(wordCount);
                scheduleUpdate({ content, wordCount });
              }}
            />
          </Suspense>
        </ErrorBoundary>
      </div>
    </div>
  );
}
