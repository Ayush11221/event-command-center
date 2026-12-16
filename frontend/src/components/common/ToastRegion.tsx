import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ToastTone = "info" | "success" | "warning" | "critical";

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  role: "status" | "alert";
  durationMs: number;
  closing?: boolean;
}

type Listener = (item: ToastItem) => void;

const listeners = new Set<Listener>();
let nextId = 1;
let hostMountCount = 0;

export function hasToastHost() {
  return hostMountCount > 0;
}

export function pushToast({
  message,
  tone = "info",
  role = tone === "critical" ? "alert" : "status",
  durationMs = 4500,
}: {
  message: string;
  tone?: ToastTone;
  role?: "status" | "alert";
  durationMs?: number;
}) {
  if (!message) return;
  const item: ToastItem = {
    id: nextId++,
    message,
    tone,
    role,
    durationMs,
  };
  listeners.forEach((fn) => fn(item));
}

function ToastIcon({ tone }: { tone: ToastTone }) {
  if (tone === "success") {
    return (
      <CheckCircle2
        aria-hidden="true"
        className="toast-icon is-success"
        size={16}
      />
    );
  }
  if (tone === "critical" || tone === "warning") {
    return (
      <AlertCircle
        aria-hidden="true"
        className={`toast-icon is-${tone}`}
        size={16}
      />
    );
  }
  return <Info aria-hidden="true" className="toast-icon is-info" size={16} />;
}

export function FloatingToastCard({
  message,
  tone = "info",
  role = "status",
  closing = false,
  onDismiss,
}: {
  message: string;
  tone?: ToastTone;
  role?: "status" | "alert";
  closing?: boolean;
  onDismiss: () => void;
}) {
  return (
    <div
      className={`toast-popup is-${tone}${closing ? " is-leaving" : ""}`}
      role={role}
      aria-live={role === "alert" ? "assertive" : "polite"}
    >
      <ToastIcon tone={tone} />
      <span className="toast-message">{message}</span>
      <button
        type="button"
        className="toast-close"
        aria-label="Dismiss notification"
        onClick={onDismiss}
      >
        <X aria-hidden="true" size={14} />
      </button>
    </div>
  );
}

/**
 * Emits transient status or error feedback into the floating ToastHost when
 * mounted (auto-fading cleanly without layout jump), falling back to an
 * auto-fading inline notice when a component is rendered standalone.
 */
export function AutoFadeNotice({
  message,
  tone = "info",
  role = tone === "critical" ? "alert" : "status",
  className = "",
  durationMs = 4500,
  onClear,
}: {
  message: string;
  tone?: ToastTone;
  role?: "status" | "alert";
  className?: string;
  durationMs?: number;
  onClear?: () => void;
}) {
  const clearRef = useRef(onClear);
  clearRef.current = onClear;

  useEffect(() => {
    if (!message) return;
    if (hostMountCount > 0) {
      pushToast({ message, tone, role, durationMs });
    }
    const timer = window.setTimeout(() => clearRef.current?.(), durationMs);
    return () => window.clearTimeout(timer);
  }, [message, tone, role, durationMs]);

  if (!message || hostMountCount > 0) return null;
  return (
    <p
      role={role}
      aria-live={role === "alert" ? "assertive" : "polite"}
      className={`toast-inline-fade is-${tone}${className ? ` ${className}` : ""}`}
    >
      {message}
    </p>
  );
}

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    hostMountCount += 1;
    const timers = new Map<number, number[]>();
    const clearItemTimers = (id: number) => {
      const handles = timers.get(id);
      if (handles) {
        handles.forEach((h) => window.clearTimeout(h));
        timers.delete(id);
      }
    };
    const onPush: Listener = (item) => {
      setItems((prev) => {
        const filtered = prev.filter((x) => {
          if (x.message !== item.message) return true;
          clearItemTimers(x.id);
          return false;
        });
        return [...filtered.slice(-2), item];
      });
      const fadeAt = Math.max(400, item.durationMs - 700);
      const fadeHandle = window.setTimeout(() => {
        setItems((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, closing: true } : x)),
        );
      }, fadeAt);
      const removeHandle = window.setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        clearItemTimers(item.id);
      }, item.durationMs);
      timers.set(item.id, [fadeHandle, removeHandle]);
    };
    listeners.add(onPush);
    return () => {
      hostMountCount = Math.max(0, hostMountCount - 1);
      listeners.delete(onPush);
      timers.forEach((handles) =>
        handles.forEach((h) => window.clearTimeout(h)),
      );
      timers.clear();
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div className="toast-stack" aria-label="Notifications">
      {items.map((item) => (
        <FloatingToastCard
          key={item.id}
          message={item.message}
          tone={item.tone}
          role={item.role}
          closing={item.closing}
          onDismiss={() =>
            setItems((prev) => prev.filter((x) => x.id !== item.id))
          }
        />
      ))}
    </div>
  );
}
