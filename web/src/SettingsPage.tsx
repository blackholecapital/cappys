import { useState } from "react";
import {
  Phone,
  MessageSquare,
  CalendarDays,
  CreditCard,
  Mic,
  Image as ImageIcon,
  Radio,
} from "lucide-react";
import type { Settings, Connections } from "../../shared/model";
import { api, dateText, ErrorLine, jsonBody, useAction } from "./ui";

export default function SettingsPage({
  settings,
  connections,
  onSave,
}: {
  settings: Settings;
  connections: Connections;
  onSave: (s: string) => void;
}) {
  const [form, set] = useState(settings),
    [logo, setLogo] = useState<File>(),
    [avatar, setAvatar] = useState<File>();
  const { busy, error, run } = useAction();
  const desk = form.receptionist,
    assistant = form.assistant;
  const reception = (values: Partial<typeof desk>) =>
    set({ ...form, receptionist: { ...desk, ...values } });
  const persona = (values: Partial<typeof assistant>) =>
    set({ ...form, assistant: { ...assistant, ...values } });
  async function save() {
    await api("/api/settings", jsonBody("POST", form));
    for (const [file, name, path] of [
      [logo, "logo", "/api/settings/logo"],
      [avatar, "avatar", "/api/assistant/avatar"],
    ] as const) {
      if (file) {
        const data = new FormData();
        data.append(name, file);
        await api(path, { method: "POST", body: data });
      }
    }
    setLogo(undefined);
    setAvatar(undefined);
    onSave("Workspace settings saved.");
  }
  const state = (enabled: boolean, last: string | null) =>
    !enabled
      ? "Off"
      : last
        ? "Last received " + dateText(last, true)
        : "Waiting for first inbound event";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run(save);
      }}
    >
      <fieldset disabled={busy}>
        <div className="settings-grid">
          <section className="panel">
            <h2>
              <Radio />
              Reception desk
            </h2>
            <label>
              Business phone number
              <input
                type="tel"
                placeholder="+1…"
                value={desk.phone}
                onChange={(e) => reception({ phone: e.target.value.trim() })}
              />
            </label>
            <label className="switch">
              <Phone />
              <span>
                <b>Answer calls</b>
                <small>{state(desk.enabled, connections.last_call)}</small>
              </span>
              <input
                type="checkbox"
                checked={desk.enabled}
                onChange={(e) => reception({ enabled: e.target.checked })}
              />
            </label>
            <label>
              Phone greeting
              <textarea
                rows={2}
                required
                maxLength={480}
                value={desk.greeting}
                onChange={(e) => reception({ greeting: e.target.value })}
              />
            </label>
            <label className="switch">
              <MessageSquare />
              <span>
                <b>Reply to incoming texts</b>
                <small>{state(desk.sms, connections.last_sms)}</small>
              </span>
              <input
                type="checkbox"
                checked={desk.sms}
                onChange={(e) => reception({ sms: e.target.checked })}
              />
            </label>
            <label>
              Text acknowledgement
              <textarea
                rows={2}
                required
                maxLength={480}
                value={desk.sms_reply}
                onChange={(e) => reception({ sms_reply: e.target.value })}
              />
            </label>
            <label className="switch">
              <CalendarDays />
              <span>
                <b>Take appointment requests</b>
                <small>Review requested times on Home.</small>
              </span>
              <input
                type="checkbox"
                checked={desk.appointments}
                onChange={(e) => reception({ appointments: e.target.checked })}
              />
            </label>
            <label className="switch">
              <Mic />
              <span>
                <b>AI request sorting</b>
                <small>
                  {connections.assistant
                    ? "Sort caller and text requests by intent."
                    : "Available when the assistant runtime is connected."}
                </small>
              </span>
              <input
                type="checkbox"
                disabled={!connections.assistant}
                checked={desk.ai_triage}
                onChange={(e) => reception({ ai_triage: e.target.checked })}
              />
            </label>
            <details>
              <summary>Phone provider setup</summary>
              <p>Set the number’s incoming Voice and Messaging webhooks to HTTP POST.</p>
              {["voice", "sms"].map((v) => (
                <label key={v}>
                  {v === "voice" ? "Voice URL" : "Messaging URL"}
                  <input
                    readOnly
                    value={window.location.origin + "/twilio/" + v}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
              ))}
            </details>
          </section>
          <div className="settings-side">
            <section className="panel">
              <h2>
                <CreditCard />
                Payments
              </h2>
              <p>
                {connections.payments
                  ? "Stripe credentials configured. Payment receipts update Billing."
                  : "Cappy’s Stripe credentials are awaiting setup. You can issue invoices and record cash, checks, or transfers."}
              </p>
              <a
                className="subtle button"
                href="https://dashboard.stripe.com/"
                target="_blank"
                rel="noreferrer"
              >
                Open Stripe dashboard
              </a>
            </section>
            <section className="panel">
              <h2>
                <Mic />
                Office assistant
              </h2>
              <p>
                {connections.assistant ? "Chat runtime configured" : "Chat runtime awaiting setup"}
              </p>
              <label>
                Personality
                <textarea
                  rows={3}
                  maxLength={600}
                  value={assistant.personality}
                  onChange={(e) => persona({ personality: e.target.value })}
                />
              </label>
              <label>
                Assistant voice
                <select
                  value={assistant.voice}
                  onChange={(e) => persona({ voice: e.target.value })}
                >
                  <option value="vale">Vale · Warm</option>
                  <option value="marin">Marin · Calm</option>
                  <option value="cedar">Cedar · Direct</option>
                </select>
              </label>
              <label>
                Assistant portrait
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => setAvatar(e.target.files?.[0])}
                />
              </label>
            </section>
            <section className="panel">
              <h2>
                <ImageIcon />
                Shop logo
              </h2>
              <label>
                Original business artwork
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => setLogo(e.target.files?.[0])}
                />
              </label>
              <small>PNG, JPEG or WebP · Up to 5 MB</small>
            </section>
          </div>
        </div>
      </fieldset>
      <ErrorLine text={error} />
      <div className="form-actions">
        <button className="primary" disabled={busy}>
          {busy ? "Saving…" : "Save settings"}
        </button>
      </div>
    </form>
  );
}
