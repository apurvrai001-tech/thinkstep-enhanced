import "server-only";
import { z } from "zod";
import { assess } from "../ai/assess";
import { guide } from "../ai/guide";
import { ProviderError } from "../ai/provider";
import { exercise } from "../tutoring/exercise";
import { createRun, evaluateTransition } from "../tutoring/policy";
import { boundedSubmissionSchema, MAX_TOKEN_LENGTH, newRunId, openRun, RUN_TTL_MS, sealRun, TokenError } from "./run-token";

export const submitRequestSchema = z.strictObject({ token: z.string().min(1).max(MAX_TOKEN_LENGTH), submission: boundedSubmissionSchema });
export class TutorError extends Error {
  constructor(readonly code: string, readonly status: number, readonly retryable: boolean, message: string) { super(message); }
}
export function startRun() {
  const run = createRun();
  const now = Date.now();
  return { token: sealRun(run, now, newRunId()), expiresAt: now + RUN_TTL_MS, exercise,
    response: { status: "active" as const, submissionCount: 0, hintsUsed: 0,
      clarificationUsed: false, remainingSubmissions: 3, remainingHints: 2,
      workedSolutionAuthorized: false, summaryRequired: false } };
}
export async function submitRun(input: unknown, personalKey?: string) {
  const { token, submission } = submitRequestSchema.parse(input);
  const { run, runId, issuedAt, expiresAt } = openRun(token);
  if (run.status === "completed") throw new TutorError("run_completed", 409, false, "This run has ended. Start a new run.");
  if (submission.kind === "message" && [personalKey, process.env.GEMINI_API_KEY, process.env.RUN_STATE_SECRET]
    .some(secret => secret && submission.text.includes(secret)))
    throw new TutorError("invalid_request", 400, false, "Remove credentials from your answer.");
  const needsAssessment = submission.kind === "message" && Boolean(submission.text.trim());
  const assessment = needsAssessment && submission.kind === "message" ? await assess(run, submission.text, personalKey) : undefined;
  const transition = evaluateTransition(run, submission, assessment);
  const guidance = await guide(transition, personalKey);
  return { token: sealRun(transition.run, issuedAt, runId), expiresAt,
    response: guidance.response, guidance: guidance.guidance,
    source: {
      assessment: needsAssessment ? "gemini" as const : "rule_based" as const,
      guidance: guidance.source,
      fallback: guidance.fallback,
    } };
}
export function publicError(error: unknown): TutorError {
  if (error instanceof TutorError) return error;
  if (error instanceof z.ZodError) return new TutorError("invalid_request", 400, false, "Check the request format and submission length.");
  if (error instanceof TokenError) return error.code === "configuration"
    ? new TutorError("configuration", 503, false, "Server configuration is incomplete. No submission was consumed.")
    : new TutorError(error.code, 401, false, "This run token is invalid or expired. Start a new run.");
  if (error instanceof ProviderError) {
    const messages = { invalid_key: "Gemini rejected the selected key. Check its restrictions.", unsupported_model: "The configured Gemini model is unavailable.", configuration: "Gemini configuration is unavailable. No submission was consumed.",
      timeout: "The tutor timed out. Retry with the same run token; no submission was consumed.",
      quota: "Gemini quota is temporarily unavailable. Retry later with the same run token; no submission was consumed.",
      unavailable: "The tutor is temporarily unavailable. Retry with the same run token; no submission was consumed.",
      invalid_output: "The tutor could not validate its assessment. Retry with the same run token; no submission was consumed." };
    return new TutorError(error.code, error.code === "quota" ? 429 : error.code === "timeout" ? 504 : 503,
      !["invalid_key", "configuration", "unsupported_model"].includes(error.code), messages[error.code]);
  }
  return new TutorError("internal_error", 500, true, "The request could not be completed. Keep your current run token and retry.");
}

// Type-only imports are safe for the future client workspace.
export type StartResponse = ReturnType<typeof startRun>;
export type SubmitResponse = Awaited<ReturnType<typeof submitRun>>;
export type SubmitRequest = z.infer<typeof submitRequestSchema>;
