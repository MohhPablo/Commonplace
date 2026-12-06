import { useId, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { db, type Task, type TaskRecurrence } from "../../lib/db";
import { Checkbox } from "../../components/Checkbox";
import { EmptyState } from "../../components/EmptyState";
import { Icon } from "../../components/Icon";
import {
  ListChecks,
  Trash,
  DotsThree,
  CaretDown,
  CalendarBlank,
  CalendarDots,
  Tray,
  Check,
  Repeat,
  type IconProps,
} from "@phosphor-icons/react";
import type { ComponentType } from "react";
import { dayKey, formatShort, fromDayKey } from "../../lib/date";
import { useToday } from "../../lib/useToday";
import { useSwipeToDelete } from "../../lib/useSwipeToDelete";
import { useUndo } from "../../lib/useUndo";
import { useQuery } from "../../lib/useQuery";
import { useAction } from "../../lib/useAction";
import { InlineError } from "../../components/InlineError";
import { UndoSnackbar } from "../../components/UndoSnackbar";
import { FAB } from "../../components/FAB";
import { BottomSheet } from "../../components/BottomSheet";
import { AnimatedNumber } from "../../components/AnimatedNumber";

const loadTasks = () => db.tasks.orderBy("createdAt").toArray();

type Filter = "today" | "scheduled" | "all" | "completed";
const SMART_LISTS: {
  key: Filter;
  label: string;
  icon: ComponentType<IconProps>;
  tile: string;
}[] = [
  {
    key: "today",
    label: "Today",
    icon: CalendarBlank,
    tile: "var(--tint-blue)",
  },
  {
    key: "scheduled",
    label: "Scheduled",
    icon: CalendarDots,
    tile: "var(--tint-red)",
  },
  { key: "all", label: "All", icon: Tray, tile: "var(--all-tile)" },
  {
    key: "completed",
    label: "Completed",
    icon: Check,
    tile: "var(--tint-gray)",
  },
];

const RECURRENCE_OPTIONS: { value: TaskRecurrence; label: string }[] = [
  { value: null, label: "Never" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];

function addDays(baseKey: string, days: number): string {
  const d = fromDayKey(baseKey);
  d.setDate(d.getDate() + days);
  return dayKey(d);
}

function nextDueDate(
  baseKey: string,
  recurrence: Exclude<TaskRecurrence, null>,
): string {
  const d = fromDayKey(baseKey);
  if (recurrence === "daily") {
    d.setDate(d.getDate() + 1);
  } else if (recurrence === "weekly") {
    d.setDate(d.getDate() + 7);
  } else {
    const targetDay = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + 1);
    const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(targetDay, maxDay));
  }
  return dayKey(d);
}

export function Tasks() {
  const { value: tasks, error: loadError, loading } = useQuery(loadTasks, []);
  const [text, setText] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [recurrence, setRecurrence] = useState<TaskRecurrence>(null);
  const [editing, setEditing] = useState<Task | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [sheetOpen, setSheetOpen] = useState(false);
  const { pending, arm, undo, dismiss } = useUndo(() => {});
  const action = useAction();
  const today = useToday();
  const formId = useId();
  const drafts = useRef(
    new Map<
      string,
      { text: string; dueDate: string; recurrence: TaskRecurrence }
    >(),
  );
  const draftKey = (task: Task | null) => (task ? String(task.id) : "new");

  function closeSheet() {
    if (action.busy) return;
    drafts.current.set(draftKey(editing), { text, dueDate, recurrence });
    setSheetOpen(false);
  }

  function openEditor(task: Task | null) {
    setEditing(task);
    const draft = drafts.current.get(draftKey(task));
    setText(draft?.text ?? task?.text ?? "");
    setDueDate(draft?.dueDate ?? task?.dueDate ?? "");
    setRecurrence(draft?.recurrence ?? task?.recurrence ?? null);
    action.setError("");
    setSheetOpen(true);
  }

  async function save() {
    const value = text.trim();
    if (!value) return;
    await action.run(async () => {
      if (editing)
        await db.tasks.update(editing.id!, {
          text: value,
          dueDate: dueDate || null,
          recurrence,
        });
      else
        await db.tasks.add({
          text: value,
          dueDate: dueDate || null,
          recurrence,
          completed: false,
          completedAt: null,
          createdAt: Date.now(),
        });
      drafts.current.delete(draftKey(editing));
      setSheetOpen(false);
    });
  }

  async function toggle(task: Task) {
    await action.run(() =>
      db.transaction("rw", db.tasks, async () => {
        const current = await db.tasks.get(task.id!);
        if (!current) return;
        const completing = !current.completed;
        await db.tasks.update(task.id!, {
          completed: completing,
          completedAt: completing ? Date.now() : null,
        });
        if (completing && current.recurrence) {
          const base =
            current.dueDate && current.dueDate >= today
              ? current.dueDate
              : today;
          await db.tasks.add({
            text: current.text,
            dueDate: nextDueDate(base, current.recurrence),
            recurrence: current.recurrence,
            completed: false,
            completedAt: null,
            createdAt: Date.now(),
          });
        }
      }),
    );
  }

  async function remove(task: Task) {
    await action.run(async () => {
      await db.tasks.delete(task.id!);
      drafts.current.delete(draftKey(task));
      setSheetOpen(false);
      arm("Task deleted", () => db.tasks.add(task));
    });
  }

  async function clearCompleted() {
    if (!done.length) return;
    const snapshot = [...done];
    await action.run(async () => {
      await db.tasks.bulkDelete(snapshot.map((t) => t.id!));
      arm(
        snapshot.length === 1
          ? "1 completed task cleared"
          : `${snapshot.length} completed tasks cleared`,
        () => db.tasks.bulkAdd(snapshot),
      );
    });
  }

  const open = tasks
    .filter((task) => !task.completed)
    .sort(
      (a, b) =>
        (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
        a.createdAt - b.createdAt,
    );
  const done = tasks
    .filter((task) => task.completed)
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
  const dueBy = (task: Task) => task.dueDate !== null && task.dueDate <= today;
  const counts: Record<Filter, number> = {
    today: open.filter(dueBy).length,
    scheduled: open.filter((task) => task.dueDate).length,
    all: open.length,
    completed: done.length,
  };
  const sections: { title: string; color?: string; tasks: Task[] }[] =
    filter === "completed"
      ? [{ title: "Completed", tasks: done }]
      : filter === "today"
        ? [
            {
              title: "Overdue",
              color: "var(--color-rust)",
              tasks: open.filter((t) => t.dueDate! < today && dueBy(t)),
            },
            {
              title: "Today",
              color: "var(--tint)",
              tasks: open.filter((t) => t.dueDate === today),
            },
          ]
        : [
            {
              title: "Overdue",
              color: "var(--color-rust)",
              tasks: open.filter(
                (t) => t.dueDate !== null && t.dueDate < today,
              ),
            },
            {
              title: "Today",
              color: "var(--tint)",
              tasks: open.filter((t) => t.dueDate === today),
            },
            {
              title: "Upcoming",
              tasks: open.filter(
                (t) => t.dueDate !== null && t.dueDate > today,
              ),
            },
            ...(filter === "all"
              ? [
                  {
                    title: open.some((t) => t.dueDate) ? "Anytime" : "To do",
                    tasks: open.filter((t) => !t.dueDate),
                  },
                ]
              : []),
          ];
  const visible = sections.filter((section) => section.tasks.length);
  const rowProps = {
    today,
    disabled: action.busy,
    onToggle: toggle,
    onEdit: openEditor,
    onDelete: remove,
  };

  const quickDates = [
    { label: "Today", value: today },
    { label: "Tomorrow", value: addDays(today, 1) },
    { label: "Next Week", value: addDays(today, 7) },
  ];

  return (
    <div className="screen-pad">
      <FAB onPress={() => openEditor(null)} label="Add a task" />
      <InlineError>
        {loadError
          ? "Could not load tasks. Please reopen the app to try again."
          : !sheetOpen
            ? action.error
            : null}
      </InlineError>
      {!loading && !loadError && !tasks.length ? (
        <EmptyState
          icon={ListChecks}
          title="Make room for today"
          message="Add what needs doing. Small tasks count too."
          action={
            <button
              type="button"
              onClick={() => openEditor(null)}
              className="native-primary press"
            >
              Add your first task
            </button>
          }
        />
      ) : (
        <div className="tasks-layout">
          <div className="smart-lists">
            {SMART_LISTS.map((list) => (
              <button
                key={list.key}
                type="button"
                aria-pressed={filter === list.key}
                onClick={() => {
                  setFilter(list.key);
                  setShowDone(false);
                }}
                className="smart-list press"
                style={{ "--tile": list.tile } as React.CSSProperties}
              >
                <span className="smart-icon">
                  <Icon
                    as={list.icon}
                    size={18}
                    color="currentColor"
                    weight="fill"
                  />
                </span>
                <strong>
                  <AnimatedNumber value={counts[list.key]} />
                </strong>
                <span>{list.label}</span>
              </button>
            ))}
          </div>
          <div className="tasks-feed">
            {visible.map((section) => (
              <section key={section.title}>
                <div
                  className="list-section-title"
                  style={{ "--heading": section.color } as React.CSSProperties}
                >
                  <h2>{section.title}</h2>
                  <div className="flex items-center gap-3">
                    {filter === "completed" &&
                      section.title === "Completed" &&
                      done.length > 0 && (
                        <button
                          type="button"
                          disabled={action.busy}
                          onClick={clearCompleted}
                          className="section-action"
                        >
                          Clear completed
                        </button>
                      )}
                    <span>{section.tasks.length}</span>
                  </div>
                </div>
                <ul className="grouped-list row-divided">
                  <AnimatePresence initial={false}>
                    {section.tasks.map((task) => (
                      <TaskRow key={task.id} task={task} {...rowProps} />
                    ))}
                  </AnimatePresence>
                </ul>
              </section>
            ))}
            {!visible.length && (
              <p
                role="status"
                className="py-12 text-center text-[15px] text-softink"
              >
                {filter === "completed"
                  ? "Nothing completed yet."
                  : "Nothing here. Enjoy the space."}
              </p>
            )}
            {filter === "all" && done.length > 0 && (
              <section>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDone((value) => !value)}
                    aria-expanded={showDone}
                    className="disclosure"
                  >
                    Completed ({done.length})
                    <Icon
                      as={CaretDown}
                      size={16}
                      weight="bold"
                      className="transition-transform"
                      style={{
                        transform: showDone ? "rotate(180deg)" : "none",
                      }}
                    />
                  </button>
                  {showDone && (
                    <button
                      type="button"
                      disabled={action.busy}
                      onClick={clearCompleted}
                      className="section-action"
                    >
                      Clear completed
                    </button>
                  )}
                </div>
                {showDone && (
                  <ul className="grouped-list row-divided">
                    {done.map((task) => (
                      <TaskRow key={task.id} task={task} {...rowProps} />
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        </div>
      )}
      <BottomSheet
        open={sheetOpen}
        onClose={closeSheet}
        title={editing ? "Edit task" : "New task"}
        action={
          <button
            type="submit"
            form={formId}
            disabled={action.busy || !text.trim()}
            className="sheet-action"
          >
            {action.busy ? "Saving…" : editing ? "Save changes" : "Add task"}
          </button>
        }
      >
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <InlineError>{action.error}</InlineError>
          <label className="form-section">
            Task
            <input
              autoFocus
              required
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="What needs doing?"
              className="form-field"
            />
          </label>
          <div className="form-section">
            <span>Due date · optional</span>
            <div className="date-chips" role="group" aria-label="Quick dates">
              {quickDates.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  aria-pressed={dueDate === chip.value}
                  onClick={() =>
                    setDueDate((curr) =>
                      curr === chip.value ? "" : chip.value,
                    )
                  }
                  className={`date-chip ${dueDate === chip.value ? "is-active" : ""}`}
                >
                  {chip.label}
                </button>
              ))}
              {dueDate && (
                <button
                  type="button"
                  onClick={() => setDueDate("")}
                  className="date-chip"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="date-input-wrap">
              {!dueDate && (
                <span className="date-input-placeholder" aria-hidden="true">
                  Choose date…
                </span>
              )}
              <input
                aria-label="Due date · optional"
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                className="form-field"
              />
            </div>
          </div>
          <div className="form-section">
            <span>Repeat</span>
            <div
              className="date-chips"
              role="group"
              aria-label="Repeat schedule"
            >
              {RECURRENCE_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  aria-pressed={recurrence === opt.value}
                  onClick={() => setRecurrence(opt.value)}
                  className={`date-chip ${recurrence === opt.value ? "is-active" : ""}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          {editing && (
            <button
              type="button"
              disabled={action.busy}
              onClick={() => remove(editing)}
              className="destructive-row press"
            >
              <Icon as={Trash} size={18} color="currentColor" />
              Delete task
            </button>
          )}
        </form>
      </BottomSheet>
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

function TaskRow({
  task,
  today,
  disabled,
  onToggle,
  onEdit,
  onDelete,
}: {
  task: Task;
  today: string;
  disabled: boolean;
  onToggle: (task: Task) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
}) {
  const swipe = useSwipeToDelete(() => onDelete(task));
  const overdue =
    task.dueDate !== null && task.dueDate < today && !task.completed;
  const due =
    task.dueDate === today
      ? "Today"
      : task.dueDate
        ? `${overdue ? "Overdue · " : ""}${formatShort(fromDayKey(task.dueDate).getTime())}`
        : null;
  return (
    <motion.li
      layout
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.22, ease: [0.3, 0.7, 0.4, 1] }}
      className="relative overflow-hidden"
    >
      {/* Rows are frosted glass, so the delete action appears only mid-swipe. */}
      <div
        aria-hidden="true"
        className="absolute inset-y-0 right-0 flex w-[88px] items-center justify-center bg-rust transition-opacity"
        style={{ opacity: swipe.x < 0 ? 1 : 0 }}
      >
        <Icon as={Trash} size={22} color="#fff" weight="fill" />
      </div>
      <motion.div
        {...swipe.handlers}
        animate={{ x: swipe.x }}
        style={{ touchAction: "pan-y" }}
        className="task-row"
        onClickCapture={(event) => {
          if (swipe.consumeClick()) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <Checkbox
          checked={task.completed}
          disabled={disabled}
          onChange={() => onToggle(task)}
          label={`Mark "${task.text}" ${task.completed ? "incomplete" : "done"}`}
        />
        <button
          type="button"
          onClick={() => onEdit(task)}
          className="min-w-0 flex-1 py-2 text-left"
        >
          <span
            className={`block break-words text-[17px] leading-snug transition-colors ${task.completed ? "text-softink line-through" : "text-ink"}`}
          >
            {task.text}
          </span>
          {(due || task.recurrence) && (
            <span
              className="task-due"
              style={overdue ? { color: "var(--color-rust)" } : undefined}
            >
              {due && (
                <>
                  <Icon
                    as={CalendarBlank}
                    size={13}
                    color="currentColor"
                    weight="bold"
                  />
                  <span>{due}</span>
                </>
              )}
              {due && task.recurrence && <span aria-hidden="true">·</span>}
              {task.recurrence && (
                <>
                  <Icon
                    as={Repeat}
                    size={13}
                    color="currentColor"
                    weight="bold"
                  />
                  <span className="capitalize">{task.recurrence}</span>
                </>
              )}
            </span>
          )}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onEdit(task)}
          aria-label={`Options for ${task.text}`}
          className="tap-target flex shrink-0 items-center justify-center"
        >
          <Icon as={DotsThree} size={22} weight="bold" />
        </button>
      </motion.div>
    </motion.li>
  );
}
