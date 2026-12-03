import { useState } from "react";
import {
  AudioLines,
  History,
  Home,
  LogOut,
  Menu,
  Mic,
  X,
} from "lucide-react";

const NAV_ITEMS = [
  { id: "home", label: "Home", icon: Home },
  { id: "transcribe", label: "Transcribe", icon: AudioLines },
  { id: "live", label: "Live", icon: Mic },
  { id: "history", label: "History", icon: History },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  user,
  onOpenAuth,
  onLogout,
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleNav = (id) => {
    onSelectTab(id);
    setMobileOpen(false);
  };

  const userInitial = user?.name?.trim()?.charAt(0)?.toUpperCase() || "P";

  const renderSidebarBody = () => (
    <>
      <button
        type="button"
        className="sidebar-brand"
        onClick={() => handleNav("live")}
      >
        <span className="brand-mark">
          <AudioLines size={19} />
        </span>
        <span className="brand-wordmark">Transcription</span>
      </button>

      <nav className="sidebar-nav" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-link ${isActive ? "active" : ""}`}
              onClick={() => handleNav(item.id)}
            >
              <span className="nav-icon">
                <Icon size={20} strokeWidth={isActive ? 2.4 : 2} />
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {!user && (
        <button
          type="button"
          className="btn btn-rose sidebar-login-btn"
          onClick={() => {
            setMobileOpen(false);
            onOpenAuth("login");
          }}
        >
          Log in
        </button>
      )}

      <div className="sidebar-footer">
        {user ? (
          <div className="sidebar-account-row">
            <button
              type="button"
              className={`account-p-btn ${activeTab === "account" ? "active" : ""}`}
              onClick={() => handleNav("account")}
              title={`${user.name} (${user.email})`}
            >
              <span className="account-p-badge">{userInitial}</span>
              <span className="account-p-label">Account</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onLogout}
              title="Log out"
            >
              <LogOut size={16} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="account-p-btn"
            onClick={() => {
              setMobileOpen(false);
              onOpenAuth("login");
            }}
          >
            <span className="account-p-badge">P</span>
            <span className="account-p-label">Account</span>
          </button>
        )}
      </div>
    </>
  );

  return (
    <>
      <aside className="sidebar-desktop">{renderSidebarBody()}</aside>

      <header className="mobile-header">
        <button
          type="button"
          className="sidebar-brand compact"
          onClick={() => handleNav("live")}
        >
          <span className="brand-mark sm">
            <AudioLines size={16} />
          </span>
          <span className="brand-wordmark">Transcription</span>
        </button>

        <div className="mobile-header-actions">
          {user ? (
            <button
              type="button"
              className="mobile-p-btn"
              onClick={() => handleNav("account")}
              title="Account"
            >
              {userInitial}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-dark btn-sm"
              onClick={() => onOpenAuth("login")}
            >
              Log in
            </button>
          )}
          <button
            type="button"
            className="mobile-menu-btn"
            aria-label="Open menu"
            onClick={() => setMobileOpen((v) => !v)}
          >
            {mobileOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </header>

      {mobileOpen && (
        <div
          className="mobile-drawer-backdrop"
          onClick={() => setMobileOpen(false)}
        >
          <aside
            className="mobile-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarBody()}
          </aside>
        </div>
      )}
    </>
  );
}
