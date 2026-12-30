import { router, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback } from "react";
import { type SectionId, sectionHref } from "../sections";

/** Goes to a page, which finds the parameters with `useLinkParams`. */
export function openSection(id: SectionId, params: Record<string, string> = {}): void {
  router.navigate({ pathname: sectionHref(id), params });
}

export interface LinkParams {
  params: Record<string, string>;
  /** Forgets the parameters, so that they are acted on only once. */
  clear(): void;
}

/** What a link or a tapped notification asks the current page to show. */
export function useLinkParams(): LinkParams {
  const router = useRouter();
  const found = useLocalSearchParams();
  const params = Object.fromEntries(
    Object.entries(found).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const names = Object.keys(params).join();
  const clear = useCallback(() => {
    if (!names) return;
    router.setParams(Object.fromEntries(names.split(",").map((name) => [name, undefined])));
  }, [router, names]);
  return { params, clear };
}
