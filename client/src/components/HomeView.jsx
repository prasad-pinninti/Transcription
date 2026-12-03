import { AudioLines, History, Languages, Mic, ArrowRight } from "lucide-react";

export function HomeView({ user, totalSaved, onNavigate, onOpenAuth }) {
  return (
    <div className="page-container">
      <div className="hero-block">
        <p className="hero-eyebrow">MULTILINGUAL SPEECH TO TEXT</p>
        <h1 className="hero-title">
          Turn spoken English, Hindi, and Hinglish into clean transcripts
        </h1>
        <p className="hero-sub">
          Speak live in your browser or upload an audio file. Your multilingual transcripts are automatically saved to your personal history.
        </p>

        <div className="home-cta-row">
          <button
            type="button"
            className="btn btn-rose"
            onClick={() => onNavigate("live")}
          >
            <Mic size={17} /> Start live transcription
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => onNavigate("transcribe")}
          >
            <AudioLines size={17} /> Upload audio file
          </button>
          {!user && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => onOpenAuth("login")}
            >
              Log in / Sign up
            </button>
          )}
        </div>
      </div>

      <section className="feature-cards-grid">
        <button
          type="button"
          className="home-feature-card"
          onClick={() => onNavigate("live")}
        >
          <span className="home-card-icon">
            <Mic size={20} />
          </span>
          <h3>Live Microphone Studio</h3>
          <p>
            Capture live microphone speech with real-time interim drafts and clean final transcripts.
          </p>
          <span className="home-card-link">
            Open Live <ArrowRight size={14} />
          </span>
        </button>

        <button
          type="button"
          className="home-feature-card"
          onClick={() => onNavigate("transcribe")}
        >
          <span className="home-card-icon">
            <Languages size={20} />
          </span>
          <h3>Hindi &amp; English Code-Switching</h3>
          <p>
            Built for mixed Hinglish conversations without translating Hindi into English or adding unrelated scripts.
          </p>
          <span className="home-card-link">
            Transcribe File <ArrowRight size={14} />
          </span>
        </button>

        <button
          type="button"
          className="home-feature-card"
          onClick={() => onNavigate("history")}
        >
          <span className="home-card-icon">
            <History size={20} />
          </span>
          <h3>History ({totalSaved})</h3>
          <p>
            Search, filter by language, edit text, listen with Read Aloud, and manage saved records.
          </p>
          <span className="home-card-link">
            View History <ArrowRight size={14} />
          </span>
        </button>
      </section>
    </div>
  );
}
