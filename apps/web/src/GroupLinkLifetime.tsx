import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useBrowserSession } from "./BrowserSessionProvider.js";

/** Route lifetime is outside the cached group screen; departing drops transient capabilities. */
export function GroupLinkLifetime() {
  const links = useBrowserSession()?.groupLinks;
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname !== "/groups") links?.clear();
  }, [links, pathname]);
  return null;
}
