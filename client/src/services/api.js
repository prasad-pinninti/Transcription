const API_BASE =
  import.meta.env.VITE_API_BASE_URL ||
  "https://transcription-backend-uhju.onrender.com/api";
const TOKEN_STORAGE_KEY = "transcription_auth_token";

export function getWebSocketUrl() {
  if (import.meta.env.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL;
  }
  if (/^https?:\/\//i.test(API_BASE)) {
    const wsOrigin = API_BASE.replace(/^http/i, "ws").replace(/\/api\/?$/i, "").replace(/\/+$/, "");
    return `${wsOrigin}/ws/transcribe`;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws/transcribe`;
}

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function request(path, options = {}) {
  const token = getStoredToken();
  const headers = {
    ...(options.body instanceof ArrayBuffer || options.body instanceof Uint8Array
      ? {}
      : { "Content-Type": "application/json" }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

export async function fetchHealth() {
  const response = await fetch(`${API_BASE}/health`);
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, ...data };
}

export async function registerUser({ name, email, password }) {
  return request("/auth/register", {
    method: "POST",
    body: JSON.stringify({ name, email, password }),
  });
}

export async function loginUser({ email, password }) {
  return request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export async function fetchCurrentUser() {
  return request("/auth/me");
}

export async function listTranscriptions({ q = "", language = "all", page = 1, limit = 15 } = {}) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (q.trim()) params.set("q", q.trim());
  if (language && language !== "all") params.set("language", language);

  return request(`/transcriptions?${params.toString()}`);
}

export async function createTranscription(payload) {
  return request("/transcriptions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateTranscription(id, payload) {
  return request(`/transcriptions/${id}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function deleteTranscription(id) {
  return request(`/transcriptions/${id}`, {
    method: "DELETE",
  });
}

export async function transcribePcmFile(pcmBuffer, language = "hi-en") {
  const params = new URLSearchParams({ language });
  return request(`/transcribe-pcm?${params.toString()}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: pcmBuffer,
  });
}
