import { LogOut, Mail, ShieldCheck, User } from "lucide-react";

export function AccountView({ user, totalSaved, onOpenAuth, onLogout }) {
  return (
    <div className="page-container">
      <div className="hero-block">
        <p className="hero-eyebrow">ACCOUNT</p>
        <h1 className="hero-title">
          {user ? `Welcome back, ${user.name}` : "Sign in to your account"}
        </h1>
        <p className="hero-sub">
          {user
            ? "Your live and uploaded transcriptions are securely saved to your personal account."
            : "Create an account or log in to keep your multilingual transcription history private to your profile."}
        </p>
      </div>

      {user ? (
        <section className="studio-surface-card">
          <div className="surface-card-head">
            <div className="account-profile-head">
              <div className="user-avatar lg">
                {user.name?.charAt(0)?.toUpperCase() || "P"}
              </div>
              <div>
                <h2>{user.name}</h2>
                <p className="account-email">
                  <Mail size={14} /> {user.email}
                </p>
              </div>
            </div>

            <button type="button" className="btn btn-outline btn-sm" onClick={onLogout}>
              <LogOut size={15} /> Log out
            </button>
          </div>

          <div className="account-details-grid">
            <div className="account-stat-box">
              <span className="muted-sm">Saved Transcripts</span>
              <strong>{totalSaved}</strong>
            </div>
            <div className="account-stat-box">
              <span className="muted-sm">Account Status</span>
              <strong className="inline-ok">
                <ShieldCheck size={16} /> Signed in
              </strong>
            </div>
            <div className="account-stat-box">
              <span className="muted-sm">Member Since</span>
              <strong>
                {user.createdAt
                  ? new Date(user.createdAt).toLocaleDateString()
                  : "Active"}
              </strong>
            </div>
          </div>
        </section>
      ) : (
        <section className="studio-surface-card">
          <div className="surface-card-body centered-empty">
            <span className="rose-circle">
              <User size={30} />
            </span>
            <h2>Sign in to get started</h2>
            <p className="muted-copy">
              Log in or create an account to save and manage your transcripts.
            </p>
            <div className="account-cta-row">
              <button
                type="button"
                className="btn btn-rose"
                onClick={() => onOpenAuth("login")}
              >
                Log in
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => onOpenAuth("register")}
              >
                Create account
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
