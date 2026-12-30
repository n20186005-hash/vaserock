// =============================================================================
// Cloudflare Workers 入口（Workers Static Assets 模式）
//
// 职责：
//   1. 重定向逻辑（www -> apex 域名跳转、自定义 301/302 重定向）
//   2. 通过 env.ASSETS.fetch(request) 回源获取静态资源
//   3. 统一注入安全响应头与 /_astro/ 资源的长期缓存头
//
// 旧的 Cloudflare Pages Functions（functions/ 目录）已废弃并删除。
// =============================================================================

// -----------------------------------------------------------------------------
// 自定义重定向（301 默认 / 可指定 302）。按需在此扩充。
// 注意：仅使用相对路径或绝对 URL，避免部署期 "Only relative URLs are allowed" 错误。
// -----------------------------------------------------------------------------
const REDIRECTS = {
  // "/old-path/": { to: "https://vaserock.com/new-path/", status: 301 },
};

// -----------------------------------------------------------------------------
// URL 规范化：trailing slash
// Astro 静态产物为 /<slug>/index.html，canonical 与 site.url 一律带斜杠，
//  // 因此将无尾斜杠的非根路径统一 301 至有尾斜杠版本。
// -----------------------------------------------------------------------------
function shouldForceTrailingSlash(pathname) {
  if (pathname === "/" || pathname.startsWith("/_") || pathname.startsWith("/api/")) {
    return false;
  }
  if (pathname === "" || pathname === "/index.html") return false;
  if (pathname.includes(".") || pathname.includes("?")) return false;
  return !pathname.endsWith("/");
}

// -----------------------------------------------------------------------------
// 安全响应头 + /_astro/ 长期缓存头注入
// -----------------------------------------------------------------------------
function applySecurityHeaders(response, pathname) {
  const newResponse = new Response(response.body, response);
  const headers = newResponse.headers;

  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set(
    "Strict-Transport-Security",
    "max-age=63072000; includeSubDomains; preload"
  );
  headers.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "font-src 'self' data:",
      "connect-src 'self' https:",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'"
    ].join("; ")
  );

  // Astro 构建产物：哈希命名，可永久缓存
  if (pathname.startsWith("/_astro/")) {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
  }

  return newResponse;
}

// -----------------------------------------------------------------------------
// 请求入口
// -----------------------------------------------------------------------------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. 重定向：www -> apex（301）
    if (url.host.startsWith("www.")) {
      url.host = url.host.slice(4);
      return Response.redirect(url.toString(), 301);
    }

    // 1a. 协议规范化：http -> https（301）
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }

    // 1b. Trailing slash 规范化：/foo -> /foo/（301，仅 GET HEAD）
    if (
      request.method === "GET" &&
      shouldForceTrailingSlash(url.pathname)
    ) {
      url.pathname = `${url.pathname}/`;
      return Response.redirect(url.toString(), 301);
    }

    // 1c. 自定义重定向
    const custom = REDIRECTS[url.pathname];
    if (custom) {
      return Response.redirect(custom.to, custom.status ?? 301);
    }

    // 2. 静态资源（由 ASSETS 绑定回源；找不到时返回其 404）
    const response = await env.ASSETS.fetch(request);

    // 3. 注入安全头与缓存头
    return applySecurityHeaders(response, url.pathname);
  }
};
