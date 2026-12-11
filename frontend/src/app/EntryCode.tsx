import { useState, type ReactNode } from "react";
import { AutoFadeNotice } from "../components/common/ToastRegion";

export function EntryCode({
  code,
  hideAction,
}: {
  code?: string;
  hideAction?: ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState("");
  if (!code || !/^qr1\.[A-Za-z0-9_-]{43}$/.test(code))
    return hideAction ? (
      <div className="entry-pass-footer-stack">
        <div className="entry-pass-footer-bar">
          <p className="entry-code-unavailable">
            Text entry code unavailable. Use your entry QR.
          </p>
          {hideAction}
        </div>
      </div>
    ) : (
      <p>Text entry code unavailable. Use your entry QR.</p>
    );
  return (
    <section
      className={hideAction ? "entry-code-embedded" : "certificate-panel"}
      aria-label="Manual entry code"
    >
      <div className={hideAction ? "entry-pass-footer-bar" : undefined}>
        <button
          type="button"
          className="secondary-button"
          aria-expanded={visible}
          onClick={() => {
            setVisible(!visible);
            setMessage("");
          }}
        >
          {visible ? "Hide entry code" : "Show entry code"}
        </button>
        {hideAction}
      </div>
      {visible && (
        <div className="entry-code-drawer">
          <p className="entry-code-warning">
            This is the same credential as your entry QR. Keep it private. Gate
            staff can paste it into Manual entry if the camera cannot scan.
          </p>
          <div className="entry-code-copy-row">
            <label className="entry-code-field">
              <span className="sr-only">Entry code</span>
              <input
                value={code}
                readOnly
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </label>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(code);
                  setMessage("Entry code copied.");
                } catch {
                  setMessage(
                    "Select the entry code above and copy it manually.",
                  );
                }
              }}
            >
              Copy entry code
            </button>
          </div>
          <AutoFadeNotice
            message={message}
            tone={message === "Entry code copied." ? "success" : "warning"}
            role="status"
            onClear={() => setMessage("")}
          />
        </div>
      )}
    </section>
  );
}
