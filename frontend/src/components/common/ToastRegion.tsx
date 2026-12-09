import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ToastTone = "info" | "success" | "warning" | "critical";

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  role: "status" | "alert";
  durationMs: number;
}

type Listener = (item: ToastItem) => void;

const listeners = new Set<Listener>();
let nextId = 1;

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
  onDismiss,
}: {
  message: string;
  tone?: ToastTone;
  role?: "status" | "alert";
  onDismiss: () => void;
}) {
  return (
    <div
      className={`toast-popup is-${tone}`}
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

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const timers = new Map<number, number>();
    const onPush: Listener = (item) => {
      setItems((prev) => {
        const deduped = prev.filter((x) => x.message !== item.message);
        return [...deduped.slice(-2), item];
      });
      const timer = window.setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        timers.delete(item.id);
      }, item.durationMs);
      timers.set(item.id, timer);
    };
    listeners.add(onPush);
    return () => {
      listeners.delete(onPush);
      timers.forEach((timer) => window.clearTimeout(timer));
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
          onDismiss={() =>
            setItems((prev) => prev.filter((x) => x.id !== item.id))
          }
        />
      ))}
    </div>
  );
}
