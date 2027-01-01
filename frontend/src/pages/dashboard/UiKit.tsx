// Development only (/dashboard/_kit): the shared page pieces side by side,
// to look at and audit them before the tabs use them. Not in the build.
import { useState } from "react";
import { ControlBar } from "../../components/ui/ControlBar";
import { PageHeader } from "../../components/ui/PageHeader";
import { Section } from "../../components/ui/Section";
import { SectionNav } from "../../components/ui/SectionNav";
import { ShareLink } from "../../components/ui/ShareLink";
import { StatTile } from "../../components/ui/StatTile";
import { Verdict } from "../../components/ui/Verdict";
import { Callout } from "../../components/ui/Callout";

const SECTIONS = [
  { id: "kit-verdicts", label: "Verdicts" },
  { id: "kit-tiles", label: "Tiles" },
  { id: "kit-controls", label: "Controls" },
  { id: "kit-long", label: "A long section" },
];

export function UiKit() {
  const [season, setSeason] = useState("kiremt");
  const [layer, setLayer] = useState("pct");
  const [base, setBase] = useState("1991");
  const changed = (layer !== "pct" ? 1 : 0) + (base !== "1991" ? 1 : 0);
  return (
    <div className="tabpanel">
      <PageHeader
        title="Shared page pieces"
        summary="Every piece a tab is built from, with made-up figures, to check the look, the keyboard and the contrast."
        meta="Development build only · not in the production site"
        actions={<ShareLink />}
        howTo={
          <>
            <p>The long introduction a tab has today goes here, closed until the reader opens it.</p>
            <Callout title="Reading the tab.">The note that sits at the foot of a tab today moves here too.</Callout>
          </>
        }
      />
      <Verdict tone="dry" kicker="Drier than normal" asOf="21 December 2026">
        Kiremt 2026 ended at 78% of normal for Ethiopia, the 9th driest of 46.
      </Verdict>

      <SectionNav items={SECTIONS} />

      <Section id="kit-verdicts" title="Verdicts" hint="Dry, wet, neutral and loading">
        <Verdict tone="wet" kicker="Wetter than normal" asOf="1 January 2027" label="Wet example">Bega 2026 has had 124% of its normal rain so far.</Verdict>
        <Verdict tone="neutral" asOf="1 January 2027" label="Neutral example">No clear lean: the outlook gives each tercile about a third.</Verdict>
        <Verdict loading label="Loading example" />
      </Section>

      <Section id="kit-tiles" title="Tiles" hint="Value first (dashboard) and label first (landing)">
        <div className="rain-stats">
          <StatTile value="78%" label="of normal so far (312 of 400 mm)" tone="dry" />
          <StatTile value="9 of 46" label="from the driest season" swatch="#c1552f" />
          <StatTile value="124%" label="of normal at the end, if the rest is normal" tone="wet" />
          <StatTile value="–" label="not yet known" sub="waits for the 21–31 Dec dekad" />
        </div>
        <div className="tiles" style={{ marginTop: 14 }}>
          <StatTile labelFirst label="Rain so far" value="78%" sub="of normal, Ethiopia average" tone="dry" />
          <StatTile labelFirst label="Onset" value="12%" sub="of the area started late" tone="neutral" />
        </div>
      </Section>

      <Section id="kit-controls" title="Controls" hint="Main controls in sight, the rest behind More options">
        <ControlBar
          className="sst-controls"
          summary={`${season === "kiremt" ? "Kiremt" : "Belg"} 2026 · Amhara`}
          changed={changed}
          more={
            <>
              <div className="control-field sst-control-narrow">
                <label>Map shows</label>
                <div className="scope-toggle" role="group" aria-label="Map shows">
                  <button className={layer === "pct" ? "active" : ""} aria-pressed={layer === "pct"} onClick={() => setLayer("pct")}>% of normal</button>
                  <button className={layer === "tercile" ? "active" : ""} aria-pressed={layer === "tercile"} onClick={() => setLayer("tercile")}>Tercile</button>
                </div>
              </div>
              <div className="control-field">
                <label htmlFor="kit-base">Normal period</label>
                <select id="kit-base" className="control-select" value={base} onChange={(e) => setBase(e.target.value)}>
                  <option value="1991">1991–2020</option>
                  <option value="1981">1981–2010</option>
                </select>
              </div>
            </>
          }
        >
          <div className="control-field sst-control-narrow">
            <label>Season</label>
            <div className="scope-toggle" role="group" aria-label="Season">
              <button className={season === "belg" ? "active" : ""} aria-pressed={season === "belg"} onClick={() => setSeason("belg")}>Belg</button>
              <button className={season === "kiremt" ? "active" : ""} aria-pressed={season === "kiremt"} onClick={() => setSeason("kiremt")}>Kiremt</button>
            </div>
          </div>
          <div className="control-field">
            <label htmlFor="kit-year">Year</label>
            <select id="kit-year" className="control-select" defaultValue="2026">
              <option>2026</option>
              <option>2025</option>
            </select>
          </div>
        </ControlBar>
      </Section>

      <Section id="kit-long" title="A long section" hint="So the menu has somewhere to scroll">
        <div className="card" style={{ minHeight: 1400 }}>
          <p>Scroll to see the tab row and this page's menu stay on screen while the top bar and the group row scroll away.</p>
        </div>
      </Section>
    </div>
  );
}
