import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Genera .next/standalone con un server.js autocontenido optimizado para producción.
  output: "standalone",

  // Configuración envía hasta 4 imágenes de 200 KB (logo, 2 escudos y firma) en una sola
  // Server Action; en base64 superan el límite predeterminado de 1 MB.
  experimental: { serverActions: { bodySizeLimit: "2mb" } },

  images: {
    formats: ["image/avif", "image/webp"],
  },

  async redirects() {
    return [
      { source: '/legal/privacidad', destination: '/privacidad', permanent: true },
      { source: '/legal/terminos',   destination: '/terminos',   permanent: true },
      { source: '/legal/cookies',    destination: '/cookies',    permanent: true },
      { source: '/legal/descargo',   destination: '/descargo',   permanent: true },
    ]
  },

  async headers() {
    return [
      {
        source: "/assets/(.*)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      },
      {
        source: "/assets/tienda/(.*)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      },
      {
        source: "/_next/static/(.*)",
        headers: [
          { key: "Cache-Control", value: "public, immutable, max-age=31536000" },
        ],
      },
    ];
  },
};

export default nextConfig;
