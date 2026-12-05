import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { assessmentSchema, submissionSchema } from "../tutoring/schemas";
import { createRun, evaluateTransition } from "../tutoring/policy";
import type { RunState } from "../tutoring/types";

export const MAX_SUBMISSION_LENGTH = 3000;
export const MAX_TOKEN_LENGTH = 65_536;
export const RUN_TTL_MS = 30 * 60 * 1000;
const aad = Buffer.from("thinkstep-run-v1");
export const boundedSubmissionSchema = submissionSchema.refine(
  s => s.kind !== "message" || s.text.length <= MAX_SUBMISSION_LENGTH, "Submission too long");
const payloadSchema = z.strictObject({
  version: z.literal(1),
  runId: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  turnVersion: z.number().int().min(0).max(3).optional(),
  issuedAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
  turns: z.array(z.strictObject({ submission: boundedSubmissionSchema,
    assessment: z.union([assessmentSchema, z.strictObject({ outcome: z.literal("empty") })]),
  })).max(3),
});
export class TokenError extends Error {
  constructor(readonly code: "configuration" | "invalid_token" | "expired_token") { super(code); }
}
function key(): Buffer {
  const secret = process.env.RUN_STATE_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) throw new TokenError("configuration");
  return Buffer.from(secret, "hex");
}
export function newRunId(): string {
  return randomBytes(16).toString("hex");
}
export function sealRun(run: RunState, issuedAt = Date.now(), runId = newRunId()): string {
  // Store bounded private history, not authoritative solution material or counters.
  // Counters are reconstructed exclusively by replay through the existing policy.
  const payload = payloadSchema.parse({
    version: 1,
    runId,
    turnVersion: run.turns.length,
    issuedAt,
    expiresAt: issuedAt + RUN_TTL_MS,
    turns: run.turns,
  });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const token = ["v1", iv.toString("base64url"), ciphertext.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
  if (token.length > MAX_TOKEN_LENGTH) throw new TokenError("invalid_token");
  return token;
}
export function openRun(token: string, now = Date.now()): { run: RunState; runId: string; issuedAt: number; expiresAt: number } {
  const secret = key();
  try {
    if (token.length > MAX_TOKEN_LENGTH || !/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw new Error();
    const [, ivText, bodyText, tagText] = token.split(".");
    const iv = Buffer.from(ivText, "base64url"), body = Buffer.from(bodyText, "base64url"), tag = Buffer.from(tagText, "base64url");
    if (iv.length !== 12 || tag.length !== 16 || [iv, body, tag].some((b, i) => b.toString("base64url") !== [ivText, bodyText, tagText][i])) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", secret, iv);
    decipher.setAAD(aad); decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(body), decipher.final()]);
    const payload = payloadSchema.parse(JSON.parse(plaintext.toString("utf8")));
    if (payload.issuedAt > now || payload.expiresAt !== payload.issuedAt + RUN_TTL_MS) throw new Error();
    if (payload.turnVersion !== undefined && payload.turnVersion !== payload.turns.length) throw new Error();
    if (now >= payload.expiresAt) throw new TokenError("expired_token");
    let run = createRun();
    for (const turn of payload.turns) {
      const next = evaluateTransition(run, turn.submission, turn.assessment);
      if (!next.accepted || JSON.stringify(next.run.turns.at(-1)?.assessment) !== JSON.stringify(turn.assessment)) throw new Error();
      run = next.run;
    }
    return { run, runId: payload.runId ?? newRunId(), issuedAt: payload.issuedAt, expiresAt: payload.expiresAt };
  } catch (error) {
    if (error instanceof TokenError) throw error;
    throw new TokenError("invalid_token");
  }
}
