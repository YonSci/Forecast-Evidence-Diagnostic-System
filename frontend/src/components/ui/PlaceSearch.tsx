import { useEffect, useId, useRef, useState } from "react";
import { loadTowns, searchTowns, type Town, type TownMatch } from "../../lib/towns";

/**
 * "Find a town": type a few letters, pick from the list with the arrow keys
 * and Enter (or a click), and the page shows that town's location, as a map
 * click would. The town list downloads the first time the box is used.
 * The ARIA combobox pattern: the input keeps focus, the list is announced.
 */
export function PlaceSearch({ onPick, label = "Find a town" }: { onPick: (town: Town) => void; label?: string }) {
  const id = useId();
  const [text, setText] = useState("");
  const [towns, setTowns] = useState<Awaited<ReturnType<typeof loadTowns>> | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const load = () => {
    if (towns || failed) return;
    loadTowns().then(setTowns, () => setFailed(true));
  };
  const matches: TownMatch[] = towns ? searchTowns(towns, text) : [];
  const show = open && text.trim().length > 0;

  useEffect(() => setActive(0), [text]);

  const pick = (m: TownMatch) => {
    onPick(m.town);
    setText("");
    setOpen(false);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (matches.length) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
    } else if (e.key === "Enter") {
      if (show && matches[active]) {
        e.preventDefault();
        pick(matches[active]);
      }
    } else if (e.key === "Escape") {
      if (show) {
        e.preventDefault();
        setOpen(false);
      } else setText("");
    }
  };

  const status = !show
    ? ""
    : failed
      ? "The town list could not load. Check the connection, or click the map instead."
      : !towns
        ? "Loading the town list…"
        : matches.length === 0
          ? "No town by that name. Try another spelling, or click the map."
          : `${matches.length} ${matches.length === 1 ? "town" : "towns"} found; use the arrow keys and Enter to pick.`;

  return (
    <div className="place-search">
      <label htmlFor={`${id}-input`}>{label}</label>
      <input
        ref={input}
        id={`${id}-input`}
        className="control-select place-search-input"
        type="search"
        placeholder="e.g. Gondar, Hawassa, Jijiga"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={show && matches.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={show && matches[active] ? `${id}-opt-${active}` : undefined}
        aria-describedby={`${id}-status`}
        value={text}
        onFocus={load}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          load();
        }}
        onKeyDown={onKey}
        onBlur={() => setOpen(false)}
      />
      <div className="place-search-pop" hidden={!show || matches.length === 0}>
      <ul id={`${id}-list`} role="listbox" aria-label="Towns" className="place-search-list">
        {matches.map((m, i) => (
          <li
            key={`${m.town.name}|${m.town.lat}|${m.town.lon}`}
            id={`${id}-opt-${i}`}
            role="option"
            aria-selected={i === active}
            className={i === active ? "active" : undefined}
            onMouseDown={(e) => e.preventDefault()} // keep focus in the input
            onMouseEnter={() => setActive(i)}
            onClick={() => pick(m)}
          >
            <b>{m.town.name}</b>
            <span className="hint">
              {m.town.region ?? "contested area"}
              {m.via && ` · also ${m.via}`}
            </span>
          </li>
        ))}
      </ul>
      <p className="place-search-credit hint">Towns: Wikidata, GeoNames (CC BY 4.0)</p>
      </div>
      <span id={`${id}-status`} className="sr-only" aria-live="polite">{status}</span>
      {show && (failed || !towns || matches.length === 0) && <p className="hint place-search-note">{status}</p>}
    </div>
  );
}
