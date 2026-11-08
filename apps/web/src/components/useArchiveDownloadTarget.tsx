import { useId } from "react";

/** Keep the validated, same-origin attachment navigation inside an owned frame.
 * A script-sandboxed frame cannot use the download service worker in WebKit. */
export function useArchiveDownloadTarget(title: string) {
  const target = `archive-download-${useId()}`;
  return {
    target,
    frame: <iframe hidden name={target} title={title} src="about:blank" />,
  };
}
