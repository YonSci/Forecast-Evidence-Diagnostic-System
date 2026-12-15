import { useEffect, useState } from "react";
import { ApiError, getJson } from "../api/client";

interface FetchState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  /** Set while the server answered 503 and the request is being retried. */
  waiting?: boolean;
}

interface FetchOptions<T> {
  /** Fetch again in the background, keeping what is shown, while this holds. */
  refreshWhile?: (data: T) => boolean;
  /** Retry a 503 (the server is still preparing the answer) instead of failing. */
  retryUnavailable?: boolean;
}

const REFRESH_MS = 30_000;
const RETRY_MS = 15_000;
const MAX_RETRIES = 40; // ten minutes

/**
 * Fetches `path` (with optional query `params`) whenever the JSON-stringified
 * dependency key changes. Deliberately simple (no cache/retry library) --
 * the API surface here is small and every response is cheap to refetch.
 */
export function useFetch<T>(
  path: string | null,
  params?: Record<string, string | undefined>,
  options?: FetchOptions<T>,
): FetchState<T> {
  const [state, setState] = useState<FetchState<T>>({ data: null, loading: true, error: null });
  const depKey = JSON.stringify({ path, params });
  const refreshWhile = options?.refreshWhile;
  const retryUnavailable = options?.retryUnavailable ?? false;

  useEffect(() => {
    if (!path) {
      setState({ data: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    setState((s) => ({ ...s, loading: true, error: null }));

    const load = (background: boolean) => {
      getJson<T>(path, params)
        .then((data) => {
          if (cancelled) return;
          setState({ data, loading: false, error: null });
          if (refreshWhile?.(data)) timer = setTimeout(() => load(true), REFRESH_MS);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          if (retryUnavailable && err instanceof ApiError && err.status === 503 && retries < MAX_RETRIES) {
            retries += 1;
            if (!background) setState((s) => ({ ...s, loading: true, error: null, waiting: true }));
            timer = setTimeout(() => load(background), RETRY_MS);
            return;
          }
          // A failed background refresh keeps what is already shown.
          if (background) return;
          setState({ data: null, loading: false, error: err instanceof Error ? err.message : String(err) });
        });
    };
    load(false);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depKey]);

  return state;
}
