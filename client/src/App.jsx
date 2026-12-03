import { useCallback, useEffect, useState } from "react";
import {
  createTranscription,
  deleteTranscription,
  fetchCurrentUser,
  getStoredToken,
  listTranscriptions,
  setStoredToken,
  updateTranscription,
} from "./services/api";
import { Sidebar } from "./components/Sidebar";
import { AuthModal } from "./components/AuthModal";
import { HomeView } from "./components/HomeView";
import { UploadTranscribeView } from "./components/UploadTranscribeView";
import { LiveStudio } from "./components/LiveStudio";
import { HistoryDashboard } from "./components/HistoryDashboard";
import { AccountView } from "./components/AccountView";

export default function App() {
  const [activeTab, setActiveTab] = useState("live");
  const [user, setUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState("login");

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 10, totalPages: 1 });
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [saving, setSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState(0);

  const [searchQuery, setSearchQuery] = useState("");
  const [languageFilter, setLanguageFilter] = useState("all");
  const [page, setPage] = useState(1);

  const loadHistory = useCallback(async () => {
    if (!user) return;
    setLoadingHistory(true);
    setHistoryError("");
    try {
      const res = await listTranscriptions({
        q: searchQuery,
        language: languageFilter,
        page,
        limit: 10,
      });
      setItems(res.data || []);
      setPagination(res.pagination || { total: 0, page: 1, limit: 10, totalPages: 1 });
    } catch (err) {
      setHistoryError(err.message || "Failed to load transcription history");
    } finally {
      setLoadingHistory(false);
    }
  }, [user, searchQuery, languageFilter, page]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }

    fetchCurrentUser()
      .then((res) => setUser(res.user || null))
      .catch(() => {
        setStoredToken("");
        setUser(null);
      })
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!user) {
      setItems([]);
      setPagination({ total: 0, page: 1, limit: 10, totalPages: 1 });
      return;
    }
    const debounce = setTimeout(() => {
      loadHistory();
    }, 180);
    return () => clearTimeout(debounce);
  }, [loadHistory, user]);

  const handleOpenAuth = (mode = "login") => {
    setAuthMode(mode);
    setAuthModalOpen(true);
  };

  const handleAuthSuccess = ({ user: nextUser, token }) => {
    setStoredToken(token);
    setUser(nextUser);
    setPage(1);
    setActiveTab("live");
  };

  const handleLogout = () => {
    setStoredToken("");
    setUser(null);
    setItems([]);
    setPage(1);
    setActiveTab("live");
  };

  const handleSaveOrCreate = async (payload) => {
    setSaving(true);
    setHistoryError("");
    try {
      await createTranscription(payload);
      setPage(1);
      await loadHistory();
      setLastSavedAt(Date.now());
      return true;
    } catch (err) {
      setHistoryError(err.message || "Failed to save transcription");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (id, payload) => {
    setHistoryError("");
    try {
      const res = await updateTranscription(id, payload);
      setItems((prev) => prev.map((item) => (item.id === id ? res.data : item)));
      return true;
    } catch (err) {
      setHistoryError(err.message || "Failed to update transcription");
      return false;
    }
  };

  const handleDelete = async (id) => {
    setHistoryError("");
    try {
      await deleteTranscription(id);
      await loadHistory();
      return true;
    } catch (err) {
      setHistoryError(err.message || "Failed to delete transcription");
      return false;
    }
  };

  if (!authChecked) {
    return (
      <div className="auth-gate-screen">
        <div className="auth-loading">Loading Transcription...</div>
      </div>
    );
  }

  // Require Login / Sign Up when visiting as a new or signed-out user
  if (!user) {
    return (
      <AuthModal
        inline
        initialMode="login"
        onAuthSuccess={handleAuthSuccess}
      />
    );
  }

  const renderHistory = () => (
    <HistoryDashboard
      items={items}
      pagination={pagination}
      loading={loadingHistory}
      error={historyError}
      searchQuery={searchQuery}
      languageFilter={languageFilter}
      onSearchChange={(q) => {
        setSearchQuery(q);
        setPage(1);
      }}
      onLanguageFilterChange={(lang) => {
        setLanguageFilter(lang);
        setPage(1);
      }}
      onPageChange={setPage}
      onCreate={handleSaveOrCreate}
      onUpdate={handleUpdate}
      onDelete={handleDelete}
      user={user}
      onOpenAuth={handleOpenAuth}
    />
  );

  return (
    <div className="es-shell">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        user={user}
        onOpenAuth={handleOpenAuth}
        onLogout={handleLogout}
      />

      <main className="es-main">
        {activeTab === "home" && (
          <HomeView
            user={user}
            totalSaved={pagination.total}
            onNavigate={setActiveTab}
            onOpenAuth={handleOpenAuth}
          />
        )}

        {activeTab === "transcribe" && (
          <UploadTranscribeView onSaveTranscript={handleSaveOrCreate} saving={saving} />
        )}

        {activeTab === "live" && (
          <div className="page-container">
            <LiveStudio
              onSaveTranscript={handleSaveOrCreate}
              saving={saving}
              lastSavedAt={lastSavedAt}
            />
            {renderHistory()}
          </div>
        )}

        {activeTab === "history" && (
          <div className="page-container">
            <div className="hero-block">
              <p className="hero-eyebrow">TRANSCRIPTION HISTORY</p>
              <h1 className="hero-title">Manage your saved transcripts</h1>
              <p className="hero-sub">
                Search, filter by language, edit text, listen with Read Aloud, or manage your saved records.
              </p>
            </div>
            {renderHistory()}
          </div>
        )}

        {activeTab === "account" && (
          <AccountView
            user={user}
            totalSaved={pagination.total}
            onOpenAuth={handleOpenAuth}
            onLogout={handleLogout}
          />
        )}
      </main>

      <AuthModal
        open={authModalOpen}
        initialMode={authMode}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
}
