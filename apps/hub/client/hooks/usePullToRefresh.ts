import { useEffect, useRef, useState } from "react";
import { haptics } from "../lib/haptics";
import { useHubConnection } from "./useHubStatus";
import { useRefreshAll } from "./usePolling";

/** Shows the spinner only for a pull, not for every background poll. */
export function usePullToRefresh() {
  const refreshAll = useRefreshAll();
  const { refreshing: loading } = useHubConnection();
  const [pulled, setPulled] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (!pulled) return;
    if (loading) {
      started.current = true;
    } else if (started.current) {
      started.current = false;
      setPulled(false);
    }
  }, [pulled, loading]);

  const onRefresh = () => {
    haptics.tap();
    setPulled(true);
    refreshAll();
  };
  return { refreshing: pulled, onRefresh };
}
