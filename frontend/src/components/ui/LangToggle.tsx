import { setLang, useLang, useT } from "../../i18n";

/** English / Amharic. The button names the other language, in that language. */
export function LangToggle() {
  const lang = useLang();
  const t = useT();
  const other = lang === "am" ? "en" : "am";
  return (
    <button type="button" className="btn btn-ghost btn-sm lang-btn" onClick={() => setLang(other)} title={t.langOtherName}>
      <span className="sr-only">{t.langLabel}: </span>
      <span lang={other}>{t.langOther}</span>
    </button>
  );
}
