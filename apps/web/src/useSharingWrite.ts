import { useEffect, useRef, useState } from "react";
import { platformError, type PlatformError } from "@essential-budget/platform";
import { useApiRequest } from "./useApiRequest.js";

/** UI lifetime never cancels or rewrites the session's original durable command. */
export function useSharingWrite(closed: () => boolean) {
  const { request } = useApiRequest(),
    mounted = useRef(true),
    active = useRef(false);
  const [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false),
    [failure, setFailure] = useState<PlatformError | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return {
    busy,
    saved,
    failure,
    reset() {
      setSaved(false);
      setFailure(null);
    },
    async perform(action: () => Promise<unknown>, signal?: AbortSignal) {
      if (active.current || closed()) throw platformError("retry_later");
      active.current = true;
      setBusy(true);
      setSaved(false);
      setFailure(null);
      try {
        const result = await request(action, {
          context: "budget-sharing",
          showErrorToast: false,
          ...(signal ? { signal } : {}),
          onSuccess: () => {
            if (!closed()) setSaved(true);
          },
          onError: (error) => {
            if (!closed()) setFailure(error);
          },
        });
        if (!result.ok) throw result.error;
        return mounted.current && !closed() && !signal?.aborted;
      } finally {
        active.current = false;
        if (mounted.current && !closed()) setBusy(false);
      }
    },
  };
}
