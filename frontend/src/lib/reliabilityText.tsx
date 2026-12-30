import type { ReactNode } from "react";
import { VERDICT_TEXT } from "./reliability";
import type { Verdict } from "./reliability";

/** The chart's words, so a translated tab can pass its own (English by default). */
export interface RelChartText {
  summary: (label: string, points: string[]) => string;
  point: (given: number, came: number, range: string | null, verdict: string) => string;
  xLabel: string;
  tipTitle: (lo: number, hi: number) => string;
  tipGiven: (n: number, seasons: number, mean: number) => string;
  tipCame: (came: number, range: string | null) => ReactNode;
  verdicts: Record<Verdict, string>;
  legGroup: string;
  legFew: string;
  legRange: string;
  legDiagonal: string;
  legThird: string;
}

export const REL_CHART_EN: RelChartText = {
  summary: (label, points) => `Reliability of the outlook's chances, ${label}: ${points.join("; ")}.`,
  point: (given, came, range, v) => `given about ${given}%, came ${came}%${range == null ? "" : ` (90% range ${range}), ${v}`}`,
  xLabel: "Chance given (average in the group)",
  tipTitle: (lo, hi) => `Chances of ${lo}–${hi}%`,
  tipGiven: (n, seasons, mean) => `${n} given, in ${seasons} seasons · average ${mean}%`,
  tipCame: (came, range) => (
    <>That category came <strong>{came}%</strong> of the time{range != null && <> (90% range {range})</>}</>
  ),
  verdicts: VERDICT_TEXT,
  legGroup: "A group of chances",
  legFew: "Fewer than 5 seasons",
  legRange: "90% range of how often it came",
  legDiagonal: "Chances meant what they said",
  legThird: "A third (no information)",
};
