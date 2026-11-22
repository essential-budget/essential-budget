import { isPlatform } from "@ionic/react";
import { useEffect, useState } from "react";

/** Follow the report layout's device/viewport mode, independently of plot width. */
export function useReportMobile() {
  const read = () =>
    isPlatform("mobile") || isPlatform("mobileweb") || window.innerWidth <= 768;
  const [mobile, setMobile] = useState(read);
  useEffect(() => {
    const update = () => setMobile(read());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return mobile;
}
