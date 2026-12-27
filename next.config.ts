import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // TypeScript is verified in the GitHub Actions validation job. The small VPS
  // only builds the already-validated release, where a second type check would
  // exhaust its memory before PM2 can switch versions.
  typescript: {
    ignoreBuildErrors: process.env.NEXT_SKIP_TYPECHECK === "1",
  },
  allowedDevOrigins: ["127.0.0.1", "192.168.1.59"],
  experimental: {
    cpus: 1,
    proxyClientMaxBodySize: "25mb",
  },
  output: "standalone",
  // Both packages are only used by Node.js server routes. Keeping them out of
  // the web bundle avoids Webpack trying to emit PDFKit's ICC profile as a
  // browser asset during the production build.
  serverExternalPackages: ["ffmpeg-static", "pdfkit", "ws", "web-push"],
  async headers() {
    return [{
      source: "/asistente-sw.js",
      headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'; connect-src 'self'" },
        { key: "Service-Worker-Allowed", value: "/asistente" },
      ],
    }];
  },
  outputFileTracingIncludes: {
    // PDFKit opens its standard fonts at render time, after Next traces the server.
    "/**": ["./node_modules/pdfkit/js/standard-fonts/**/*", "./node_modules/pdfkit/js/pdfkit.js"],
    "/api/admin/uploads": ["./node_modules/ffmpeg-static/ffmpeg", "./node_modules/ffmpeg-static/ffmpeg.exe"],
    "/api/shop-assistant/voice": ["./node_modules/ffmpeg-static/ffmpeg", "./node_modules/ffmpeg-static/ffmpeg.exe"],
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "original.negocioserp.com",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
};

// Each VPS build uses a new directory and discards the webpack cache.
// Avoid filling the production disk with packs we will never read again.
if (process.env.NEXT_SKIP_TYPECHECK === "1") {
  nextConfig.experimental = { ...nextConfig.experimental, webpackBuildWorker: true };
  nextConfig.webpack = (config, { dev }) => {
    if (!dev) config.cache = false;
    return config;
  };
}

export default nextConfig;
