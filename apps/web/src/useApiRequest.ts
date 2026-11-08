import { useCallback, useEffect, useRef } from "react";
import { useIonToast } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  errorTranslationKey,
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/platform";
export interface ApiCallOptions {
  correlationId: string;
  optimistic: boolean;
  signal: AbortSignal;
}
export type ApiResult<T> =
  | { ok: true; data: T; error: null }
  | { ok: false; data: null; error: PlatformError; offline: boolean };
export interface ApiRequestOptions<T> {
  context: string;
  successMessage?: string | ((data: T) => string);
  showErrorToast?: boolean;
  checkOffline?: boolean;
  optimistic?: boolean;
  signal?: AbortSignal;
  onSuccess?: (data: T) => void;
  onError?: (error: PlatformError, offline: boolean) => void;
  /** Fetch current authorized data for resolution; errors never contain raw rows. */
  onVersionConflict?: (error: PlatformError) => void;
  onSettled?: () => void;
}

/** Shared modal/result API; committed RPC responses confirm writes. */
export function useApiRequest() {
  const { t } = useTranslation();
  const [present] = useIonToast();
  const mounted = useRef(true);
  const controllers = useRef(new Set<AbortController>());
  useEffect(() => {
    mounted.current = true;
    const active = controllers.current;
    return () => {
      mounted.current = false;
      for (const controller of active) controller.abort();
      active.clear();
    };
  }, []);
  const request = useCallback(
    async <T>(
      apiCall: (options: ApiCallOptions) => Promise<T>,
      options: ApiRequestOptions<T>,
    ): Promise<ApiResult<T>> => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      controllers.current.add(controller);
      let dispatched = false;
      let offline = false;
      const observe = (callback: () => void) => {
        try {
          callback();
        } catch {
          /* Observer failures do not alter the request outcome. */
        }
      };
      const toast = (message: string, color: string) => {
        if (mounted.current)
          void present({ message, color, duration: 4000 }).catch(() => {});
      };
      try {
        if (!mounted.current || options.signal?.aborted)
          throw platformError("cancelled");
        offline = options.checkOffline !== false && navigator.onLine === false;
        if (offline) throw platformError("retry_later");
        const callOptions = {
          signal: controller.signal,
          correlationId: crypto.randomUUID(),
          optimistic: options.optimistic ?? false,
        };
        dispatched = true;
        const data = await apiCall(callOptions);
        if (mounted.current && !controller.signal.aborted) {
          observe(() => {
            if (options.successMessage)
              toast(
                typeof options.successMessage === "function"
                  ? options.successMessage(data)
                  : options.successMessage,
                "success",
              );
          });
          observe(() => options.onSuccess?.(data));
        }
        return { ok: true, data, error: null };
      } catch (failure) {
        const parsed = platformErrorSchema.safeParse(failure);
        const error = parsed.success
          ? parsed.data
          : platformError(
              dispatched ? "transport_outcome_unknown" : "invalid_input",
            );
        if (mounted.current && !controller.signal.aborted) {
          const conflict =
            error.code === "version_conflict" && options.onVersionConflict;
          if (conflict) observe(() => conflict(error));
          else if (options.showErrorToast !== false)
            observe(() =>
              toast(t(errorTranslationKey(error), { ns: "errors" }), "danger"),
            );
          observe(() => options.onError?.(error, offline));
        }
        return { ok: false, data: null, error, offline };
      } finally {
        controllers.current.delete(controller);
        options.signal?.removeEventListener("abort", abort);
        controller.abort();
        observe(() => options.onSettled?.());
      }
    },
    [present, t],
  );
  const requestOrThrow = useCallback(
    async <T>(
      apiCall: (options: ApiCallOptions) => Promise<T>,
      options: ApiRequestOptions<T>,
    ): Promise<T> => {
      const result = await request(apiCall, options);
      if (!result.ok) throw result.error;
      return result.data;
    },
    [request],
  );
  return { request, requestOrThrow };
}
