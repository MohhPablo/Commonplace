import { db, type BackupData } from "./db";
import { dayKey, formatDateline, fromDayKey } from "./date";
import { flushPendingSaves } from "./autosave";
import { entryToMarkdown } from "./entryText";

type Row = Record<string, unknown>;
const fail = (): never => {
  throw new Error("This backup contains invalid or incomplete data.");
};
const record = (value: unknown): Row =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : fail();
const number = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fail();
const integer = (value: unknown): number =>
  Number.isSafeInteger(number(value)) ? (value as number) : fail();
const id = (value: unknown): number =>
  integer(value) > 0 ? (value as number) : fail();
const text = (value: unknown): string =>
  typeof value === "string" ? value : fail();
const bool = (value: unknown): boolean =>
  typeof value === "boolean" ? value : fail();
const nullableTime = (value: unknown): number | null =>
  value === null ? null : number(value);
const date = (value: unknown): string => {
  const key = text(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) && dayKey(fromDayKey(key)) === key
    ? key
    : fail();
};

/** Copy supported editor structure only; never carry arbitrary DOM attributes. */
function documentNode(value: unknown, depth = 0): Row {
  if (depth > 64) fail();
  const node = record(value);
  const type = text(node.type);
  if (
    ![
      "doc",
      "paragraph",
      "text",
      "heading",
      "bulletList",
      "orderedList",
      "listItem",
      "blockquote",
      "horizontalRule",
      "hardBreak",
      "codeBlock",
    ].includes(type)
  )
    fail();
  const result: Row = { type };
  if (type === "text") result.text = text(node.text);
  if (node.content !== undefined) {
    if (!Array.isArray(node.content)) return fail();
    result.content = node.content.map((child) =>
      documentNode(child, depth + 1),
    );
  }
  if (node.marks !== undefined) {
    if (!Array.isArray(node.marks)) return fail();
    result.marks = node.marks.map((mark) => {
      const kind = text(record(mark).type);
      if (!["bold", "italic", "strike", "code"].includes(kind)) fail();
      return { type: kind };
    });
  }
  if (node.attrs !== undefined) {
    const attrs = record(node.attrs);
    if (type === "heading") {
      if (![1, 2, 3, 4, 5, 6].includes(integer(attrs.level))) fail();
      result.attrs = { level: attrs.level };
    } else if (type === "orderedList")
      result.attrs = { start: id(attrs.start ?? 1) };
    else if (type === "codeBlock")
      result.attrs = {
        language: attrs.language == null ? null : text(attrs.language),
      };
  }
  return result;
}

export function validateBackup(value: unknown): BackupData {
  const input = record(value);
  if (input.version !== 1)
    throw new Error("This backup version is not supported.");
  function rows<T>(
    name: string,
    parse: (row: Row) => T,
    optional = false,
  ): T[] {
    const values = input[name] ?? (optional ? [] : fail());
    if (!Array.isArray(values)) return fail();
    const ids = new Set<number>();
    return values.map((item: unknown) => {
      const row = record(item);
      const key = id(row.id);
      if (ids.has(key)) fail();
      ids.add(key);
      return parse(row);
    });
  }
  const entries = rows("entries", (r) => {
    const content = r.content === "" ? "" : documentNode(r.content);
    if (content !== "" && content.type !== "doc") fail();
    let tags: string[] | undefined;
    if (r.tags !== undefined) {
      const rawTags: unknown = r.tags;
      if (!Array.isArray(rawTags)) return fail();
      tags = [
        ...new Set(
          rawTags
            .map((t: unknown) => text(t).trim().slice(0, 32))
            .filter((t) => t.length > 0),
        ),
      ];
    }
    return {
      id: id(r.id),
      createdAt: number(r.createdAt),
      updatedAt: number(r.updatedAt),
      wordCount: integer(r.wordCount),
      content,
      ...(r.pinned === undefined ? {} : { pinned: bool(r.pinned) }),
      ...(tags === undefined ? {} : { tags }),
    };
  });
  const tasks = rows("tasks", (r) => {
    let recurrence: "daily" | "weekly" | "monthly" | null | undefined;
    if (r.recurrence !== undefined) {
      const rec: unknown = r.recurrence;
      if (
        rec !== null &&
        rec !== "daily" &&
        rec !== "weekly" &&
        rec !== "monthly"
      )
        return fail();
      recurrence = rec;
    }
    return {
      id: id(r.id),
      text: text(r.text),
      dueDate: r.dueDate === null ? null : date(r.dueDate),
      ...(recurrence === undefined ? {} : { recurrence }),
      completed: bool(r.completed),
      completedAt: nullableTime(r.completedAt),
      createdAt: number(r.createdAt),
    };
  });
  const priorities = rows("priorities", (r) => {
    if (r.list !== "needs" && r.list !== "wants") fail();
    return {
      id: id(r.id),
      list: r.list as "needs" | "wants",
      text: text(r.text),
      order: integer(r.order),
      fulfilled: bool(r.fulfilled),
      fulfilledAt: nullableTime(r.fulfilledAt),
      createdAt: number(r.createdAt),
    };
  });
  const habits = rows("habits", (r) => ({
    id: id(r.id),
    name: text(r.name),
    createdAt: number(r.createdAt),
    archived: bool(r.archived),
  }));
  const habitIds = new Set(habits.map((h) => h.id));
  const habitLogs = rows("habitLogs", (r) => {
    if (!habitIds.has(id(r.habitId))) fail();
    return {
      id: id(r.id),
      habitId: id(r.habitId),
      date: date(r.date),
      completed: bool(r.completed),
    };
  });
  const moods = rows(
    "moods",
    (r) => {
      const score = integer(r.score);
      if (score < 1 || score > 5) fail();
      return {
        id: id(r.id),
        date: date(r.date),
        score,
        ...(r.label == null ? {} : { label: text(r.label) }),
        createdAt: number(r.createdAt),
      };
    },
    true,
  );
  const reflections = rows(
    "reflections",
    (r) => ({
      id: id(r.id),
      date: date(r.date),
      content: text(r.content),
      createdAt: number(r.createdAt),
    }),
    true,
  );
  // Older backups may predate the unique daily indexes. Last record wins.
  const unique = <T>(items: T[], key: (item: T) => string): T[] => [
    ...new Map(items.map((item) => [key(item), item])).values(),
  ];
  return {
    version: 1,
    exportedAt: number(input.exportedAt),
    entries,
    tasks,
    priorities,
    habits,
    habitLogs: unique(habitLogs, (r) => `${r.habitId}:${r.date}`),
    moods: unique(moods, (r) => r.date),
    reflections: unique(reflections, (r) => r.date),
  };
}

/** Build a single timestamped JSON snapshot of all on-device data. */
export async function exportData(): Promise<BackupData> {
  await flushPendingSaves();
  return db.transaction(
    "r",
    [
      db.entries,
      db.tasks,
      db.priorities,
      db.habits,
      db.habitLogs,
      db.moods,
      db.reflections,
    ],
    async () => {
      const [
        entries,
        tasks,
        priorities,
        habits,
        habitLogs,
        moods,
        reflections,
      ] = await Promise.all([
        db.entries.toArray(),
        db.tasks.toArray(),
        db.priorities.toArray(),
        db.habits.toArray(),
        db.habitLogs.toArray(),
        db.moods.toArray(),
        db.reflections.toArray(),
      ]);
      return {
        version: 1,
        exportedAt: Date.now(),
        entries,
        tasks,
        priorities,
        habits,
        habitLogs,
        moods,
        reflections,
      };
    },
  );
}

export interface EncryptedBackupEnvelope {
  encrypted: true;
  version: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function deriveBackupKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export function isEncryptedBackup(
  value: unknown,
): value is EncryptedBackupEnvelope {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.encrypted === true &&
    v.version === 1 &&
    typeof v.salt === "string" &&
    typeof v.iv === "string" &&
    typeof v.ciphertext === "string"
  );
}

export async function encryptBackup(
  data: BackupData,
  passphrase: string,
): Promise<EncryptedBackupEnvelope> {
  if (!passphrase) throw new Error("Enter a passphrase to encrypt this backup.");
  const iterations = 150_000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(passphrase, salt, iterations);
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    encoded,
  );
  return {
    encrypted: true,
    version: 1,
    kdf: "PBKDF2-SHA256",
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptBackup(
  envelope: EncryptedBackupEnvelope,
  passphrase: string,
): Promise<BackupData> {
  const iterations =
    typeof envelope.iterations === "number" && envelope.iterations >= 10_000
      ? envelope.iterations
      : 150_000;
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const ciphertext = fromBase64(envelope.ciphertext);
  const key = await deriveBackupKey(passphrase, salt, iterations);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    const parsed = JSON.parse(new TextDecoder().decode(plain));
    return validateBackup(parsed);
  } catch {
    throw new Error("Incorrect passphrase or corrupted backup.");
  }
}

/** Trigger a browser download of the backup as a JSON file. */
export function downloadBackup(
  data: BackupData | EncryptedBackupEnvelope,
): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const stamp = dayKey(
    "exportedAt" in data ? new Date(data.exportedAt) : new Date(),
  );
  const suffix = "encrypted" in data ? "-encrypted" : "";
  const a = document.createElement("a");
  a.href = url;
  a.download = `commonplace-backup${suffix}-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Export journal entries and daily reflections as a single readable Markdown file. */
export async function exportMarkdownArchive(): Promise<string> {
  const data = await exportData();
  const lines: string[] = [
    "# Commonplace",
    "",
    `Exported on ${formatDateline(data.exportedAt)}`,
    "",
  ];
  const entries = [...data.entries].sort((a, b) => b.createdAt - a.createdAt);
  if (entries.length) {
    lines.push("## Journal Entries", "");
    for (const entry of entries) {
      const md = entryToMarkdown(entry.content);
      if (!md && !entry.tags?.length) continue;
      const metaParts = [formatDateline(entry.createdAt)];
      if (entry.pinned) metaParts.push("Pinned");
      if (entry.tags?.length)
        metaParts.push(entry.tags.map((t) => `#${t}`).join(" "));
      lines.push(`### ${metaParts.join(" · ")}`, "", md, "", "---", "");
    }
  }
  const reflections = [...data.reflections].sort((a, b) =>
    b.date.localeCompare(a.date),
  );
  const moodMap = new Map(data.moods.map((m) => [m.date, m]));
  if (reflections.length || data.moods.length) {
    lines.push("## Daily Reflections", "");
    const dates = new Set([
      ...reflections.map((r) => r.date),
      ...data.moods.map((m) => m.date),
    ]);
    for (const d of [...dates].sort((a, b) => b.localeCompare(a))) {
      const r = reflections.find((item) => item.date === d);
      const m = moodMap.get(d);
      const heading = m ? `${d} · Mood: ${m.label ?? m.score}` : d;
      lines.push(`### ${heading}`, "");
      if (r?.content.trim()) lines.push(r.content.trim(), "");
    }
  }
  return lines.join("\n").trim() + "\n";
}

export function downloadTextFile(filename: string, textContent: string): void {
  const blob = new Blob([textContent], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Replace all local data with the contents of an imported backup. */
export async function importData(value: unknown): Promise<void> {
  const data = validateBackup(value);
  await flushPendingSaves();
  await db.transaction(
    "rw",
    [
      db.entries,
      db.tasks,
      db.priorities,
      db.habits,
      db.habitLogs,
      db.moods,
      db.reflections,
    ],
    async () => {
      await Promise.all([
        db.entries.clear(),
        db.tasks.clear(),
        db.priorities.clear(),
        db.habits.clear(),
        db.habitLogs.clear(),
        db.moods.clear(),
        db.reflections.clear(),
      ]);
      await Promise.all([
        db.entries.bulkAdd(data.entries),
        db.tasks.bulkAdd(data.tasks),
        db.priorities.bulkAdd(data.priorities),
        db.habits.bulkAdd(data.habits),
        db.habitLogs.bulkAdd(data.habitLogs),
        db.moods.bulkAdd(data.moods ?? []),
        db.reflections.bulkAdd(data.reflections ?? []),
      ]);
    },
  );
}
