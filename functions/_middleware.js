import { ensureSchema } from "./_lib/store.js";
import { getAdminSession, securityHeaders } from "./_lib/security.js";

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (url.pathname === "/admin.html" || url.pathname === "/admin") {
    try {
      if (!env.DB) return Response.redirect(new URL("/admin-login.html", url), 302);
      await ensureSchema(env.DB);
      if (!(await getAdminSession(env.DB, request))) return Response.redirect(new URL("/admin-login.html", url), 302);
    } catch {
      return Response.redirect(new URL("/admin-login.html", url), 302);
    }
  }
  const response = await context.next();
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(securityHeaders())) headers.set(key, value);
  headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  if (["/admin.html", "/admin", "/admin-login.html", "/admin-login"].includes(url.pathname)) headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
