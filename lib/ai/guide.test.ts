import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./provider", async importOriginal => ({
  ...await importOriginal<typeof import("./provider")>(),
  generateJson: vi.fn(),
}));
import { generateJson } from "./provider";
import { guide } from "./guide";
import { createRun, evaluateTransition } from "../tutoring/policy";

const generate = vi.mocked(generateJson);

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("guidance validation and diagnostics", () => {
  it("accepts terminal summaries that quote learner trace values and use 'and' in one nextStep", async () => {
    const text = "low 0 high 8 mid 4 value 23 set low 5; mid 6 value 38 set high 5; mid 5 value 31 index 5 3 inspected";
    const t = evaluateTransition(
      createRun(),
      { kind: "message", text },
      { outcome: "correct", evidence: [{ quote: "mid 4 value 23 set low 5" }] },
    );
    generate.mockResolvedValueOnce({
      guidance: "You traced all three middle elements (23, 38, and 31) accurately.",
      evidenceQuotes: ["mid 4 value 23 set low 5"],
      summary: {
        explanation: 'You correctly wrote "mid 4 value 23 set low 5" and completed the search to 31 without hints.',
        nextStep: "Practice explaining why low and high shrink by half after each comparison.",
      },
    });
    const res = await guide(t);
    expect(res.source).toBe("gemini");
    expect(res.fallback).toBe(false);
    expect(res.fallbackReason).toBeUndefined();
    expect(res.response.action).toMatchObject({
      kind: "summary",
      summary: {
        label: "Demonstrated Understanding",
        nextStep: "Practice explaining why low and high shrink by half after each comparison.",
      },
    });
  });

  it("accepts active Level 1 hints referencing iteration-1 numbers while blocking solution reveals", async () => {
    const text = "At mid 4, value 23, I set high to 3.";
    const t = evaluateTransition(
      createRun(),
      { kind: "message", text },
      {
        outcome: "incorrect",
        uncertainty: "none",
        evidence: [{ quote: "set high to 3" }],
        gaps: [{ kind: "comparison_direction", step: 1, evidenceIndices: [0] }],
      },
    );
    generate.mockResolvedValueOnce({
      guidance: "At mid 4 with value 23, why would 31 be on the left or right side?",
      evidenceQuotes: ["set high to 3"],
      summary: null,
    });
    const res = await guide(t);
    expect(res.source).toBe("gemini");
    expect(res.fallback).toBe(false);
  });

  it("accepts whitespace-normalized quotes from learner submissions", async () => {
    const text = "At mid 4   I set   high to 3";
    const t = evaluateTransition(
      createRun(),
      { kind: "message", text },
      {
        outcome: "incorrect",
        uncertainty: "none",
        evidence: [{ quote: "set   high to 3" }],
        gaps: [{ kind: "comparison_direction", step: 1, evidenceIndices: [0] }],
      },
    );
    generate.mockResolvedValueOnce({
      guidance: "Which half of a sorted array can contain 31 when 23 is smaller?",
      evidenceQuotes: ["set high to 3"],
      summary: null,
    });
    const res = await guide(t);
    expect(res.source).toBe("gemini");
    expect(res.fallback).toBe(false);
  });

  it("diagnoses fallback reasons for unsupported evidence, multi-step nextStep, hint format, and solution leaks", async () => {
    const text = "At mid 4 I see 23 so I set high to 3.";
    const t = evaluateTransition(
      createRun(),
      { kind: "message", text },
      {
        outcome: "incorrect",
        uncertainty: "none",
        evidence: [{ quote: "set high to 3" }],
        gaps: [{ kind: "comparison_direction", step: 1, evidenceIndices: [0] }],
      },
    );

    generate.mockResolvedValueOnce({
      guidance: "Which half?",
      evidenceQuotes: ["fabricated quote"],
      summary: null,
    });
    expect(await guide(t)).toMatchObject({ fallback: true, fallbackReason: "unsupported_evidence" });

    generate.mockResolvedValueOnce({
      guidance: "Move low to 5 because 31 is bigger?",
      evidenceQuotes: [],
      summary: null,
    });
    expect(await guide(t)).toMatchObject({ fallback: true, fallbackReason: "possible_solution_leak" });

    generate.mockResolvedValueOnce({
      guidance: "Look carefully at the middle value.",
      evidenceQuotes: [],
      summary: null,
    });
    expect(await guide(t)).toMatchObject({ fallback: true, fallbackReason: "hint_format" });

    const correctText = "low 0 high 8 mid 4 23 low 5 mid 6 38 high 5 mid 5 31 index 5 3 inspected";
    const tDone = evaluateTransition(
      createRun(),
      { kind: "message", text: correctText },
      { outcome: "correct", evidence: [{ quote: "mid 5 31" }] },
    );
    generate.mockResolvedValueOnce({
      guidance: "Well done.",
      evidenceQuotes: ["mid 5 31"],
      summary: {
        explanation: 'You traced "mid 5 31" accurately.',
        nextStep: "Practice binary search; then try a descending array.",
      },
    });
    expect(await guide(tDone)).toMatchObject({ fallback: true, fallbackReason: "multiple_next_steps" });
  });

  it("marks repeatedGap on Level 2 hints for the same misconception", async () => {
    const text = "I discarded the right half at mid 4.";
    const wrongAssessment = {
      outcome: "incorrect" as const,
      uncertainty: "none" as const,
      evidence: [{ quote: "discarded the right half" }],
      gaps: [{ kind: "comparison_direction" as const, step: 1 as const, evidenceIndices: [0] }],
    };
    const t1 = evaluateTransition(createRun(), { kind: "message", text }, wrongAssessment);
    const t2 = evaluateTransition(t1.run, { kind: "message", text }, wrongAssessment);
    generate.mockResolvedValueOnce({
      guidance: "In an ascending array, are values larger than 23 to the left or right of mid 4?",
      evidenceQuotes: ["discarded the right half"],
      summary: null,
    });
    const res = await guide(t2);
    expect(res.source).toBe("gemini");
    expect(generate.mock.calls[0][0].data).toMatchObject({
      trustedTask: { kind: "hint", level: 2, gap: "comparison_direction", repeatedGap: true },
    });
  });
});
