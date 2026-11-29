import { randomBytes, scrypt } from "node:crypto";

export const newSalt = () => randomBytes(16).toString("hex");

export function passwordHash(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      Buffer.from(salt, "hex"),
      32,
      { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });
}
