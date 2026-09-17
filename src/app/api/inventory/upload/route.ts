import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, requestSecurityContext } from "@/lib/security";
import { inventoryUuidPattern } from "@/lib/inventory";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ok:false,message:"Authentication required."},{status:401});
    const tenant = await getTenantContext(session.user.id);
    if (!tenant) return NextResponse.json({ok:false,message:"Company required."},{status:403});
    const permissions = await getAuthorizationMap(tenant);
    if (!permissions["inventory.manage"]?.companyWide) return NextResponse.json({ok:false,message:"Company-wide inventory management required."},{status:403});
    const rate = await consumeRateLimit({request,companyId:tenant.companyId,subject:tenant.userId,policy:"inventory-photo",limit:20,windowSeconds:300});
    if (!rate.allowed) return NextResponse.json({ok:false,message:"Too many uploads. Try later."},{status:429});
    // Bound the stream even when Content-Length is missing.
    const reader = request.body?.getReader();
    if (!reader) return NextResponse.json({ok:false,message:"Missing image."},{status:400});
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > 1900000) { await reader.cancel(); return NextResponse.json({ok:false,message:"Image must be smaller than 1.5 MB."},{status:413}); } chunks.push(part.value); }
    const form = await new Response(Buffer.concat(chunks),{headers:{"Content-Type":request.headers.get("content-type") || ""}}).formData();
    const itemId = String(form.get("itemId") || "");
    const file = form.get("file");
    if (!inventoryUuidPattern.test(itemId) || !(file instanceof File) || file.size === 0 || file.size > 1500000) return NextResponse.json({ok:false,message:"Choose a JPEG, PNG or WebP image under 1.5 MB."},{status:400});
    const bytes = Buffer.from(await file.arrayBuffer());
    const jpeg = bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
    const png = bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const webp = bytes.toString("ascii",0,4)==="RIFF" && bytes.toString("ascii",8,12)==="WEBP";
    if (!jpeg && !png && !webp) return NextResponse.json({ok:false,message:"Unsupported image format."},{status:400});
    const exists = await pool.query("SELECT id FROM inventory_items WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL",[tenant.companyId,itemId]);
    if (!exists.rows.length) return NextResponse.json({ok:false,message:"Item not found."},{status:404});
    const cloud = process.env.CLOUDINARY_CLOUD_NAME, key = process.env.CLOUDINARY_API_KEY, secret = process.env.CLOUDINARY_API_SECRET;
    if (!cloud || !key || !secret) return NextResponse.json({ok:false,message:"Cloudinary is not configured."},{status:503});
    const timestamp = Math.floor(Date.now()/1000);
    const folder = `visiontime/${tenant.companyId}/inventory`;
    const signature = createHash("sha1").update(`folder=${folder}&timestamp=${timestamp}${secret}`).digest("hex");
    const body = new FormData();
    body.append("file",new Blob([bytes],{type:jpeg?"image/jpeg":png?"image/png":"image/webp"}),"photo");
    body.append("api_key",key); body.append("timestamp",String(timestamp)); body.append("folder",folder); body.append("signature",signature);
    const result = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/image/upload`,{method:"POST",body,signal:AbortSignal.timeout(25000)});
    const data = await result.json() as {secure_url?:string};
    if (!result.ok || !data.secure_url?.startsWith("https://res.cloudinary.com/")) return NextResponse.json({ok:false,message:"Cloudinary upload failed. Check server credentials."},{status:502});
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const changed = await client.query("UPDATE inventory_items SET image_url=$3,updated_at=now() WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL",[tenant.companyId,itemId,data.secure_url]);
      if (!changed.rowCount) throw new Error("Item no longer available");
      const trace = requestSecurityContext(request);
      await client.query("INSERT INTO audit_logs (company_id,actor_user_id,action,entity_type,entity_id,request_id,ip_hash,metadata) VALUES ($1,$2,'inventory.photo_uploaded','inventory_item',$3,$4,$5,'{}'::jsonb)",[tenant.companyId,tenant.userId,itemId,trace.requestId,trace.ipHash]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    return NextResponse.json({ok:true,url:data.secure_url});
  } catch { return NextResponse.json({ok:false,message:"Could not save image. Please retry."},{status:500}); }
}
