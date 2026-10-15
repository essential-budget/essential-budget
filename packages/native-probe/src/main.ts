import { invoke } from "@tauri-apps/api/core";

// Developer-only protocol fixture. Product UI and localization start in phase 01.
const output = document.querySelector("output");
for (const [id, command] of [
  ["write", "write_probe"],
  ["read", "read_probe"],
  ["pick", "pick_probe"],
  ["quit", "quit_probe"],
] as const) {
  document.getElementById(id)?.addEventListener("click", async () => {
    try {
      const result: unknown = await invoke(command);
      if (output)
        output.textContent =
          typeof result === "string" ? result : "Invalid native result";
    } catch {
      if (output) output.textContent = "Native command failed";
    }
  });
}
document.body.dataset.probeReady = "true";
