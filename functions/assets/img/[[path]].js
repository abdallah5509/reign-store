import { base64ToUint8Array } from "../../_lib/crypto.js";
import { getUploadByFilename } from "../../_lib/store.js";
import { corsHeaders, getAdminSession, securityHeaders } from "../../_lib/security.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const reqPath = decodeURIComponent(url.pathname || "");

  if (reqPath.startsWith("/assets/img/receipts/") || reqPath.startsWith("/assets/img/uploads/")) {
    const isReceipt = reqPath.startsWith("/assets/img/receipts/");
    if (isReceipt && !(await getAdminSession(env.DB, request))) {
      return new Response("Not Found", { status: 404, headers: securityHeaders() });
    }
    if (env.DB) {
      const filename = reqPath.split("/").pop();
      if (!/^[a-zA-Z0-9_.-]{1,120}$/.test(filename)) return new Response("Not Found", { status: 404, headers: securityHeaders() });
      const row = await getUploadByFilename(env.DB, filename).catch(() => null);
      if (row && row.data_b64 && ((isReceipt && row.type === "receipt") || (!isReceipt && row.type === "product"))) {
        const bytes = base64ToUint8Array(row.data_b64);
        return new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": row.mime_type || "image/jpeg",
            "Cache-Control": isReceipt ? "private, no-store" : "public, max-age=86400",
            ...securityHeaders(),
            "Cross-Origin-Resource-Policy": isReceipt ? "same-origin" : "cross-origin",
            ...corsHeaders(request, env)
          }
        });
      }
    }
    return new Response("Not Found", { status: 404, headers: securityHeaders() });
  }

  return context.next();
}
