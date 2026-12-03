import { useEffect, useRef, useState } from "react";
import { Activity, ChevronUp, Cpu, Database, RefreshCw } from "lucide-react";

export function SystemHealthBar({ health, onRefresh, refreshing }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  const apiOk = Boolean(health?.server?.ok);
  const dbOk = Boolean(health?.db?.ok);
  const whisperOk = Boolean(health?.whisper?.ok);

  const onlineCount = [apiOk, dbOk, whisperOk].filter(Boolean).length;
  const allOk = onlineCount === 3;

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  return (
    <div className="health-menu" ref={wrapRef}>
      <button
        type="button"
        className="health-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="Inspect local backend services"
      >
        <span className={`health-dot ${allOk ? "ok" : onlineCount > 0 ? "warn" : "err"}`} />
        <span className="health-trigger-text">
          {allOk ? "All systems online" : `${onlineCount}/3 services online`}
        </span>
        <ChevronUp size={14} className={`chevron ${open ? "rotated-down" : ""}`} />
      </button>

      {open && (
        <div className="health-popover">
          <div className="health-popover-head">
            <span>Service Status</span>
            <button
              type="button"
              className="icon-btn"
              onClick={onRefresh}
              disabled={refreshing}
              title="Refresh status"
            >
              <RefreshCw size={13} className={refreshing ? "spin" : ""} />
            </button>
          </div>

          <div className="health-rows">
            <div className="health-row">
              <span className="health-row-label">
                <Activity size={14} /> Express API
              </span>
              <span className={`health-tag ${apiOk ? "ok" : "err"}`}>
                {apiOk ? "Online" : "Offline"}
              </span>
            </div>

            <div className="health-row" title={health?.db?.error || "MySQL connected"}>
              <span className="health-row-label">
                <Database size={14} /> MySQL
              </span>
              <span className={`health-tag ${dbOk ? "ok" : "warn"}`}>
                {dbOk ? "Connected" : "Check .env"}
              </span>
            </div>

            <div
              className="health-row"
              title={health?.whisper?.error || `Model: ${health?.whisper?.model_size || "small"}`}
            >
              <span className="health-row-label">
                <Cpu size={14} /> Whisper ({health?.whisper?.model_size || "small"})
              </span>
              <span className={`health-tag ${whisperOk ? "ok" : "warn"}`}>
                {whisperOk ? "Ready" : "Offline"}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
