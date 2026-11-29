// Run from the repository root with the two private input lines supplied on stdin.
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { newSalt, passwordHash } from "../shared/password.ts";

const [slot, databaseId] = process.argv.slice(2);
if (!["1", "2"].includes(slot) || !/^[a-f\d-]{36}$/i.test(databaseId || ""))
  throw Error("Provide owner slot 1 or 2 and the shop D1 ID.");
const [emailLine, password] = readFileSync(0, "utf8").split(/\r?\n/);
const email = emailLine.trim().toLowerCase();
if (
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
  email.length > 254 ||
  !password ||
  password.length < 6 ||
  password.length > 256
)
  throw Error("Enter a valid email and a password of 6–256 characters.");
const salt = newSalt(),
  key = await passwordHash(password, salt);
const dir = mkdtempSync(join(tmpdir(), "shop-owner-"));
try {
  const file = join(dir, "owner.sql");
  writeFileSync(
    file,
    "INSERT INTO owners(slot,email,salt,verifier) VALUES (" +
      slot +
      ",'" +
      email.replaceAll("'", "''") +
      "','" +
      salt +
      "','" +
      key.toString("hex") +
      "');",
    { mode: 0o600 },
  );
  const result = spawnSync(
    process.execPath,
    [
      resolve("node_modules/wrangler/bin/wrangler.js"),
      "d1",
      "execute",
      databaseId,
      "--remote",
      "--file",
      file,
      "--config",
      "worker/wrangler.toml",
      "--yes",
    ],
    { stdio: "ignore" },
  );
  if (result.status !== 0)
    throw Error(
      "Owner was not added. Check the database ID, existing owner slots and Cloudflare access.",
    );
  console.log("Owner access provisioned.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
