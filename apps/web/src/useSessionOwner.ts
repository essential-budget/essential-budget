import { useEffect, useState } from "react";
import type { BrowserSession } from "@essential-budget/platform";

/**
 * The recovery owner for one connection and identity. Sign-out shows the signed-out page before its
 * reply arrives, and the session refuses owners until then. That is waiting, not a failure.
 */
export function useSessionOwner<T>(
  controller: BrowserSession,
  key: string | null,
  current: (controller: BrowserSession) => T,
) {
  const [owned, setOwned] = useState<{ key: string; owner: T } | null>(null),
    [failure, setFailure] = useState<unknown>(null),
    [waiting, setWaiting] = useState(false),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    setOwned(null);
    setFailure(null);
    setWaiting(false);
    if (key === null) return;
    const finishing = controller.signOutInProgress();
    if (finishing) {
      let active = true;
      const again = () => {
        if (active) setRevision((value) => value + 1);
      };
      setWaiting(true);
      void finishing.then(again, again);
      return () => {
        active = false;
      };
    }
    try {
      setOwned({ key, owner: current(controller) });
    } catch (error) {
      setFailure(error);
    }
    return;
  }, [controller, key, current, revision]);
  return {
    owner: owned?.key === key ? owned.owner : null,
    failure,
    waiting,
    retry: () => setRevision((value) => value + 1),
  };
}
