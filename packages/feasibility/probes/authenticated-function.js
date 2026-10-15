// Nonproduction fixture: prove the hosted gateway and Auth user boundary.
Deno.serve(async (request) => {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return new Response("Authentication required", { status: 401 });
  }
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !/^https:\/\/[a-z]{20}\.supabase\.co$/.test(url) || !key) {
    return new Response("Configuration unavailable", { status: 503 });
  }
  try {
    const response = await fetch(`${url}/auth/v1/user`, {
      headers: { authorization, apikey: key },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return new Response("Unauthorized", { status: 401 });
    const user = await response.json();
    if (typeof user.id !== "string" || !/^[a-f0-9-]{36}$/.test(user.id)) {
      return new Response("Invalid identity", { status: 401 });
    }
    return Response.json({ authenticated: true, fixture: "essential-budget" });
  } catch {
    return new Response("Authentication unavailable", { status: 503 });
  }
});
