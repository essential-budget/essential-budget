import { render, screen } from "@testing-library/react";
import { it, expect } from "vitest";
import { App } from "../src/App.js";
import { createLocaleSession } from "../src/localization.js";

it.each(["web", "desktop"] as const)(
  "renders the shared accessible %s shell",
  async (runtime) => {
    const session = await createLocaleSession({
      store: { read: () => undefined, write: () => {} },
      browserLanguage: "en",
      timeZone: "UTC",
      development: false,
      reportMissing: () => {},
    });
    render(<App runtime={runtime} session={session} />);
    expect(
      screen.getByRole("heading", { name: "Essential Budget", level: 1 }),
    ).toBeVisible();
    expect(screen.getByRole("main")).toBeInTheDocument();
    session.dispose();
  },
);
