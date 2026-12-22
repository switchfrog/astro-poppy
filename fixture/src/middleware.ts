import { defineMiddleware } from "astro:middleware";

export const onRequest = defineMiddleware(async ({ url }, next) => {
  if (url.pathname.startsWith("/en/private")) return new Response(null, { status: 401 });
  const response = await next();
  response.headers.set("Referrer-Policy", "same-origin");
  return response;
});
