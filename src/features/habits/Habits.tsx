import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { db, type Habit } from "../../lib/db";
import {
  currentStreakFromSet,
  isDoneOn,
  toggleOnDate,
  toggleToday,
} from "../../lib/habits";
import { setBadge } from "../../lib/badge";
import { EmptyState } from "../../components/EmptyState";
import { Icon } from "../../components/Icon";
import {
  Repeat,
  Archive,
  Check,
  Flame,
  CaretLeft,
  CaretRight,
  CaretDown,
  Bell,
  PencilSimple,
  ArrowCounterClockwise,
} from "@phosphor-icons/react";
import { dayKey } from "../../lib/date";
import { ProgressRing } from "../../components/ProgressRing";
import { AnimatedNumber } from "../../components/AnimatedNumber";
import { tap } from "../../lib/haptics";
import { MonthGrid, monthLabel } from "./MonthGrid";
import { useUndo } from "../../lib/useUndo";
import { useQuery } from "../../lib/useQuery";
import { UndoSnackbar } from "../../components/UndoSnackbar";
import { FAB } from "../../components/FAB";
import { useAction } from "../../lib/useAction";
import { InlineError } from "../../components/InlineError";
import { BottomSheet } from "../../components/BottomSheet";

const loadHabits = () => db.habits.toArray();
const loadLogs = () => db.habitLogs.toArray();

export function Habits() {
  const {
    value: allHabits,
    error: habitsError,
    loading,
  } = useQuery(loadHabits, []);
  const { value: logs, error: logsError } = useQuery(loadLogs, []);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<Habit | null>(null);
  const [monthById, setMonthById] = useState<Record<number, Date>>({});
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const action = useAction();
  const [sheetOpen, setSheetOpen] = useState(false);
  const { pending, arm, undo, dismiss } = useUndo(() => {});

  const habits = useMemo(
    () => allHabits.filter((x) => !x.archived),
    [allHabits],
  );
  const archived = useMemo(
    () => allHabits.filter((x) => x.archived),
    [allHabits],
  );

  const logsByHabit = useMemo(() => {
    const map = new Map<number, Set<string>>();
    for (const l of logs) {
      if (!l.completed) continue;
      let set = map.get(l.habitId);
      if (!set) {
        set = new Set<string>();
        map.set(l.habitId, set);
      }
      set.add(l.date);
    }
    return map;
  }, [logs]);

  const today = dayKey();

  useEffect(() => {
    const incomplete = habits.filter(
      (habit) => !isDoneOn(logs, habit.id!, today),
    ).length;
    void setBadge(incomplete);
  }, [habits, logs, today]);

  function openNew() {
    setEditing(null);
    setName("");
    action.setError("");
    setSheetOpen(true);
  }

  function openRename(habit: Habit) {
    setEditing(habit);
    setName(habit.name);
    action.setError("");
    setSheetOpen(true);
  }

  async function saveHabit() {
    const value = name.trim();
    if (!value) return;
    await action.run(async () => {
      if (editing) {
        await db.habits.update(editing.id!, { name: value });
      } else {
        await db.habits.add({
          name: value,
          createdAt: Date.now(),
          archived: false,
        });
      }
      setName("");
      setEditing(null);
      setSheetOpen(false);
    });
  }

  async function archiveHabit(id: number) {
    await action.run(async () => {
      await db.habits.update(id, { archived: true });
      arm("Habit archived", () => db.habits.update(id, { archived: false }));
    });
  }

  async function restoreHabit(id: number) {
    await action.run(async () => {
      await db.habits.update(id, { archived: false });
    });
  }

  async function onToggleToday(habit: Habit) {
    tap();
    await action.run(async () => {
      await toggleToday(habit);
    });
  }

  async function onToggleDate(habit: Habit, dateKey: string) {
    tap();
    await action.run(async () => {
      await toggleOnDate(habit, dateKey);
    });
  }

  const now = new Date();
  const doneCount = habits.filter((h) =>
    logsByHabit.get(h.id!)?.has(today),
  ).length;
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return {
      key: dayKey(d),
      letter: d.toLocaleDateString(undefined, { weekday: "narrow" }),
    };
  });

  const loadError = habitsError || logsError;

  return (
    <div className="screen-pad">
      <FAB onPress={openNew} label="New habit" />
      <InlineError>
        {loadError
          ? "Could not load habits. Please reopen the app to try again."
          : !sheetOpen
            ? action.error
            : null}
      </InlineError>
      {!loading && habits.length === 0 ? (
        <EmptyState
          icon={Repeat}
          title="No habits yet"
          message="Start a small habit and watch its streak grow, one day at a time."
          action={
            <button
              type="button"
              onClick={openNew}
              className="native-primary press"
            >
              Start a habit
            </button>
          }
        />
      ) : (
        habits.length > 0 && (
          <>
            <section className="card ring-card">
              <ProgressRing
                size={76}
                stroke={11}
                rings={[
                  {
                    label: "Habits done today",
                    value: doneCount / habits.length,
                    color: "var(--tint)",
                  },
                ]}
              >
                <span className="rounded-num text-[17px] font-bold">
                  <AnimatedNumber value={doneCount} />/{habits.length}
                </span>
              </ProgressRing>
              <div className="min-w-0">
                <h2>
                  {doneCount === habits.length
                    ? "All done today"
                    : doneCount === 0
                      ? "A fresh start"
                      : "Keep going"}
                </h2>
                <p>
                  {doneCount} of {habits.length} done today
                </p>
              </div>
            </section>
            <ul className="habits-grid mt-3">
              {habits.map((h) => {
                const doneSet = logsByHabit.get(h.id!) ?? new Set<string>();
                const doneToday = doneSet.has(today);
                const streak = currentStreakFromSet(doneSet);
                const weekDone = week.filter((d) => doneSet.has(d.key)).length;
                const viewMonth = monthById[h.id!] ?? now;
                const isCurrentMonth =
                  viewMonth.getFullYear() === now.getFullYear() &&
                  viewMonth.getMonth() >= now.getMonth();
                const shiftMonth = (delta: number) =>
                  setMonthById((prev) => {
                    const curr = prev[h.id!] ?? now;
                    return {
                      ...prev,
                      [h.id!]: new Date(
                        curr.getFullYear(),
                        curr.getMonth() + delta,
                        1,
                      ),
                    };
                  });

                return (
                  <li key={h.id} className="card habit-card">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={action.busy}
                        onClick={() => onToggleToday(h)}
                        aria-pressed={doneToday}
                        aria-label={`Mark ${h.name} ${doneToday ? "not done" : "done"} today`}
                        className="tap-target flex shrink-0 items-center justify-center px-1.5"
                      >
                        <motion.span
                          className="habit-check"
                          data-done={doneToday}
                          animate={{ scale: doneToday ? [1, 1.18, 1] : 1 }}
                          transition={{ duration: 0.36 }}
                        >
                          <AnimatePresence initial={false}>
                            {doneToday && (
                              <motion.span
                                initial={{ scale: 0, rotate: -30 }}
                                animate={{ scale: 1, rotate: 0 }}
                                exit={{ scale: 0 }}
                                transition={{
                                  type: "spring",
                                  stiffness: 600,
                                  damping: 22,
                                }}
                                className="flex"
                              >
                                <Icon
                                  as={Check}
                                  size={20}
                                  color="#fff"
                                  weight="bold"
                                />
                              </motion.span>
                            )}
                          </AnimatePresence>
                        </motion.span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedId((id) => (id === h.id ? null : h.id!))
                        }
                        aria-expanded={expandedId === h.id}
                        className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <span className="min-w-0 break-words text-[17px] font-semibold text-ink">
                          {h.name}
                        </span>
                        <Icon
                          as={CaretDown}
                          size={13}
                          weight="bold"
                          className="shrink-0 transition-transform"
                          style={{
                            transform:
                              expandedId === h.id ? "rotate(180deg)" : "none",
                          }}
                        />
                      </button>
                      <span
                        className="streak-readout mr-1.5 shrink-0"
                        data-active={streak > 0}
                        aria-label={`${streak} day streak`}
                      >
                        <Icon
                          as={Flame}
                          size={15}
                          color="currentColor"
                          weight="fill"
                        />
                        <span className="rounded-num">
                          <AnimatedNumber value={streak} />
                        </span>
                      </span>
                    </div>

                    <div
                      className="week-strip"
                      role="img"
                      aria-label={`Done ${weekDone} of the last 7 days`}
                    >
                      {week.map((d) => (
                        <span key={d.key}>
                          <i
                            data-done={doneSet.has(d.key)}
                            data-today={d.key === today}
                          />
                          {d.letter}
                        </span>
                      ))}
                    </div>

                    <AnimatePresence initial={false}>
                      {expandedId === h.id && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{
                            duration: 0.26,
                            ease: [0.3, 0.7, 0.4, 1],
                          }}
                          style={{ overflow: "hidden" }}
                        >
                          <div className="mx-2 mt-4 border-t border-[var(--hairline)] pt-3">
                            <div className="mb-2 flex items-center justify-between">
                              <button
                                type="button"
                                onClick={() => shiftMonth(-1)}
                                aria-label="Previous month"
                                className="tap-target flex items-center justify-center"
                              >
                                <Icon
                                  as={CaretLeft}
                                  size={18}
                                  color="var(--tint)"
                                  weight="bold"
                                />
                              </button>
                              <span className="text-[15px] font-semibold">
                                {monthLabel(
                                  viewMonth.getFullYear(),
                                  viewMonth.getMonth(),
                                )}
                              </span>
                              <button
                                type="button"
                                disabled={isCurrentMonth}
                                onClick={() => shiftMonth(1)}
                                aria-label="Next month"
                                className="tap-target flex items-center justify-center disabled:opacity-30"
                              >
                                <Icon
                                  as={CaretRight}
                                  size={18}
                                  color="var(--tint)"
                                  weight="bold"
                                />
                              </button>
                            </div>
                            <MonthGrid
                              year={viewMonth.getFullYear()}
                              month={viewMonth.getMonth()}
                              doneDates={doneSet}
                              onToggleDate={(key) => onToggleDate(h, key)}
                            />
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] pt-2">
                              <button
                                type="button"
                                onClick={() => openRename(h)}
                                disabled={action.busy}
                                className="habit-action press"
                              >
                                <Icon
                                  as={PencilSimple}
                                  size={16}
                                  color="currentColor"
                                />
                                Rename
                              </button>
                              <button
                                type="button"
                                onClick={() => archiveHabit(h.id!)}
                                aria-label="Archive habit"
                                disabled={action.busy}
                                className="destructive-row !mt-0 !min-h-10 !px-2 press"
                              >
                                <Icon
                                  as={Archive}
                                  size={18}
                                  color="currentColor"
                                />
                                Archive habit
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </li>
                );
              })}
            </ul>
          </>
        )
      )}

      {archived.length > 0 && (
        <section className="mt-6">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            aria-expanded={showArchived}
            className="disclosure"
          >
            Archived ({archived.length})
            <Icon
              as={CaretDown}
              size={16}
              weight="bold"
              className="transition-transform"
              style={{ transform: showArchived ? "rotate(180deg)" : "none" }}
            />
          </button>
          {showArchived && (
            <ul className="grouped-list row-divided">
              {archived.map((h) => (
                <li
                  key={h.id}
                  className="flex min-h-12 items-center justify-between gap-2 px-4 py-2"
                >
                  <span className="min-w-0 truncate text-[16px] text-softink">
                    {h.name}
                  </span>
                  <button
                    type="button"
                    disabled={action.busy}
                    onClick={() => restoreHabit(h.id!)}
                    className="section-action flex items-center gap-1"
                  >
                    <Icon
                      as={ArrowCounterClockwise}
                      size={15}
                      weight="bold"
                      color="currentColor"
                    />
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <BottomSheet
        open={sheetOpen}
        onClose={() => {
          if (action.busy) return;
          setSheetOpen(false);
        }}
        title={editing ? "Edit habit" : "New habit"}
        action={
          <button
            type="button"
            disabled={action.busy || !name.trim()}
            onClick={saveHabit}
            className="sheet-action"
          >
            {editing ? "Save" : "Add"}
          </button>
        }
      >
        <InlineError>{action.error}</InlineError>
        <input
          aria-label="Habit name"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing)
              void saveHabit();
          }}
          placeholder="e.g. Read 20 pages"
          className="form-field"
        />
        <p className="mt-3 px-1 text-[13px] leading-snug text-softink">
          Small and specific works best. Tap any day in a habit's calendar to
          log or adjust history.
        </p>
      </BottomSheet>

      {habits.length > 0 && (
        <p className="mt-6 flex items-center justify-center gap-1.5 text-[13px] text-softink">
          <Icon as={Bell} size={14} />
          Manage your daily reminder in Settings.
        </p>
      )}
      <UndoSnackbar
        pending={pending}
        onUndo={() => {
          void action.run(undo);
        }}
        onDismiss={dismiss}
      />
    </div>
  );
}
