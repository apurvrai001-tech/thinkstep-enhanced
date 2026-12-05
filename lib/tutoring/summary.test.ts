import { describe, expect, it } from "vitest";
import { makeSummary } from "./summary";
import { summarySchema } from "./schemas";
import type { Turn } from "./types";

describe("evidence-grounded fallback summaries", () => {
  it("references verified learner evidence for Demonstrated Understanding", () => {
    const turns: Turn[] = [
      {
        submission: { kind: "message", text: "mid 4 holds 23 so set low = 5, mid 6 holds 38 so high = 5, mid 5 is 31" },
        assessment: { outcome: "correct", evidence: [{ quote: "mid 4 holds 23 so set low = 5" }] },
      },
    ];
    const summary = makeSummary("Demonstrated Understanding", "correct", null, 0, turns);
    expect(summarySchema.parse(summary)).toEqual(summary);
    expect(summary.explanation).toContain("mid 4 holds 23 so set low = 5");
    expect(summary.explanation).toContain("before any hint");
  });

  it("references verified evidence and gap for final unsuccessful runs", () => {
    const turns: Turn[] = [
      {
        submission: { kind: "message", text: "31 is greater than 23 so set high = 3" },
        assessment: {
          outcome: "incorrect",
          uncertainty: "none",
          evidence: [{ quote: "set high = 3" }],
          gaps: [{ kind: "comparison_direction", step: 1, evidenceIndices: [0] }],
        },
      },
    ];
    const summary = makeSummary("Getting Started", "final_unsuccessful", "comparison_direction", 2, turns);
    expect(summarySchema.parse(summary)).toEqual(summary);
    expect(summary.explanation).toContain("set high = 3");
    expect(summary.explanation).toContain("choosing which half to keep");
  });

  it("keeps solution_requested neutral without fabricating evidence", () => {
    const summary = makeSummary("Getting Started", "solution_requested", null, 0, []);
    expect(summarySchema.parse(summary)).toEqual(summary);
    expect(summary.explanation).toContain("requested the worked solution");
  });
});
