import { render, screen } from "@testing-library/react";
import { it, expect } from "vitest";
import { App } from "../src/App.js";

it.each(["web", "desktop"] as const)(
  "renders the shared accessible %s shell",
  (runtime) => {
    render(<App runtime={runtime} />);
    expect(
      screen.getByRole("heading", { name: "Essential Budget", level: 1 }),
    ).toBeVisible();
    expect(screen.getByRole("main")).toBeInTheDocument();
  },
);
