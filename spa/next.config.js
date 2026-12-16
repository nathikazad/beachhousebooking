// Configuration options for Next.js
const nextConfig = {
  // Let webpack exclude the entire opt-in demo from ordinary builds.
  env: { CRM_CHAT_DEMO_ENABLED: process.env.NEXT_PUBLIC_CRM_CHAT_DEMO ? "1" : "0" },
  // Keep a worktree's running dev server independent of its production build.
  distDir: process.env.T3_WORKTREE_DEV === "1" ? ".next-dev" : ".next",
  reactStrictMode: false, // Enable React strict mode for improved error handling
  swcMinify: true, // Enable SWC minification for improved performance
  compiler: {
    removeConsole:
      process.env.NODE_ENV !== "development"
        ? { exclude: ["error"] }
        : false,
  },
};

// Configuration object tells the next-pwa plugin
const defaultRuntimeCaching = require("next-pwa/cache");
const withPWA = require("next-pwa")({
  dest: "public", // Destination directory for the PWA files
  disable: process.env.NODE_ENV === "development", // Disable PWA in development mode
  register: true, // Register the PWA service worker
  skipWaiting: true, // Skip waiting for service worker activation
  publicExcludes: ["!noprecache/**/*", "!crm/**/*", "!crm-worker.js"],
  buildExcludes: [/chunks\/pages\/crm(?:-|\/)/],
  runtimeCaching: [
    {
      // Workbox serializes this function into the root worker. Keep it self-contained.
      urlPattern: ({ url }) =>
        /^\/(?:api\/)?crm(?:$|\/|-worker\.js$)/.test(url.pathname) ||
        /^\/_next\/(?:data\/[^/]+|static\/chunks\/pages)\/crm[./-]/.test(url.pathname) ||
        url.pathname.startsWith("/rest/v1/crm_"),
      handler: "NetworkOnly",
    },
    {
      urlPattern: ({ url }) =>
        url.hostname.endsWith(".supabase.co") &&
        url.pathname.startsWith("/rest/v1/"),
      handler: "NetworkOnly",
      method: "GET",
    },
    {
      urlPattern: ({ url }) =>
        url.origin === self.location.origin &&
        [
          "/api/booking",
          "/api/booking-conflicts",
          "/api/check-in-audit",
        ].includes(url.pathname),
      handler: "NetworkOnly",
      method: "GET",
    },
    ...defaultRuntimeCaching,
  ],
});

// Export the combined configuration for Next.js with PWA support
const config = withPWA(nextConfig);
module.exports = {
  ...config,
  webpack(webpackConfig, options) {
    const result = config.webpack(webpackConfig, options);
    // Even register:false injects Booking start-url caching and history hooks.
    // Run the stock entry unchanged only in Booking documents.
    if (!options.dev && !options.isServer) {
      const entry = result.entry;
      result.entry = async () => {
        const entries = await entry();
        entries["main.js"] = entries["main.js"].map(file =>
          file === require.resolve("next-pwa/register") ? require.resolve("./register-booking.js") : file
        );
        return entries;
      };
    }
    return result;
  },
};
