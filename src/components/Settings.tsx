import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Icon } from "./Icon";
import {
  Bell,
  BellRinging,
  DownloadSimple,
  UploadSimple,
  Lock,
  LockKey,
  ShieldCheck,
  TextAa,
  Check,
  CaretUpDown,
  BellSlash,
  CaretRight,
  Password,
  FileText,
  Trash,
  type IconProps,
} from "@phosphor-icons/react";
import type { ComponentType, CSSProperties } from "react";
import {
  isPasswordSet,
  setPassword,
  clearPassword,
  verifyPassword,
  resetAllData,
} from "../lib/auth";
import {
  requestReminderPermission,
  showForegroundReminder,
  saveReminderTime,
} from "../lib/notifications";
import {
  getReminderTime,
  getWritingSize,
  setWritingSize,
  applyWritingSize,
  type WritingSize,
  getTheme,
  setTheme,
  applyTheme,
  type ReminderTime,
  type Theme,
} from "../lib/settings";
import {
  exportData,
  downloadBackup,
  importData,
  validateBackup,
  isEncryptedBackup,
  encryptBackup,
  decryptBackup,
  exportMarkdownArchive,
  downloadTextFile,
  type EncryptedBackupEnvelope,
} from "../lib/backup";
import { dayKey } from "../lib/date";
import { BottomSheet } from "./BottomSheet";
import { PinPad } from "./PinPad";
import type { BackupData } from "../lib/db";
import { AppUpdate } from "./AppUpdate";
import { InlineError } from "./InlineError";

interface SettingsProps {
  open: boolean;
  onClose: () => void;
  onPasswordChanged: () => void;
  onDataRestored?: () => void;
  onResetAll?: () => void;
}

type PinMode =
  | "idle"
  | "create"
  | "createConfirm"
  | "current"
  | "next"
  | "nextConfirm"
  | "verifyRemove";

export function Settings({
  open,
  onClose,
  onPasswordChanged,
  onDataRestored,
  onResetAll,
}: SettingsProps) {
  const [hasPassword, setHasPassword] = useState(false);
  const [pinMode, setPinMode] = useState<PinMode>("idle");
  const [pinDraft, setPinDraft] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pendingBackup, setPendingBackup] = useState<BackupData | null>(null);
  const [pendingEncrypted, setPendingEncrypted] =
    useState<EncryptedBackupEnvelope | null>(null);
  const [decryptPassphrase, setDecryptPassphrase] = useState("");
  const [encryptOpen, setEncryptOpen] = useState(false);
  const [encryptPassphrase, setEncryptPassphrase] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [error, setError] = useState("");
  const [notificationMsg, setNotificationMsg] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const [reminderTime, setReminderTimeState] = useState<ReminderTime>(null);
  const [theme, setThemeState] = useState<Theme>("system");
  const [writingSize, setWritingSizeState] = useState<WritingSize>("default");
  const fileRef = useRef<HTMLInputElement>(null);
  // Bumped to remount PinPad and clear its digits between steps / wrong pins.
  const [pinKey, setPinKey] = useState(0);

  useEffect(() => {
    if (!open) return;
    setPwMsg("");
    setPendingBackup(null);
    setPendingEncrypted(null);
    setDecryptPassphrase("");
    setEncryptOpen(false);
    setEncryptPassphrase("");
    setConfirmReset(false);
    setError("");
    setImportMsg("");
    setPinDraft("");
    setPinMode("idle");
    void isPasswordSet()
      .then(setHasPassword)
      .catch(() => setError("Could not read passcode settings."));
    void getReminderTime()
      .then(setReminderTimeState)
      .catch(() => setError("Could not read reminders."));
    void getWritingSize()
      .then(setWritingSizeState)
      .catch(() => setError("Could not read writing preferences."));
    void getTheme()
      .then(setThemeState)
      .catch(() => setError("Could not read appearance settings."));
  }, [open]);

  function resetPin() {
    setPinDraft("");
    setPinKey((k) => k + 1);
  }

  function failPin(msg: string) {
    setPinDraft("");
    setPinKey((k) => k + 1);
    setPwMsg(msg);
  }

  function startSet() {
    setPwMsg("");
    setPinMode("create");
    resetPin();
  }

  function startChange() {
    setPwMsg("");
    setPinMode("current");
    resetPin();
  }

  function startRemove() {
    setPwMsg("");
    setPinMode("verifyRemove");
    resetPin();
  }

  async function onPin(pin: string) {
    setPwBusy(true);
    try {
      switch (pinMode) {
        case "create":
          setPinDraft(pin);
          setPinMode("createConfirm");
          setPinKey((k) => k + 1);
          return;
        case "createConfirm": {
          if (pin !== pinDraft) {
            failPin("PINs don't match. Try again.");
            setPinMode("create");
            return;
          }
          await setPassword(pin);
          setHasPassword(true);
          setPinMode("idle");
          setPwMsg("Passcode saved.");
          onPasswordChanged();
          return;
        }
        case "current": {
          if (!(await verifyPassword(pin))) {
            failPin("Current passcode is incorrect.");
            return;
          }
          setPinMode("next");
          resetPin();
          return;
        }
        case "next":
          setPinDraft(pin);
          setPinMode("nextConfirm");
          setPinKey((k) => k + 1);
          return;
        case "nextConfirm": {
          if (pin !== pinDraft) {
            failPin("PINs don't match. Try again.");
            setPinMode("next");
            return;
          }
          await setPassword(pin);
          setHasPassword(true);
          setPinMode("idle");
          setPwMsg("Passcode saved.");
          onPasswordChanged();
          return;
        }
        case "verifyRemove": {
          if (!(await verifyPassword(pin))) {
            failPin("Current passcode is incorrect.");
            return;
          }
          await clearPassword();
          setHasPassword(false);
          setPinMode("idle");
          setPwMsg("Passcode removed.");
          onPasswordChanged();
          return;
        }
      }
    } catch {
      failPin("Could not save the passcode. Please try again.");
      setPinMode("idle");
    } finally {
      setPwBusy(false);
    }
  }

  async function testNotification() {
    const perm = await requestReminderPermission();
    const shown =
      perm === "granted" &&
      showForegroundReminder("Commonplace", "This is a test reminder.");
    setNotificationMsg(
      shown
        ? "Test notification sent."
        : "System notifications are unavailable here. Your reminder will still appear while Commonplace is open.",
    );
  }

  async function onTimeChange(e: React.ChangeEvent<HTMLInputElement>) {
    const value = e.target.value || null;
    try {
      await saveReminderTime(value);
      setReminderTimeState(value);
    } catch {
      setError("Could not save the reminder time.");
    }
  }

  async function onThemeChange(t: Theme) {
    try {
      await setTheme(t);
      setThemeState(t);
    } catch {
      setError("Could not save your theme. Please try again.");
    }
  }

  async function doExport() {
    setBackupBusy(true);
    setError("");
    try {
      downloadBackup(await exportData());
      setImportMsg("Backup downloaded. Keep it somewhere safe.");
    } catch {
      setError("Could not export your data. Please try again.");
    } finally {
      setBackupBusy(false);
    }
  }

  async function doEncryptedExport() {
    const pass = encryptPassphrase.trim();
    if (pass.length < 6) {
      setError("Use a passphrase with at least 6 characters.");
      return;
    }
    setBackupBusy(true);
    setError("");
    try {
      const envelope = await encryptBackup(await exportData(), pass);
      downloadBackup(envelope);
      setEncryptPassphrase("");
      setEncryptOpen(false);
      setImportMsg(
        "Encrypted backup downloaded. Keep your passphrase somewhere safe.",
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not encrypt your backup.",
      );
    } finally {
      setBackupBusy(false);
    }
  }

  async function doMarkdownExport() {
    setBackupBusy(true);
    setError("");
    try {
      const md = await exportMarkdownArchive();
      downloadTextFile(`commonplace-archive-${dayKey()}.md`, md);
      setImportMsg("Markdown archive downloaded.");
    } catch {
      setError("Could not export your writing as Markdown.");
    } finally {
      setBackupBusy(false);
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportMsg("");
    setError("");
    setPendingBackup(null);
    setPendingEncrypted(null);
    setDecryptPassphrase("");
    try {
      if (file.size > 25 * 1024 * 1024)
        throw new Error("Choose a backup smaller than 25 MB.");
      const parsed = JSON.parse(await file.text());
      if (isEncryptedBackup(parsed)) {
        setPendingEncrypted(parsed);
      } else {
        setPendingBackup(validateBackup(parsed));
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not read that backup.",
      );
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function unlockEncryptedBackup() {
    if (!pendingEncrypted || !decryptPassphrase.trim()) return;
    setBackupBusy(true);
    setError("");
    try {
      const decrypted = await decryptBackup(
        pendingEncrypted,
        decryptPassphrase.trim(),
      );
      setPendingEncrypted(null);
      setDecryptPassphrase("");
      setPendingBackup(decrypted);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Incorrect passphrase or corrupted backup.",
      );
    } finally {
      setBackupBusy(false);
    }
  }

  async function restoreBackup() {
    if (!pendingBackup || backupBusy) return;
    setBackupBusy(true);
    try {
      await importData(pendingBackup);
      setPendingBackup(null);
      setImportMsg("Backup restored.");
      onDataRestored?.();
    } catch {
      setError("Could not restore this backup. Your existing data was kept.");
    } finally {
      setBackupBusy(false);
    }
  }

  async function eraseAll() {
    setBackupBusy(true);
    setError("");
    try {
      await resetAllData();
      applyTheme("system");
      applyWritingSize("default");
      setThemeState("system");
      setWritingSizeState("default");
      setHasPassword(false);
      setReminderTimeState(null);
      setConfirmReset(false);
      onResetAll?.();
    } catch {
      setError("Could not reset device storage. Please try again.");
    } finally {
      setBackupBusy(false);
    }
  }

  const pinTitle: Record<PinMode, string> = {
    idle: "",
    create: "Set Passcode",
    createConfirm: "Set Passcode",
    current: "Change Passcode",
    next: "Change Passcode",
    nextConfirm: "Change Passcode",
    verifyRemove: "Turn Off Passcode",
  };
  const pinPrompt: Record<PinMode, string | null> = {
    idle: null,
    create: "Enter a new passcode",
    createConfirm: "Re-enter your new passcode",
    current: "Enter your current passcode",
    next: "Enter a new passcode",
    nextConfirm: "Re-enter your new passcode",
    verifyRemove: "Enter your passcode to remove it",
  };

  return (
    <BottomSheet
      open={open}
      page
      title="Settings"
      onClose={() => {
        if (!pwBusy && !backupBusy) onClose();
      }}
    >
      <InlineError>{error}</InlineError>
      <section className="settings-group settings-hero">
        <img src="/icons/icon.svg" alt="" />
        <div className="min-w-0">
          <h3 className="text-[20px] font-bold tracking-tight">
            Commonplace<span className="wordmark-dot">.</span>
          </h3>
          <p className="text-[15px] leading-snug text-softink">
            Journal, tasks and habits. Kept on this device.
          </p>
        </div>
      </section>

      <h3 className="settings-label">Appearance</h3>
      <section className="settings-group">
        <div className="theme-options" role="group" aria-label="Theme">
          {THEMES.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={theme === option.value}
              onClick={() => {
                void onThemeChange(option.value);
              }}
              className="theme-option"
            >
              <span
                className="theme-preview"
                style={{ background: option.preview }}
              >
                <i
                  style={{ top: "22%", background: option.ink, opacity: 0.85 }}
                />
                <i
                  style={{
                    top: "36%",
                    right: "40%",
                    background: option.ink,
                    opacity: 0.35,
                  }}
                />
                <i style={{ top: "50%", background: option.card }} />
                <i style={{ top: "62%", background: option.card }} />
              </span>
              {option.label}
              <span className="theme-check" aria-hidden="true">
                {theme === option.value && (
                  <Icon
                    as={Check}
                    size={12}
                    color="currentColor"
                    weight="bold"
                  />
                )}
              </span>
            </button>
          ))}
        </div>
        <label className="settings-row">
          <Tile icon={TextAa} color="var(--tint-orange)" />
          <span className="row-label">Writing size</span>
          <span className="settings-value">
            <select
              aria-label="Writing size"
              value={writingSize}
              onChange={(e) => {
                const size = e.target.value as WritingSize;
                void setWritingSize(size)
                  .then(() => setWritingSizeState(size))
                  .catch(() => setError("Could not save writing size."));
              }}
              className="settings-select"
            >
              <option value="small">Small</option>
              <option value="default">Default</option>
              <option value="large">Large</option>
            </select>
            <Icon as={CaretUpDown} size={14} weight="bold" />
          </span>
        </label>
      </section>

      <h3 className="settings-label">Privacy</h3>
      <section className="settings-group">
        <div className="settings-row">
          <Tile icon={Lock} color="var(--tint-blue)" />
          <span className="row-label">Passcode</span>
          <Switch
            label="Passcode"
            checked={hasPassword}
            disabled={pwBusy || pinMode !== "idle"}
            onChange={(on) => (on ? startSet() : startRemove())}
          />
        </div>
        {hasPassword && (
          <button
            type="button"
            disabled={pwBusy}
            onClick={startChange}
            className="settings-row"
          >
            <Tile icon={Password} color="var(--tint-gray)" />
            <span className="row-label">Change Passcode</span>
            <Icon as={CaretRight} size={16} weight="bold" />
          </button>
        )}
      </section>
      {pinMode === "idle" && (
        <p role="status" className="settings-note">
          {pwMsg ||
            (hasPassword
              ? "Commonplace locks whenever you leave it."
              : "Ask for a passcode whenever Commonplace opens.")}
        </p>
      )}
      <AnimatePresence>
        {pinMode !== "idle" && (
          <motion.div
            className="passcode-screen mesh"
            role="group"
            aria-label={pinTitle[pinMode]}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 40 }}
          >
            <div className="passcode-header">
              <button
                type="button"
                onClick={() => {
                  setPinMode("idle");
                  setPwMsg("");
                  resetPin();
                }}
                className="link-button"
              >
                Cancel
              </button>
              <h3>{pinTitle[pinMode]}</h3>
              <span aria-hidden="true" />
            </div>
            <div className="passcode-body">
              <p className="passcode-prompt">{pinPrompt[pinMode]}</p>
              <PinPad
                key={pinKey}
                length={4}
                onComplete={onPin}
                disabled={pwBusy}
              />
              <p role="alert" className="passcode-error">
                {pwMsg}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <h3 className="settings-label">Reminders</h3>
      <section className="settings-group">
        <label className="settings-row">
          <Tile icon={Bell} color="var(--tint-red)" />
          <span className="row-label">Daily reminder</span>
          <input
            aria-label="Daily reminder"
            type="time"
            value={reminderTime ?? ""}
            onChange={onTimeChange}
            className="time-field"
          />
        </label>
        <button
          type="button"
          onClick={() => {
            void testNotification().catch(() =>
              setError("Could not send a test reminder."),
            );
          }}
          className="settings-row"
        >
          <Tile icon={BellRinging} color="var(--tint-orange)" />
          <span className="row-label">Send test notification</span>
        </button>
        {reminderTime && (
          <button
            type="button"
            className="settings-row text-rust"
            onClick={() => {
              void saveReminderTime(null)
                .then(() => setReminderTimeState(null))
                .catch(() => setError("Could not turn off reminders."));
            }}
          >
            <Tile icon={BellSlash} color="var(--tint-gray)" />
            <span className="row-label">Turn off reminder</span>
          </button>
        )}
      </section>
      <p className="settings-note">
        {notificationMsg ||
          "Reminders appear while Commonplace is open. They cannot wake a closed app."}
      </p>

      <h3 className="settings-label">Backup & Export</h3>
      <section className="settings-group">
        <button
          type="button"
          disabled={backupBusy}
          onClick={doExport}
          className="settings-row"
        >
          <Tile icon={DownloadSimple} color="var(--tint-green)" />
          <span className="row-label">Export backup</span>
        </button>
        <button
          type="button"
          disabled={backupBusy}
          onClick={() => {
            setEncryptOpen((o) => !o);
            setError("");
          }}
          aria-expanded={encryptOpen}
          className="settings-row"
        >
          <Tile icon={LockKey} color="var(--tint-indigo)" />
          <span className="row-label">Export encrypted backup</span>
          <Icon as={CaretRight} size={16} weight="bold" />
        </button>
        {encryptOpen && (
          <div className="settings-block">
            <label className="form-label" htmlFor="encrypt-passphrase">
              Passphrase (minimum 6 characters)
            </label>
            <input
              id="encrypt-passphrase"
              type="password"
              value={encryptPassphrase}
              onChange={(e) => setEncryptPassphrase(e.target.value)}
              placeholder="Enter passphrase"
              className="form-field"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={backupBusy || encryptPassphrase.trim().length < 6}
                onClick={doEncryptedExport}
                className="native-primary press !min-h-11 !py-2"
              >
                {backupBusy ? "Encrypting…" : "Download encrypted"}
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => {
                  setEncryptOpen(false);
                  setEncryptPassphrase("");
                }}
                className="link-button"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        <button
          type="button"
          disabled={backupBusy}
          onClick={doMarkdownExport}
          className="settings-row"
        >
          <Tile icon={FileText} color="var(--tint-orange)" />
          <span className="row-label">Export as Markdown</span>
        </button>
        <button
          type="button"
          disabled={backupBusy}
          onClick={() => fileRef.current?.click()}
          className="settings-row"
        >
          <Tile icon={UploadSimple} color="var(--tint-teal)" />
          <span className="row-label">Import backup</span>
        </button>
        <input
          ref={fileRef}
          aria-label="Choose a Commonplace backup"
          type="file"
          accept="application/json"
          className="hidden"
          onChange={onFile}
        />
        {pendingEncrypted && (
          <div className="settings-block">
            <h3 className="text-[17px] font-semibold">Unlock backup</h3>
            <p className="mt-1 text-[14px] text-softink">
              Enter the passphrase used to encrypt this backup file.
            </p>
            <input
              aria-label="Backup passphrase"
              type="password"
              autoFocus
              value={decryptPassphrase}
              onChange={(e) => setDecryptPassphrase(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void unlockEncryptedBackup();
              }}
              placeholder="Passphrase"
              className="form-field mt-3"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={backupBusy || !decryptPassphrase.trim()}
                onClick={unlockEncryptedBackup}
                className="native-primary press !min-h-11 !py-2"
              >
                {backupBusy ? "Decrypting…" : "Unlock"}
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => {
                  setPendingEncrypted(null);
                  setDecryptPassphrase("");
                }}
                className="link-button"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {pendingBackup && (
          <div className="settings-block">
            <h3 className="text-[17px] font-semibold">Replace current data?</h3>
            <p className="mt-2 text-[15px] leading-snug text-softink">
              This backup has {pendingBackup.entries.length} journal entries,{" "}
              {pendingBackup.tasks.length} tasks,{" "}
              {pendingBackup.priorities.length} priorities,{" "}
              {pendingBackup.habits.length} habits, {pendingBackup.moods.length}{" "}
              moods and {pendingBackup.reflections.length} reflections.
              Importing replaces all current content. Your passcode and settings
              stay the same.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={backupBusy}
                onClick={restoreBackup}
                className="native-primary press !min-h-11 !py-2"
                style={{ "--tint": "var(--color-rust)" } as CSSProperties}
              >
                {backupBusy ? "Restoring…" : "Replace data"}
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={doExport}
                className="settings-link press !min-h-11"
              >
                Export current data first
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => setPendingBackup(null)}
                className="link-button"
              >
                Cancel import
              </button>
            </div>
          </div>
        )}
      </section>
      {importMsg && (
        <p role="status" className="settings-note">
          {importMsg}
        </p>
      )}
      <AppUpdate />

      <h3 className="settings-label">Reset</h3>
      <section className="settings-group">
        {!confirmReset ? (
          <button
            type="button"
            disabled={backupBusy}
            onClick={() => setConfirmReset(true)}
            className="settings-row text-rust"
          >
            <Tile icon={Trash} color="var(--color-rust)" />
            <span className="row-label">Reset all device data</span>
          </button>
        ) : (
          <div className="settings-block">
            <h3 className="text-[17px] font-semibold text-rust">
              Erase everything on this device?
            </h3>
            <p className="mt-1 text-[14px] leading-snug text-softink">
              All journal entries, tasks, priorities, habits, moods, passcode
              and preferences will be permanently deleted.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={backupBusy}
                onClick={eraseAll}
                className="native-primary press !min-h-11 !py-2"
                style={{ "--tint": "var(--color-rust)" } as CSSProperties}
              >
                Erase everything
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => setConfirmReset(false)}
                className="link-button"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      <p className="mx-4 mt-8 flex items-start gap-2 text-[13px] leading-relaxed text-softink">
        <Icon as={ShieldCheck} size={16} className="mt-0.5 shrink-0" />
        Stored on this device. Use Export encrypted backup to protect exported
        files with a passphrase.
      </p>
    </BottomSheet>
  );
}

const THEMES: {
  value: Theme;
  label: string;
  preview: string;
  ink: string;
  card: string;
}[] = [
  {
    value: "system",
    label: "System",
    preview: "linear-gradient(115deg, #f3f1ee 50%, #000 50%)",
    ink: "#8e8e93",
    card: "rgb(142 142 147 / 45%)",
  },
  {
    value: "paper",
    label: "Light",
    preview: "#f3f1ee",
    ink: "#1d1d1f",
    card: "#fff",
  },
  {
    value: "sepia",
    label: "Sepia",
    preview: "#f1e9db",
    ink: "#3c332b",
    card: "#fff9ef",
  },
  {
    value: "dark",
    label: "Dark",
    preview: "#000",
    ink: "#f5f5f7",
    card: "#2c2c2e",
  },
];

/** An iOS switch: a green track and a sliding thumb. */
function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="ios-switch"
    >
      <motion.span
        className="ios-switch-thumb"
        initial={false}
        animate={{ x: checked ? 20 : 0 }}
        transition={{ type: "spring", stiffness: 600, damping: 34 }}
      />
    </button>
  );
}

/** A Settings-style rounded square icon. */
function Tile({
  icon,
  color,
}: {
  icon: ComponentType<IconProps>;
  color: string;
}) {
  return (
    <span className="icon-tile" style={{ "--tile": color } as CSSProperties}>
      <Icon as={icon} size={18} color="#fff" weight="fill" />
    </span>
  );
}
