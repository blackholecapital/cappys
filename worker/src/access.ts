import { createRemoteJWKSet, jwtVerify } from "jose";
import { error } from "./http";

let cached: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;
export async function requireOwner(request: Request, env: Env): Promise<Response | undefined> {
  const issuer = String(env.ACCESS_ISSUER || "");
  const audience = String(env.ACCESS_AUD || "");
  if (!issuer || !audience)
    return error("Owner sign-in needs to be configured for this workspace.", 503);
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return error("Sign in to Cappy’s workspace to continue.", 401);
  if (request.method !== "GET") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== env.ALLOWED_ORIGIN)
      return error("This action must start from the workspace.", 403);
  }
  if (cached?.issuer !== issuer)
    cached = { issuer, keys: createRemoteJWKSet(new URL(issuer + "/cdn-cgi/access/certs")) };
  try {
    const { payload } = await jwtVerify(token, cached.keys, {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub", "email"],
    });
    if (typeof payload.email !== "string" || !payload.email.trim())
      return error("Owner sign-in required.", 403);
  } catch {
    return error("Your sign-in expired. Reopen the workspace to sign in.", 401);
  }
}
