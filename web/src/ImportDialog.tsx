import { useMemo, useState } from "react";
import { FileUp, Upload } from "lucide-react";
import {
  fields,
  guessMapping,
  mapRow,
  normalizeRow,
  parseFile,
  type Field,
  type Mapping,
} from "../../shared/legacy";
import { api, ErrorLine, jsonBody, Modal, money, useAction } from "./ui";

async function decode(file: File) {
  if (file.size > 2000000)
    throw new Error("Choose a file under 2 MB or split the export into smaller files.");
  const b = new Uint8Array(await file.arrayBuffer());
  if ((b[0] === 255 && b[1] === 254) || (b[0] === 254 && b[1] === 255))
    return new TextDecoder(b[0] === 255 ? "utf-16le" : "utf-16be").decode(b);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return new TextDecoder("windows-1252").decode(b);
  }
}
type Issue = { record: number; reason: string };
export default function ImportDialog({
  close,
  changed,
}: {
  close: () => void;
  changed: () => void;
}) {
  const [data, setData] = useState<string[][]>([]),
    [map, setMap] = useState<Mapping>({}),
    [filename, setFilename] = useState(""),
    [progress, setProgress] = useState("");
  const [result, setResult] = useState<{
    imported: number;
    skipped: number;
    issues: Issue[];
  } | null>(null);
  const { busy, error, run } = useAction();
  const preview = useMemo(
    () =>
      data.slice(1).map((row, index) => {
        try {
          if (row.length !== data[0].length)
            throw new Error("Column count differs from the header.");
          const raw = mapRow(row, map);
          return { number: index + 2, raw, item: normalizeRow(raw) };
        } catch (e) {
          return { number: index + 2, reason: (e as Error).message };
        }
      }),
    [data, map],
  );
  const valid = preview.filter((p) => p.item);
  const issues =
    result?.issues ??
    preview.filter((p) => p.reason).map((p) => ({ record: p.number, reason: p.reason! }));
  async function choose(file: File) {
    const parsed = parseFile(await decode(file));
    setData(parsed);
    setMap(guessMapping(parsed[0]));
    setFilename(file.name);
    setResult(null);
    setProgress("");
  }
  async function commit() {
    const summary = { imported: 0, skipped: 0, issues: [...issues] };
    for (let i = 0; i < valid.length; i += 8) {
      setProgress(
        "Saving records " +
          (i + 1) +
          "–" +
          Math.min(i + 8, valid.length) +
          " of " +
          valid.length +
          "…",
      );
      const chunk = valid.slice(i, i + 8);
      const res = await api<{ imported: number; skipped: number; issues: Issue[] }>(
        "/api/imports/customers",
        jsonBody("POST", { rows: chunk.map((p) => p.raw) }),
      );
      summary.imported += res.imported;
      summary.skipped += res.skipped;
      summary.issues.push(
        ...res.issues.map((issue) => ({
          record: chunk[issue.record - 1].number,
          reason: issue.reason,
        })),
      );
    }
    setResult(summary);
    setProgress("");
    changed();
  }
  return (
    <Modal title="Import a billing export" close={close} busy={busy}>
      <p className="hint">
        Choose a CSV, tab-separated or semicolon-separated file. Review the columns before saving.
      </p>
      <label className="file-drop">
        <FileUp />
        <span>{filename || "Choose export file"}</span>
        <input
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/plain"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void run(() => choose(file));
            e.target.value = "";
          }}
        />
      </label>
      {data.length > 0 && !result && (
        <>
          <details>
            <summary>
              Match columns <span>{Object.keys(map).length} mapped</span>
            </summary>
            <p className="hint">
              Unmapped columns:{" "}
              {data[0].filter((_, i) => !Object.values(map).includes(i)).join(", ") || "None"}
            </p>
            <div className="fields mapping">
              {(Object.keys(fields) as Field[]).map((key) => (
                <label key={key}>
                  {fields[key][0]}
                  <select
                    disabled={busy}
                    value={map[key] ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      setMap((previous) => {
                        const next = { ...previous };
                        delete next[key];
                        if (v !== "") {
                          for (const k of Object.keys(next) as Field[])
                            if (next[k] === Number(v)) delete next[k];
                          next[key] = Number(v);
                        }
                        return next;
                      });
                    }}
                  >
                    <option value="">Skip</option>
                    {data[0].map((name, i) => (
                      <option key={i} value={i}>
                        {name || "Column " + (i + 1)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </details>
          <h3>Preview</h3>
          <p>
            {valid.length} valid · {issues.length} need review
          </p>
          <div className="rows">
            {valid.slice(0, 4).map((p) => (
              <div className="line-item" key={p.number}>
                <b>{p.item!.name}</b>
                <small>
                  {[
                    p.item!.invoice
                      ? money(p.item!.invoice) +
                        " invoice" +
                        (p.item!.credit
                          ? " · " + money(p.item!.invoice - p.item!.credit) + " due"
                          : "")
                      : "",
                    p.item!.recurring ? money(p.item!.recurring) + " " + p.item!.interval : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || "Customer only"}
                </small>
              </div>
            ))}
          </div>
          <p className="hint">
            Only valid rows will be saved. Imported recurring bills start pending.
          </p>
        </>
      )}
      {result && (
        <p className="success" role="status">
          {result.imported} records imported · {result.skipped} already imported ·{" "}
          {result.issues.length} need review
        </p>
      )}
      {issues.length > 0 && (
        <details open>
          <summary>Records needing review ({issues.length})</summary>
          <ul className="issues">
            {issues.map((i) => (
              <li key={i.record}>
                Record {i.record} · {i.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
      <ErrorLine text={error} />
      {busy && progress && <p role="status">{progress}</p>}
      {error && progress && (
        <p className="hint">Retry with this file. Previously saved rows will be skipped.</p>
      )}
      <div className="form-actions">
        <button className="subtle" disabled={busy} onClick={close}>
          {result ? "Done" : "Cancel"}
        </button>
        {!result && !!valid.length && (
          <button className="primary" disabled={busy} onClick={() => void run(commit)}>
            <Upload size={16} />
            {busy ? "Working…" : "Import " + valid.length + " valid records"}
          </button>
        )}
      </div>
    </Modal>
  );
}
