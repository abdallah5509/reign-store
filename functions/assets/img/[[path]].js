import { base64ToUint8Array } from "../../_lib/crypto.js";
import { getUploadByFilename } from "../../_lib/store.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const reqPath = decodeURIComponent(url.pathname || "");

  if (reqPath.startsWith("/assets/img/receipts/") || reqPath.startsWith("/assets/img/uploads/")) {
    if (env.DB) {
      const filename = reqPath.split("/").pop();
      const row = await getUploadByFilename(env.DB, filename).catch(() => null);
      if (row && row.data_b64) {
        const bytes = base64ToUint8Array(row.data_b64);
        return new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": row.mime_type || "image/jpeg",
            "Cache-Control": "public, max-age=86400",
            "Access-Control-Allow-Origin": "*"
          }
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  }

  return context.next();
}
