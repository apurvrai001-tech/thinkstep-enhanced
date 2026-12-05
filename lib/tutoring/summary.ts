import { summarySchema, type LearningSummary, type Misconception } from "./schemas";
import type { TerminationReason, Turn } from "./types";

const recommendations: Record<Misconception, string> = {
  incorrect_midpoint: "Practice calculating the middle index from the current low and high values.",
  index_value_confusion: "Practice matching each array index to the value stored there.",
  comparison_direction: "Practice choosing which half remains from comparing the middle value with the target.",
  boundary_update: "Practice updating low or high by one past the inspected middle index.",
  half_not_discarded: "Practice discarding the half that cannot contain the target after each comparison.",
  termination_condition: "Practice identifying the iteration at which the target is found.",
  inspection_count: "Practice counting one inspected middle element per iteration.",
  insufficient_reasoning: "Practice writing the boundary values and comparison decision at each iteration.",
  unknown: "Write one complete trace with the middle index and comparison at each iteration.",
};

const gapDescriptions: Record<Misconception, string> = {
  incorrect_midpoint: "calculating the middle index",
  index_value_confusion: "distinguishing array indices from stored values",
  comparison_direction: "choosing which half to keep after a comparison",
  boundary_update: "updating low or high past the middle index",
  half_not_discarded: "discarding the ruled-out half of the range",
  termination_condition: "identifying when the target is found",
  inspection_count: "counting each inspected middle element",
  insufficient_reasoning: "including all requested trace steps and counts",
  unknown: "tracing each boundary update and comparison",
};

function clipQuote(quote: string): string {
  const clean = quote.replace(/\s+/g, " ").trim();
  return clean.length > 90 ? `${clean.slice(0, 87)}...` : clean;
}

function latestEvidenceQuote(turns: readonly Turn[], preferGaps = false): { quote: string; gap: Misconception | null } | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const a = turns[i].assessment;
    if (!("evidence" in a) || a.evidence.length === 0) continue;
    if (preferGaps && (!("gaps" in a) || a.gaps.length === 0)) continue;
    const gap = "gaps" in a && a.gaps.length > 0 ? a.gaps[0].kind : null;
    const idx = "gaps" in a && a.gaps.length > 0 ? a.gaps[0].evidenceIndices[0] : 0;
    const quote = a.evidence[idx]?.quote ?? a.evidence[0]?.quote;
    if (quote) return { quote: clipQuote(quote), gap };
  }
  return null;
}

export function makeSummary(
  label: LearningSummary["label"],
  reason: TerminationReason,
  gap: Misconception | null,
  hintsUsed: number,
  turns: readonly Turn[] = [],
): LearningSummary {
  const latestQuote = latestEvidenceQuote(turns, false)?.quote ?? null;
  const gapEvidence = latestEvidenceQuote(turns, true);
  const resolvedGap = gap ?? gapEvidence?.gap ?? null;

  let explanation: string;
  if (reason === "correct") {
    if (latestQuote) {
      explanation = hintsUsed === 0
        ? `You demonstrated complete Binary Search reasoning before any hint, including "${latestQuote}".`
        : `After ${hintsUsed} hint(s), you corrected your trace and explained the complete search, including "${latestQuote}".`;
    } else {
      explanation = hintsUsed === 0
        ? "Your complete Binary Search trace was assessed as correct before any hint."
        : `After ${hintsUsed} hint(s), your revised trace demonstrated the complete Binary Search steps.`;
    }
  } else if (reason === "solution_requested") {
    explanation = gapEvidence?.quote
      ? `You requested the worked solution after starting with "${gapEvidence.quote}"; the full trace is provided for review.`
      : "You requested the worked solution before a complete practice trace was established.";
  } else {
    const quote = gapEvidence?.quote ?? latestQuote;
    if (quote && resolvedGap) {
      explanation = `Within three submissions, your reasoning ("${quote}") showed a gap in ${gapDescriptions[resolvedGap]}; the worked solution is provided.`;
    } else if (quote) {
      explanation = `Within three submissions, your reasoning ("${quote}") was incomplete; the worked solution is provided.`;
    } else {
      explanation = "No complete correct practice answer was established within three submissions; the worked solution is provided.";
    }
  }

  return summarySchema.parse({
    label,
    explanation,
    nextStep: resolvedGap === null && reason === "correct"
      ? "Explain why each discarded half cannot contain the target in your completed trace."
      : recommendations[resolvedGap ?? "unknown"],
  });
}
