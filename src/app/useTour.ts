import { useCallback, useEffect, useRef, useState } from "react";
import type { Driver } from "driver.js";
import { useI18n } from "../i18n/useI18n";
import type { Theme } from "./preferences";

/** The guided tour, loaded only when it actually runs. */
export function useTour(theme: Theme, markTourDone: () => void) {
  const { t, language } = useI18n();
  const [active, setActive] = useState(false);
  const driverRef = useRef<Driver | null>(null);

  const start = useCallback(async () => {
    if (driverRef.current?.isActive()) driverRef.current.destroy();
    const [{ driver }] = await Promise.all([import("driver.js"), import("driver.js/dist/driver.css")]);

    const issuesSelector = document.querySelector(".issues") ? ".issues" : null;
    driverRef.current = driver({
      steps: [
        { popover: { title: t("tour.welcome.title"), description: t("tour.welcome.body") } },
        {
          element: ".left-panel",
          popover: { side: "right" as const, title: t("tour.config.title"), description: t("tour.config.body") }
        },
        ...(issuesSelector
          ? [
              {
                element: issuesSelector,
                popover: { side: "right" as const, title: t("tour.issues.title"), description: t("tour.issues.body") }
              }
            ]
          : []),
        {
          element: ".request-bar",
          popover: { side: "bottom" as const, title: t("tour.request.title"), description: t("tour.request.body") }
        },
        { element: ".react-flow", popover: { title: t("tour.canvas.title"), description: t("tour.canvas.body") } },
        {
          element: ".right-panel",
          popover: { side: "left" as const, title: t("tour.result.title"), description: t("tour.result.body") }
        },
        { element: ".topbar .menu", popover: { title: t("tour.toolbar.title"), description: t("tour.toolbar.body") } }
      ],
      popoverClass: theme === "light" ? "ngui-tour-popover ngui-tour-light" : "ngui-tour-popover",
      overlayColor: "#04060c",
      overlayOpacity: 0.6,
      stagePadding: 6,
      stageRadius: 8,
      showProgress: true,
      progressText: "{{current}} / {{total}}",
      nextBtnText: t("tour.next"),
      prevBtnText: t("tour.prev"),
      doneBtnText: t("tour.done"),
      closeBtnLabel: t("tour.close"),
      allowClose: true,
      disableActiveInteraction: true,
      onDestroyStarted: () => {
        markTourDone();
        driverRef.current?.destroy();
        setActive(false);
      }
    });
    driverRef.current.drive();
    setActive(true);
  }, [t, theme, markTourDone]);

  useEffect(() => {
    return () => driverRef.current?.destroy();
  }, []);

  return { active, start, language };
}
