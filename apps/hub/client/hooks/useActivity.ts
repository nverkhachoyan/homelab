import { useMemo } from "react";
import type { ActivityCategory } from "../../server/types.js";
import { hubApi } from "../api";
import { filterActivity } from "../lib/activity";
import { useDebounced } from "./useDebounced";
import { usePolling } from "./usePolling";

const POLL_MS = 30_000;
const SEARCH_DEBOUNCE_MS = 350;

export type ActivityFilter = "all" | ActivityCategory;

export const ACTIVITY_FILTERS: { value: ActivityFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "home", label: "Home" },
  { value: "security", label: "Security" },
  { value: "system", label: "System" },
  { value: "notify", label: "Notify" },
];

export function useActivity(search = "", filter: ActivityFilter = "all") {
  const typed = search.trim();
  const settled = useDebounced(typed, SEARCH_DEBOUNCE_MS);
  const q = (typed && settled) || undefined;
  const category = filter === "all" ? undefined : filter;

  const fetcher = useMemo(
    () => (q || category ? () => hubApi.getActivity({ q, category }) : hubApi.getActivity),
    [q, category],
  );
  const { data, error } = usePolling(fetcher, POLL_MS, { topic: "activity" });
  const recent = usePolling(hubApi.getActivity, POLL_MS, { enabled: false }).data;
  return {
    events: data?.events ?? filterActivity(recent?.events ?? [], { q, category }),
    isLoading: !data && !error,
    error,
    q,
  };
}
