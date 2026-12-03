import { useEffect, useState } from "react";
import {
  AlertTriangle,
  AudioLines,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { isTtsSupported, speakText, stopSpeaking } from "../utils/tts";

const FILTER_OPTIONS = [
  { value: "all", label: "All" },
  { value: "hi-en", label: "Hinglish" },
  { value: "hi", label: "Hindi" },
  { value: "en", label: "English" },
  { value: "auto", label: "Auto" },
];

const LANGUAGE_LABELS = {
  "hi-en": "Hinglish",
  hi: "Hindi",
  en: "English",
  auto: "Auto",
};

function formatDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

export function HistoryDashboard({
  items,
  pagination,
  loading,
  error,
  searchQuery,
  languageFilter,
  onSearchChange,
  onLanguageFilterChange,
  onPageChange,
  onCreate,
  onUpdate,
  onDelete,
  user,
  onOpenAuth,
}) {
  const [showNewForm, setShowNewForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newLanguage, setNewLanguage] = useState("hi-en");
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editLanguage, setEditLanguage] = useState("hi-en");

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [speakingId, setSpeakingId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [expandedId, setExpandedId] = useState(null);

  const totalCount = pagination?.total ?? items.length;
  const hasActiveFilters =
    Boolean(String(searchQuery || "").trim()) ||
    Boolean(languageFilter && languageFilter !== "all");

  useEffect(() => {
    if (!deleteTarget) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !submitting) {
        setDeleteTarget(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget, submitting]);

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    setSubmitting(true);
    try {
      const ok = await onCreate({
        title: newTitle.trim(),
        content: newContent.trim(),
        language: newLanguage,
        source: "manual",
      });
      if (ok) {
        setNewTitle("");
        setNewContent("");
        setNewLanguage("hi-en");
        setShowNewForm(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const startEditing = (item) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditContent(item.content);
    setEditLanguage(item.language || "hi-en");
    setDeleteTarget(null);
  };

  const handleUpdateSubmit = async (e) => {
    e.preventDefault();
    if (!editTitle.trim() || !editContent.trim()) return;
    setSubmitting(true);
    try {
      const ok = await onUpdate(editingId, {
        title: editTitle.trim(),
        content: editContent.trim(),
        language: editLanguage,
      });
      if (ok) {
        setEditingId(null);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setSubmitting(true);
    try {
      const ok = await onDelete(deleteTarget.id);
      if (ok) {
        setDeleteTarget(null);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async (item) => {
    await navigator.clipboard.writeText(item.content);
    setCopiedId(item.id);
    setTimeout(() => setCopiedId((curr) => (curr === item.id ? null : curr)), 1800);
  };

  const handleSpeak = (item) => {
    if (speakingId === item.id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }

    speakText(item.content, {
      languageHint: item.language,
      onStart: () => setSpeakingId(item.id),
      onEnd: () => setSpeakingId((curr) => (curr === item.id ? null : curr)),
      onError: () => setSpeakingId((curr) => (curr === item.id ? null : curr)),
    });
  };

  return (
    <section className="recent-section">
      <div className="recent-header">
        <div className="recent-title-group">
          <AudioLines size={18} className="recent-head-icon" />
          <h2>Recent live transcriptions</h2>
        </div>

        <div className="recent-head-right">
          <span className="item-count">
            {totalCount} {totalCount === 1 ? "item" : "items"}
          </span>
          <button
            type="button"
            className="btn btn-outline btn-xs"
            onClick={() => setShowNewForm((v) => !v)}
          >
            {showNewForm ? <X size={13} /> : <Plus size={13} />}
            {showNewForm ? "Cancel" : "New entry"}
          </button>
        </div>
      </div>

      {showNewForm && (
        <form className="inline-record-form" onSubmit={handleCreateSubmit}>
          <div className="form-row">
            <input
              type="text"
              className="es-input"
              placeholder="Title (optional)"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <select
              className="es-select compact"
              value={newLanguage}
              onChange={(e) => setNewLanguage(e.target.value)}
            >
              <option value="hi-en">Hindi + English</option>
              <option value="hi">Hindi</option>
              <option value="en">English</option>
              <option value="auto">Auto</option>
            </select>
          </div>
          <textarea
            className="es-textarea"
            rows={3}
            placeholder="Write or paste a multilingual transcript..."
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            required
          />
          <div className="form-actions">
            <button type="submit" className="btn btn-rose btn-sm" disabled={submitting}>
              {submitting ? "Creating..." : "Create transcript"}
            </button>
          </div>
        </form>
      )}

      <div className="recent-toolbar">
        <div className="search-field">
          <Search size={15} className="search-field-icon" />
          <input
            type="search"
            className="es-search-input"
            placeholder="Search records"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>

        <div className="filter-pills">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`filter-pill ${languageFilter === opt.value ? "active" : ""}`}
              onClick={() => onLanguageFilterChange(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="alert-error">{error}</div>}

      {loading ? (
        <div className="recent-empty">Loading saved transcriptions...</div>
      ) : items.length === 0 ? (
        <div className="recent-empty">
          {hasActiveFilters ? (
            <>
              <div>
                No saved transcripts match your current{" "}
                {searchQuery.trim() ? `search (“${searchQuery.trim()}”)` : "language filter"}.
              </div>
              <div style={{ marginTop: "12px" }}>
                <button
                  type="button"
                  className="btn btn-outline btn-xs"
                  onClick={() => {
                    onSearchChange("");
                    onLanguageFilterChange("all");
                  }}
                >
                  Clear filters
                </button>
              </div>
            </>
          ) : (
            <>
              No transcriptions found. Start speaking above or click <strong>New entry</strong>.
            </>
          )}
        </div>
      ) : (
        <div className="records-list">
          {items.map((item) => {
            const isEditing = editingId === item.id;
            const isExpanded = expandedId === item.id;
            const langLabel = LANGUAGE_LABELS[item.language] || (item.language || "Auto").toUpperCase();

            return (
              <article key={item.id} className="record-card">
                {isEditing ? (
                  <form className="edit-record-form" onSubmit={handleUpdateSubmit}>
                    <div className="form-row">
                      <input
                        type="text"
                        className="es-input"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        required
                      />
                      <select
                        className="es-select compact"
                        value={editLanguage}
                        onChange={(e) => setEditLanguage(e.target.value)}
                      >
                        <option value="hi-en">Hindi + English</option>
                        <option value="hi">Hindi</option>
                        <option value="en">English</option>
                        <option value="auto">Auto</option>
                      </select>
                    </div>
                    <textarea
                      className="es-textarea"
                      rows={3}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      required
                    />
                    <div className="form-actions">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-rose btn-sm" disabled={submitting}>
                        Save changes
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="record-row">
                      <span className="record-icon-circle">
                        <AudioLines size={16} />
                      </span>

                      <div
                        className="record-main"
                        onClick={() => setExpandedId(isExpanded ? null : item.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            setExpandedId(isExpanded ? null : item.id);
                          }
                        }}
                      >
                        <h3 className="record-title">{item.title}</h3>
                        <p className="record-meta">
                          {item.source === "live" ? "Live recording" : "Manual / Upload"} · Ready ·{" "}
                          {langLabel} · {formatDate(item.createdAt)} · {item.wordCount} words
                          {item.durationSeconds > 0 ? ` · ${item.durationSeconds}s` : ""}
                        </p>
                      </div>

                      <div className="record-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => handleCopy(item)}
                          title="Copy transcript"
                        >
                          {copiedId === item.id ? <Check size={15} /> : <Copy size={15} />}
                        </button>

                        {isTtsSupported() && (
                          <button
                            type="button"
                            className={`icon-btn ${speakingId === item.id ? "active-tts" : ""}`}
                            onClick={() => handleSpeak(item)}
                            title={speakingId === item.id ? "Stop speaking" : "Read aloud (TTS)"}
                          >
                            {speakingId === item.id ? <VolumeX size={15} /> : <Volume2 size={15} />}
                          </button>
                        )}

                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => startEditing(item)}
                          title="Edit transcript"
                        >
                          <Pencil size={15} />
                        </button>

                        <button
                          type="button"
                          className="icon-btn danger"
                          onClick={() => setDeleteTarget(item)}
                          title="Delete transcript"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>

                    <p className={`record-body ${isExpanded ? "expanded" : ""}`}>
                      {item.content}
                    </p>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="pagination">
          <button
            type="button"
            className="btn btn-outline btn-xs"
            disabled={pagination.page <= 1}
            onClick={() => onPageChange(pagination.page - 1)}
          >
            <ChevronLeft size={14} /> Prev
          </button>
          <span className="muted-sm">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <button
            type="button"
            className="btn btn-outline btn-xs"
            disabled={pagination.page >= pagination.totalPages}
            onClick={() => onPageChange(pagination.page + 1)}
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}

      {deleteTarget && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => !submitting && setDeleteTarget(null)}
        >
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-dialog-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span className="modal-danger-icon">
                <AlertTriangle size={20} />
              </span>
              <div>
                <h3 id="delete-dialog-title">Delete Transcription?</h3>
                <p className="muted-copy">
                  This will permanently delete <strong>“{deleteTarget.title}”</strong> from your history.
                </p>
              </div>
            </div>

            <div className="modal-preview">{deleteTarget.content}</div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setDeleteTarget(null)}
                disabled={submitting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-rose btn-sm"
                onClick={handleDeleteConfirm}
                disabled={submitting}
              >
                {submitting ? "Deleting..." : "Delete transcript"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
