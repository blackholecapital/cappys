import { useEffect, useRef, useState } from "react";
import { CalendarDays, FilePenLine, Mic, Send, Settings2, Video } from "lucide-react";
import { officeRequest } from "./officeRequest";
import type { Customer } from "../../shared/model";
import type { Editor } from "./Forms";
import { api, ErrorLine, jsonBody, ShopBadge, useAction } from "./ui";

type Speech = {
  start: () => void;
  abort: () => void;
  onresult: ((e: { results: { transcript: string }[][] }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  lang: string;
};
export default function Assistant({
  edit,
  configured,
  avatar,
  customers,
}: {
  customers: Customer[];
  edit: (v: Editor) => void;
  configured: boolean;
  avatar: boolean;
}) {
  const [message, setMessage] = useState(""),
    [history, setHistory] = useState<{ ask: string; reply: string }[]>([]),
    [listening, setListening] = useState(false),
    [voiceHint, setVoiceHint] = useState(""),
    [video, setVideo] = useState("");
  const { busy, error, run } = useAction(),
    rec = useRef<Speech | null>(null);
  useEffect(
    () => () => {
      rec.current?.abort();
    },
    [],
  );
  function dictate() {
    if (listening) {
      rec.current?.abort();
      return;
    }
    const w = window as Window & {
        SpeechRecognition?: new () => Speech;
        webkitSpeechRecognition?: new () => Speech;
      },
      Engine = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Engine) {
      setVoiceHint("Use the microphone on your phone keyboard, or type your message.");
      return;
    }
    const r = new Engine();
    r.lang = "en-US";
    rec.current = r;
    r.onresult = (e) => {
      setMessage((s) => (s + " " + e.results[0][0].transcript).trim());
      setVoiceHint("Review your words, then send.");
    };
    r.onerror = () => setVoiceHint("Use your keyboard to type or dictate.");
    r.onend = () => setListening(false);
    try {
      r.start();
      setListening(true);
    } catch {
      setVoiceHint("Use your keyboard to type or dictate.");
    }
  }
  return (
    <section className="panel assistant">
      <div className="assistant-head">
        {avatar ? <img src="/api/media/avatar" alt="Office assistant" /> : <ShopBadge />}
        <div>
          <h2>Office assistant</h2>
          <small>{configured ? "Chat runtime configured" : "Chat service awaiting setup"}</small>
        </div>
        <a className="icon-btn" href="#settings" aria-label="Assistant settings">
          <Settings2 />
        </a>
      </div>
      <div className="chat-log" aria-live="polite">
        {history.length ? (
          history.map((h, i) => (
            <div key={i}>
              <p className="question">{h.ask}</p>
              <p className="answer">{h.reply}</p>
            </div>
          ))
        ) : (
          <>
            <h3>What’s on the workbench?</h3>
            <p>
              Try “write an invoice for $85” or “book a visit.” You can review the details before
              saving.
            </p>
          </>
        )}
      </div>
      <div className="actions wrap">
        <button className="subtle" onClick={() => edit({ type: "estimate" })}>
          <FilePenLine size={17} />
          Draft an estimate
        </button>
        <button className="subtle" onClick={() => edit({ type: "appointment" })}>
          <CalendarDays size={17} />
          Book a visit
        </button>
        <button
          className="subtle"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const r = await api<{ join_url?: string }>(
                "/api/video/session",
                jsonBody("POST", {}),
              );
              if (!r.join_url || !r.join_url.startsWith("https://"))
                throw new Error("Video is awaiting a configured session provider.");
              setVideo(r.join_url);
            })
          }
        >
          <Video size={17} />
          Start video
        </button>
      </div>
      {video && (
        <a href={video} target="_blank" rel="noreferrer">
          Join video session
        </a>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          const ask = message.trim();
          if (!ask) return;
          const action = officeRequest(ask, customers);
          if (action) {
            setMessage("");
            if (action.type === "record") {
              window.location.hash = "customers/" + encodeURIComponent(action.id);
              return;
            }
            edit(action);
            return;
          }
          void run(async () => {
            const r = await api<{ reply: string }>(
              "/api/assistant/message",
              jsonBody("POST", { message: ask }),
            );
            setHistory((h) => [...h, { ask, reply: r.reply }]);
            setMessage("");
          });
        }}
      >
        <label className="sr-only" htmlFor="chat-message">
          Message to the office assistant
        </label>
        <input
          id="chat-message"
          required
          value={message}
          maxLength={4000}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Ask about a job, customer or bill…"
        />
        <button
          type="button"
          className="icon-btn"
          aria-label="Dictate message"
          aria-pressed={listening}
          onClick={dictate}
        >
          <Mic />
        </button>
        <button className="primary" disabled={busy || !message.trim()}>
          <Send size={16} />
          Send
        </button>
      </form>
      <ErrorLine text={error} />
      {voiceHint && <p role="status">{voiceHint}</p>}
    </section>
  );
}
