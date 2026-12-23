// The interface language: English or Amharic. Chosen with the switch in
// the top bar (kept on this device), or by ?lang=am / ?lang=en in a link;
// a browser set to Amharic starts in Amharic. Text from the server (the
// dashboard tabs' figures and sentences) stays in English for now.
import { useSyncExternalStore } from "react";
import { am } from "./am";
import { en, type Messages } from "./en";
import type { Lang } from "./format";

export { dateTime, longDate, months, regionName } from "./format";
export type { Lang };

const KEY = "lang";
const MESSAGES: Record<Lang, Messages> = { en, am };

function initial(): Lang {
  if (typeof window === "undefined") return "en";
  const q = new URLSearchParams(window.location.search).get("lang");
  if (q === "am" || q === "en") {
    try { localStorage.setItem(KEY, q); } catch { /* private mode */ }
    return q;
  }
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "am" || saved === "en") return saved;
  } catch { /* private mode */ }
  return navigator.languages?.some((l) => l.toLowerCase().startsWith("am")) ? "am" : "en";
}

let lang: Lang = initial();
const listeners = new Set<() => void>();

function apply() {
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}
apply();

export function setLang(next: Lang) {
  if (next === lang) return;
  lang = next;
  try { localStorage.setItem(KEY, next); } catch { /* private mode */ }
  apply();
  listeners.forEach((f) => f());
}

export function getLang(): Lang {
  return lang;
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => lang,
    () => lang,
  );
}

/** The messages in the current language. */
export function useT(): Messages {
  return MESSAGES[useLang()];
}

/** The messages for a language, outside React. */
export function messages(l: Lang = lang): Messages {
  return MESSAGES[l];
}

/** The type a page's Amharic messages must have: every key of its English ones. */
export type Shape<T> = { [K in keyof T]: T[K] extends (...a: infer A) => infer R ? (...a: A) => R : T[K] };

/**
 * A page's own messages (an { en, am } pair kept beside the page's other
 * text in i18n/tabs/), in the current language.
 */
export function useMsgs<T>(pair: { en: T; am: Shape<T> }): T {
  return (useLang() === "am" ? pair.am : pair.en) as T;
}
