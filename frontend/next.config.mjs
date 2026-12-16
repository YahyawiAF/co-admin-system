/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  webpack: (config) => {
    const extra = /jsqr[\\/]dist[\\/]jsQR\.js$/;
    const prev = config.module.noParse;
    config.module.noParse = prev ? [].concat(prev, extra) : extra;
    return config;
  },
  // Photos: the API answers /img/<hash> links (backend common/inline-images.ts); same origin for <img> and canvas
  async rewrites() {
    const api = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000").replace(/\/+$/, "");
    return [{ source: "/img/:file", destination: `${api}/img/:file` }];
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Service-Worker-Allowed", value: "/" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
};

export default nextConfig;
