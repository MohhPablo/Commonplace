import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  db,
  type Mood,
  type Entry,
  type Habit,
  type HabitLog,
} from "../../lib/db";
import { dayKey, formatDateline, fromDayKey } from "../../lib/date";
import { currentStreakFromSet } from "../../lib/habits";
import { entryPreview } from "../../lib/entryText";
import { Icon } from "../../components/Icon";
import { useAutosave } from "../../lib/useAutosave";
import { useQuery } from "../../lib/useQuery";
import { SaveStatus } from "../../components/SaveStatus";
import { InlineError } from "../../components/InlineError";
import {
  Notebook,
  Smiley,
  ChartBar,
  Flame,
  PencilLine,
  BookOpen,
  Heart,
  X,
  type IconProps,
} from "@phosphor-icons/react";
import { ProgressRing } from "../../components/ProgressRing";
import { AnimatedNumber } from "../../components/AnimatedNumber";

const PROMPTS = [
  "What felt most alive for you today?",
  "What is one small thing you're grateful for?",
  "What would make tomorrow a little lighter?",
  "What did you notice about yourself today?",
  "What's a gentle intention for tomorrow?",
  "What surprised you today?",
  "What are you quietly proud of?",
];

const MOODS = [
  { score: 1, label: "Rough", color: "var(--tint-indigo)" },
  { score: 2, label: "Low", color: "var(--tint-blue)" },
  { score: 3, label: "Okay", color: "var(--tint-teal)" },
  { score: 4, label: "Good", color: "var(--tint-green)" },
  { score: 5, label: "Great", color: "var(--tint-orange)" },
];

const loadMoods = () => db.moods.orderBy("createdAt").reverse().toArray();
const loadReflections = () => db.reflections.toArray();
const loadEntries = () => db.entries.toArray();
const loadHabits = () => db.habits.toArray();
const loadHabitLogs = () => db.habitLogs.toArray();
const loadTasks = () => db.tasks.toArray();

function promptForDay(key: string): string {
  return PROMPTS[
    Math.floor(fromDayKey(key).getTime() / 86_400_000) % PROMPTS.length
  ];
}

export function Review() {
  const { value: moods, error: moodsError } = useQuery(loadMoods, []);
  const { value: reflections, error: reflError } = useQuery(
    loadReflections,
    [],
  );
  const { value: entries } = useQuery(loadEntries, []);
  const { value: habits } = useQuery(loadHabits, []);
  const { value: logs } = useQuery(loadHabitLogs, []);
  const { value: tasks } = useQuery(loadTasks, []);

  const dirty = useRef(false);
  const [error, setError] = useState("");
  const [moodBusy, setMoodBusy] = useState(false);
  const [reflectionText, setReflectionText] = useState("");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const today = dayKey();
  const { writer, status } = useAutosave<{ date: string; content: string }>(
    async ({ date, content }) => {
      await db.transaction("rw", db.reflections, async () => {
        const existing = await db.reflections
          .where("date")
          .equals(date)
          .first();
        if (!content.trim()) {
          if (existing?.id != null) await db.reflections.delete(existing.id);
        } else
          await db.reflections.put({
            ...existing,
            date,
            content,
            createdAt: existing?.createdAt ?? Date.now(),
          });
      });
      dirty.current = false;
    },
  );

  const todayReflection = useMemo(
    () => reflections.find((r) => r.date === today) ?? null,
    [reflections, today],
  );

  useEffect(() => {
    if (!dirty.current) {
      setReflectionText(todayReflection?.content ?? "");
    }
  }, [todayReflection]);

  const mood = useMemo(
    () => moods.find((m) => m.date === today) ?? null,
    [moods, today],
  );

  const stats = useMemo(
    () => computeStats(entries, habits, logs, moods),
    [entries, habits, logs, moods],
  );

  const day = useMemo(() => {
    const active = habits.filter((h) => !h.archived);
    const doneIds = new Set(
      logs
        .filter((l) => l.date === today && l.completed)
        .map((l) => l.habitId),
    );
    const tasksDoneToday = tasks.filter(
      (t) =>
        t.completed &&
        t.completedAt &&
        dayKey(new Date(t.completedAt)) === today,
    ).length;
    const tasksDueDoneToday = tasks.filter(
      (t) =>
        t.completed &&
        t.completedAt &&
        dayKey(new Date(t.completedAt)) === today,
    ).length;
    const tasksStillDue = tasks.filter(
      (t) => !t.completed && t.dueDate && t.dueDate <= today,
    ).length;
    return {
      habitsDone: active.filter((h) => doneIds.has(h.id!)).length,
      habitsTotal: active.length,
      tasksDone: tasksDoneToday,
      tasksDue: tasksDueDoneToday + tasksStillDue,
    };
  }, [habits, logs, tasks, today]);

  const prompt = useMemo(() => promptForDay(today), [today]);

  async function pickMood(m: (typeof MOODS)[number]) {
    if (moodBusy) return;
    setMoodBusy(true);
    setError("");
    try {
      await db.transaction("rw", db.moods, async () => {
        const existing = await db.moods.where("date").equals(today).first();
        await db.moods.put({
          ...existing,
          date: today,
          score: m.score,
          label: m.label,
          createdAt: existing?.createdAt ?? Date.now(),
        });
      });
    } catch {
      setError("Could not save your mood. Please try again.");
    } finally {
      setMoodBusy(false);
    }
  }

  const reflected = (mood ? 1 : 0) + (reflectionText.trim() ? 1 : 0);
  const rings = [
    {
      label: "Habits",
      value: day.habitsTotal ? day.habitsDone / day.habitsTotal : 0,
      color: "var(--tint-green)",
      detail: day.habitsTotal
        ? `${day.habitsDone}/${day.habitsTotal}`
        : "None yet",
    },
    {
      label: "Tasks",
      value: day.tasksDue
        ? Math.min(1, day.tasksDone / day.tasksDue)
        : day.tasksDone > 0
          ? 1
          : 0,
      color: "var(--tint-blue)",
      detail: day.tasksDue ? `${day.tasksDone}/${day.tasksDue}` : "Nothing due",
    },
    {
      label: "Reflect",
      value: reflected / 2,
      color: "var(--tint-pink)",
      detail: `${reflected}/2`,
    },
  ];

  const selectedSnapshot = useMemo(() => {
    if (!selectedDay) return null;
    const dayMood = moods.find((m) => m.date === selectedDay) ?? null;
    const dayReflection =
      reflections.find((r) => r.date === selectedDay) ?? null;
    const dayEntries = entries.filter(
      (e) =>
        (e.wordCount ?? 0) > 0 && dayKey(new Date(e.createdAt)) === selectedDay,
    );
    return {
      date: selectedDay,
      mood: dayMood,
      reflection: dayReflection,
      entries: dayEntries,
    };
  }, [selectedDay, moods, reflections, entries]);

  const loadFailed = moodsError || reflError;

  return (
    <div className="screen-pad">
      <InlineError>
        {loadFailed
          ? "Could not load your review. Please reopen the app to try again."
          : error || null}
      </InlineError>

      <div className="review-layout">
        <div className="review-main">
          {/* Today at a glance */}
          <section className="review-section card ring-card">
            <ProgressRing rings={rings} size={112} stroke={14} gap={2} />
            <div className="rings-legend">
              {rings.map((ring) => (
                <div key={ring.label}>
                  <span style={{ color: ring.color }}>{ring.label}</span>
                  <strong>{ring.detail}</strong>
                </div>
              ))}
            </div>
          </section>

          {/* Daily reflection */}
          <section className="review-section card p-4">
            <div className="card-heading">
              <Icon as={Notebook} size={18} color="var(--tint)" weight="fill" />
              Today's reflection
            </div>
            <p className="reflection-prompt">{prompt}</p>
            <textarea
              aria-label="Today's reflection"
              value={reflectionText}
              onChange={(e) => {
                dirty.current = true;
                setReflectionText(e.target.value);
                writer.schedule({ date: today, content: e.target.value });
              }}
              onBlur={() => {
                void writer.flush().catch(() => {});
              }}
              placeholder="A few lines, just for you…"
              rows={3}
              className="reflection-input placeholder:text-softink"
            />
            <div className="mt-2 min-h-5 text-right">
              {(dirty.current || status === "error") && (
                <SaveStatus
                  status={status}
                  onRetry={() => {
                    void writer.flush().catch(() => {});
                  }}
                />
              )}
            </div>
          </section>

          {/* Mood */}
          <section className="review-section card p-4">
            <div className="card-heading">
              <Icon as={Smiley} size={18} color="var(--tint)" weight="fill" />
              How are you feeling?
            </div>
            <div className="mt-3 grid grid-cols-5 gap-1">
              {MOODS.map((m) => (
                <button
                  key={m.score}
                  type="button"
                  disabled={moodBusy}
                  onClick={() => pickMood(m)}
                  aria-label={m.label}
                  aria-pressed={mood?.score === m.score}
                  className="mood-option"
                  style={{ "--orb": m.color } as React.CSSProperties}
                >
                  <span className="mood-orb" />
                  <span>{m.label}</span>
                </button>
              ))}
            </div>
          </section>
        </div>

        <div className="review-side">
          {/* 7-day mood chart */}
          <section className="review-section card p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="card-heading">
                <Icon
                  as={ChartBar}
                  size={18}
                  color="var(--tint)"
                  weight="fill"
                />
                Mood · last 7 days
              </div>
              <span className="text-[12px] text-softink">Tap a day</span>
            </div>
            <div className="mood-chart">
              {Array.from({ length: 7 }).map((_, i) => {
                const d = new Date();
                d.setDate(d.getDate() - (6 - i));
                const key = dayKey(d);
                const m = moods.find((x) => x.date === key);
                const info = m ? MOODS[m.score - 1] : null;
                const selected = selectedDay === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`${key}: ${info ? info.label : "No mood recorded"}`}
                    onClick={() =>
                      setSelectedDay((curr) => (curr === key ? null : key))
                    }
                    className={`mood-day-btn ${selected ? "is-selected" : ""}`}
                  >
                    <motion.span
                      aria-hidden="true"
                      className="mood-bar"
                      initial={{ height: 6 }}
                      animate={{ height: m ? `${m.score * 18}%` : 6 }}
                      transition={{
                        type: "spring",
                        stiffness: 140,
                        damping: 18,
                        delay: i * 0.03,
                      }}
                      style={{
                        background: info
                          ? `linear-gradient(180deg, color-mix(in srgb, ${info.color} 70%, white), ${info.color})`
                          : undefined,
                      }}
                    />
                    <span
                      style={
                        i === 6 || selected
                          ? { color: "var(--tint)", fontWeight: 700 }
                          : undefined
                      }
                    >
                      {d.toLocaleDateString(undefined, { weekday: "narrow" })}
                    </span>
                  </button>
                );
              })}
            </div>

            {selectedSnapshot && (
              <div className="timeline-card">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[13px] font-semibold text-softink">
                      {formatDateline(
                        fromDayKey(selectedSnapshot.date).getTime(),
                      )}
                    </p>
                    <p className="text-[15px] font-semibold text-ink">
                      {selectedSnapshot.mood
                        ? `Feeling ${selectedSnapshot.mood.label ?? MOODS[selectedSnapshot.mood.score - 1]?.label}`
                        : "No mood recorded"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedDay(null)}
                    aria-label="Close day detail"
                    className="tap-target flex items-center justify-center"
                  >
                    <Icon as={X} size={16} weight="bold" />
                  </button>
                </div>
                {selectedSnapshot.reflection?.content ? (
                  <p className="mt-2 text-[14px] leading-relaxed text-ink">
                    “{selectedSnapshot.reflection.content}”
                  </p>
                ) : (
                  <p className="mt-2 text-[13px] text-softink">
                    No reflection written on this day.
                  </p>
                )}
                {selectedSnapshot.entries.length > 0 && (
                  <div className="mt-2 border-t border-[var(--hairline)] pt-2">
                    <p className="text-[12px] font-semibold text-softink">
                      Journal entries ({selectedSnapshot.entries.length})
                    </p>
                    <ul className="mt-1 space-y-1">
                      {selectedSnapshot.entries.map((entry) => {
                        const { title } = entryPreview(entry.content);
                        return (
                          <li
                            key={entry.id}
                            className="truncate text-[13px] text-ink"
                          >
                            {title || "Untitled entry"} · {entry.wordCount}{" "}
                            words
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Insights */}
          <h2 className="group-title">Insights</h2>
          <div className="stat-grid">
            <Stat
              icon={Flame}
              color="var(--tint-orange)"
              label="Top current streak"
              value={stats.bestStreak}
              suffix="d"
            />
            <Stat
              icon={PencilLine}
              color="var(--color-terracotta)"
              label="Words this week"
              value={stats.wordsThisWeek}
            />
            <Stat
              icon={BookOpen}
              color="var(--tint-indigo)"
              label="Entries · all time"
              value={stats.totalEntries}
            />
            <Stat
              icon={Heart}
              color="var(--tint-pink)"
              label="Average mood · 7 days"
              value={stats.avgMood}
              suffix="/5"
              decimals
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({
  icon,
  color,
  label,
  value,
  suffix,
  decimals = false,
}: {
  icon: React.ComponentType<IconProps>;
  color: string;
  label: string;
  value: number | null;
  suffix?: string;
  decimals?: boolean;
}) {
  return (
    <div className="stat-tile">
      <Icon as={icon} size={20} color={color} weight="fill" />
      <strong className="mt-1.5">
        {value == null ? (
          "—"
        ) : (
          <AnimatedNumber
            value={value}
            suffix={suffix}
            format={
              decimals
                ? { minimumFractionDigits: 1, maximumFractionDigits: 1 }
                : undefined
            }
          />
        )}
      </strong>
      <span>{label}</span>
    </div>
  );
}

function computeStats(
  entries: Entry[],
  habits: Habit[],
  logs: HabitLog[],
  moods: Mood[],
): {
  bestStreak: number;
  wordsThisWeek: number;
  totalEntries: number;
  avgMood: number | null;
} {
  const weekAgo = Date.now() - 7 * 86400000;
  const byHabit = new Map<number, Set<string>>();
  for (const l of logs) {
    if (!l.completed) continue;
    let s = byHabit.get(l.habitId);
    if (!s) {
      s = new Set<string>();
      byHabit.set(l.habitId, s);
    }
    s.add(l.date);
  }
  const bestStreak = habits
    .filter((h) => !h.archived)
    .reduce(
      (max, h) =>
        Math.max(max, currentStreakFromSet(byHabit.get(h.id!) ?? new Set())),
      0,
    );
  const meaningful = entries.filter((e) => (e.wordCount ?? 0) > 0);
  const wordsThisWeek = meaningful
    .filter((e) => e.createdAt >= weekAgo)
    .reduce((sum, e) => sum + (e.wordCount ?? 0), 0);
  const scored = moods.filter(
    (m) =>
      m.score >= 1 &&
      m.score <= 5 &&
      m.date >= dayKey(new Date(weekAgo)) &&
      m.date <= dayKey(),
  );
  const avgMood = scored.length
    ? scored.reduce((s, m) => s + m.score, 0) / scored.length
    : null;
  return {
    bestStreak,
    wordsThisWeek,
    totalEntries: meaningful.length,
    avgMood,
  };
}
