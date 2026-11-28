import type { MetadataRoute } from "next";

import { siteConfig } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  const base = siteConfig.url.replace(/\/$/, "");
  return {
    rules: [
      // /admin är den interna översikten och /api svarar inte med HTML —
      // ingen av dem hör hemma i sökresultaten. Kassan, ordersidor,
      // recensionslänkar och avregistrering är personliga sidor bakom
      // hemliga länkar och ska inte heller indexeras.
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/admin",
          "/api/",
          "/kassa",
          "/order/",
          "/recension/",
          "/avregistrera/",
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
