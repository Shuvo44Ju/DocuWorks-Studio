import { onRequestPost as onAssistantPost, onRequestOptions as onAssistantOptions } from "./functions/api/assistant.js";

/* ------------------------------------------------------------------ *
 * Shared response helpers
 * ------------------------------------------------------------------ */

// Sent on every response the Worker generates or proxies. None of these
// change behaviour for the app itself; they close the cheap classes of
// abuse (MIME sniffing, referrer leakage, framing the AI panel).
const BASE_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN"
};

function jsonResponse(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
    ...BASE_SECURITY_HEADERS, ...extra
  }});
}
const downloadCors = {
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Allow-Methods":"GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers":"Range",
  "Access-Control-Expose-Headers":"Content-Range, Content-Length, Content-Disposition, Accept-Ranges, Content-Type",
  "Vary":"Origin"
};

// Upper bound for a single proxied download. Documents handled by DocuWorks
// are a few MiB; anything near this is either a mistake or proxy abuse.
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

/* ------------------------------------------------------------------ *
 * Address classification (SSRF guard)
 *
 * The previous version only understood dotted-quad IPv4 and matched IPv6
 * with string prefixes. That let IPv4-mapped addresses such as
 *   http://[::ffff:127.0.0.1]/        -> hostname [::ffff:7f00:1]
 *   http://[::ffff:169.254.169.254]/  -> cloud metadata service
 *   http://localhost./                -> trailing root dot
 * through the guard, because "::ffff:7f00:1" never contains "127.0.0.1"
 * as text and the filter only looked for a literal "::1".
 *
 * The check below decodes the address to bytes first and then decides.
 * It fails closed: anything it cannot parse is treated as unsafe.
 * ------------------------------------------------------------------ */

function parseIPv4(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.some(n => n > 255) ? null : parts;
}

function isBlockedIPv4(parts) {
  if (!parts) return true;
  const [a, b, c] = parts;
  if (a === 0) return true;                                   // 0.0.0.0/8 "this network"
  if (a === 10) return true;                                  // 10.0.0.0/8 private
  if (a === 127) return true;                                 // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true;                    // 169.254.0.0/16 link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;           // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true;                    // 192.168.0.0/16 private
  if (a === 192 && b === 0 && c === 0) return true;           // 192.0.0.0/24 IETF protocol assignments
  if (a === 100 && b >= 64 && b <= 127) return true;          // 100.64.0.0/10 carrier-grade NAT
  if (a === 198 && (b === 18 || b === 19)) return true;       // 198.18.0.0/15 benchmarking
  if (a >= 224) return true;                                  // 224.0.0.0/4 multicast, 240/4 reserved, broadcast
  return false;
}

function ipv6ToBytes(host) {
  let h = String(host);
  const zone = h.indexOf("%");
  if (zone >= 0) h = h.slice(0, zone);                        // drop %eth0 scope id

  // Rewrite a dotted IPv4 tail into two hextets so one parser handles every form.
  const v4tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4tail) {
    const parts = v4tail.slice(1).map(Number);
    if (parts.some(n => n > 255)) return null;
    const hi = ((parts[0] << 8) | parts[1]).toString(16);
    const lo = ((parts[2] << 8) | parts[3]).toString(16);
    h = h.slice(0, v4tail.index).replace(/:$/, "") + ":" + hi + ":" + lo;
  }

  const halves = h.split("::");
  if (halves.length > 2) return null;
  const toHextets = part => (part === "" ? [] : part.split(":"));
  const left = toHextets(halves[0]);
  const right = halves.length === 2 ? toHextets(halves[1]) : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;

  const hextets = [...left, ...new Array(missing).fill("0"), ...right];
  if (hextets.length !== 8) return null;
  const bytes = [];
  for (const hextet of hextets) {
    if (!/^[0-9a-f]{1,4}$/.test(hextet)) return null;
    const value = parseInt(hextet, 16);
    bytes.push((value >> 8) & 0xff, value & 0xff);
  }
  return bytes;
}

function isBlockedIPv6(bytes) {
  if (!bytes) return true;
  const at = i => bytes[i];
  const zero = (from, to) => bytes.slice(from, to).every(b => b === 0);

  if (zero(0, 16)) return true;                               // ::   unspecified
  if (zero(0, 15) && at(15) === 1) return true;               // ::1  loopback

  // ::ffff:0:0/96 IPv4-mapped — the bypass this fix is mainly about.
  if (zero(0, 10) && at(10) === 0xff && at(11) === 0xff) {
    return isBlockedIPv4([at(12), at(13), at(14), at(15)]);
  }
  // ::/96 IPv4-compatible (deprecated, still accepted by some stacks)
  if (zero(0, 12)) return isBlockedIPv4([at(12), at(13), at(14), at(15)]);
  // 64:ff9b::/96 NAT64 — embeds an IPv4 destination
  if (at(0) === 0x00 && at(1) === 0x64 && at(2) === 0xff && at(3) === 0x9b && zero(4, 12)) {
    return isBlockedIPv4([at(12), at(13), at(14), at(15)]);
  }
  // 2002::/16 6to4 — embeds an IPv4 destination in bytes 2..5
  if (at(0) === 0x20 && at(1) === 0x02) {
    return isBlockedIPv4([at(2), at(3), at(4), at(5)]);
  }

  if ((at(0) & 0xfe) === 0xfc) return true;                   // fc00::/7 unique local
  if (at(0) === 0xfe && (at(1) & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (at(0) === 0xff) return true;                            // ff00::/8 multicast
  if (at(0) === 0x01 && at(1) === 0x00 && zero(2, 8)) return true;              // 100::/64 discard
  if (at(0) === 0x20 && at(1) === 0x01 && at(2) === 0x0d && at(3) === 0xb8) return true; // 2001:db8::/32

  return false;
}

/**
 * True when `host` names a loopback, private, link-local or otherwise
 * non-public destination. Fails closed.
 *
 * Known residual gap: this inspects the literal address only. A public
 * hostname that resolves to a private address (wildcard DNS such as
 * 127.0.0.1.nip.io, or DNS rebinding) is not detected here, because the
 * Workers runtime exposes no resolved-peer address to compare against.
 * Mitigating that fully needs an egress allow-list or a resolver check.
 */
function isPrivateHost(host) {
  let h = String(host || "").trim().toLowerCase();
  if (!h) return true;
  if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1);
  h = h.replace(/\.+$/, "");                                  // "localhost." is "localhost"
  if (!h) return true;

  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") ||
      h.endsWith(".internal") || h.endsWith(".home.arpa")) return true;

  const v4 = parseIPv4(h);
  if (v4) return isBlockedIPv4(v4);
  // A bare decimal integer is a valid IPv4 spelling ("2130706433" == 127.0.0.1).
  // WHATWG URL already normalises this, but classify it here too so the guard
  // does not depend on the caller having gone through the URL parser.
  if (/^\d+$/.test(h)) {
    const n = Number(h);
    if (!Number.isSafeInteger(n) || n > 0xffffffff) return true;
    return isBlockedIPv4([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
  }
  if (h.includes(":")) return isBlockedIPv6(ipv6ToBytes(h));
  return false;
}

/* ------------------------------------------------------------------ *
 * Download proxy
 * ------------------------------------------------------------------ */

async function downloadProxy(request) {
  if (request.method==="OPTIONS") return new Response(null,{status:204,headers:{...downloadCors, ...BASE_SECURITY_HEADERS}});
  if (request.method!=="GET" && request.method!=="HEAD") return jsonResponse({error:"Method not allowed."},405,downloadCors);
  const incoming=new URL(request.url), raw=incoming.searchParams.get("url");
  if (!raw) return jsonResponse({error:"Missing file URL."},400,downloadCors);
  let target;
  try { target=new URL(raw); } catch { return jsonResponse({error:"Invalid file URL."},400,downloadCors); }
  if (!["http:","https:"].includes(target.protocol) || target.username || target.password || isPrivateHost(target.hostname))
    return jsonResponse({error:"Only public HTTP/HTTPS file URLs are supported."},400,downloadCors);
  const headers=new Headers();
  const range=request.headers.get("Range");
  if (range && /^bytes=\d*-\d*(,\s*\d*-\d*)*$/.test(range)) headers.set("Range",range);
  let upstream;
  try {
    upstream=await fetch(target.toString(),{method:request.method,headers,redirect:"follow"});
  } catch {
    return jsonResponse({error:"The source server could not be reached. It may block automated requests."},502,downloadCors);
  }
  try {
    const finalUrl=new URL(upstream.url || target.toString());
    if (!["http:","https:"].includes(finalUrl.protocol) || isPrivateHost(finalUrl.hostname))
      return jsonResponse({error:"The source redirected to an unsupported address."},502,downloadCors);
  } catch { return jsonResponse({error:"Invalid source response."},502,downloadCors); }

  const declaredBytes = Number(upstream.headers.get("content-length") || 0);
  if (declaredBytes > MAX_DOWNLOAD_BYTES) {
    return jsonResponse({error:"That file is too large to pass through the download proxy."},413,downloadCors);
  }

  const out=new Headers({...downloadCors, ...BASE_SECURITY_HEADERS});
  for (const name of ["content-type","content-length","content-range","content-disposition","accept-ranges","cache-control","last-modified","etag","retry-after"]) {
    const value=upstream.headers.get(name); if(value) out.set(name,value);
  }
  out.set("Cache-Control","no-store");
  out.set("X-Content-Type-Options","nosniff");
  return new Response(request.method==="HEAD"?null:upstream.body,{status:upstream.status,statusText:upstream.statusText,headers:out});
}

/* ------------------------------------------------------------------ *
 * Static assets
 * ------------------------------------------------------------------ */

async function assetResponse(request, env) {
  const response = await env.ASSETS.fetch(request);
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(BASE_SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/download" || url.pathname === "/api/download/") return downloadProxy(request);
    if (url.pathname === "/api/assistant" || url.pathname === "/api/assistant/") {
      if (request.method === "OPTIONS") return onAssistantOptions({ request, env, ctx, params: {} });
      if (request.method === "GET") return jsonResponse({service:"DocuWorks AI Agent",route:"/api/assistant",model:"@cf/google/gemma-4-26b-a4b-it",bindingConfigured:!!env?.AI,agentMode:true,agentBuild:"2026-11-16-agent-v1"});
      if (request.method === "POST") return onAssistantPost({ request, env, ctx, params: {} });
      return jsonResponse({ error: "Method not allowed." }, 405);
    }
    return assetResponse(request, env);
  }
};

// Exported for the regression suite in .github/tests.
export { isPrivateHost, MAX_DOWNLOAD_BYTES };
