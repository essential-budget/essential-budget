import { useIonRouter } from "@ionic/react";
import { useLocation } from "react-router-dom";
import { navigationTarget } from "@essential-budget/platform";

export function useNavigation() {
  const router = useIonRouter();
  const location = useLocation();
  const navigate = (path: string, replace = false) => {
    const target = navigationTarget(
      path,
      location.pathname + location.search + location.hash,
    );
    if (target)
      router.push(
        target,
        replace ? "none" : "forward",
        replace ? "replace" : "push",
      );
  };
  return {
    navigate,
    goBack: () => {
      if (router.canGoBack()) router.goBack();
      else navigate("/", true);
    },
  };
}
