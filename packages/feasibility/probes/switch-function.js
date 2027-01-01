// Nonproduction fixture: each deployment serves the marker it was uploaded with, so a sample shows
// which staged version a function is running. hosted-function-switch.py replaces the placeholder.
const body = JSON.stringify({ marker: "__EB_SWITCH_MARKER__" });
Deno.serve(
  () =>
    new Response(body, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    }),
);
