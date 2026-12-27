/** @type {import('next').NextConfig} */
const nextConfig = {
  // Traced output for the Docker image: Next copies only the node_modules the
  // server actually reaches, turning a ~700 MB install into a ~150 MB layer.
  // Harmless on Render, which runs `next start` against .next as usual.
  output: 'standalone',
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.supabase.co',
      },
      {
        protocol: 'http',
        hostname: 'localhost',
      },
    ],
  },
  transpilePackages: ['@privy-io/react-auth'],
  /**
   * Privy reaches for wallet connectors it does not depend on.
   *
   * From 3.36 its bundle references `@farcaster/mini-app-solana`, which is an
   * OPTIONAL peer it never installs. Webpack resolves imports statically, so it
   * fails the whole build on a module that only matters to apps using Farcaster
   * mini-apps — which this is not. `false` tells webpack to resolve it to an
   * empty module rather than error, the same treatment the pino-pretty warnings
   * already get from webpack's own optional handling.
   *
   * This is why merging that bump on its own broke the Render deploy: it
   * installs clean and fails at build, so npm gives no warning at all.
   */
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      '@farcaster/mini-app-solana': false,
    };
    return config;
  },
  experimental: {
    // instrumentation.ts → the built-in scheduler, so automations and agent
    // schedules run on a long-lived server with no cron job configured.
    instrumentationHook: true,
    // pdfkit must stay unbundled: it reads its font metrics from node_modules at
    // runtime. @firecrawl/pdf-inspector is a native .node addon, which webpack
    // cannot bundle at all — it has to be required from node_modules.
    // `@usewaypoint/*` renders React components to email HTML through
    // react-dom/server. Bundled into a route handler, `react` resolves under the
    // `react-server` condition — whose export surface has no `createContext` —
    // and the build dies at page-data collection with
    // "(0 , o.createContext) is not a function", which names neither the package
    // nor the cause. Externalised, the send cron requires it through plain Node
    // resolution and gets the full React build. The browser bundle is
    // unaffected, so the composer's preview still renders with the same code.
    serverComponentsExternalPackages: [
      'googleapis', 'pdfkit', '@firecrawl/pdf-inspector',
      '@usewaypoint/email-builder', '@usewaypoint/document-core',
      '@usewaypoint/block-text', '@usewaypoint/block-heading', '@usewaypoint/block-button',
      '@usewaypoint/block-image', '@usewaypoint/block-avatar', '@usewaypoint/block-divider',
      '@usewaypoint/block-spacer', '@usewaypoint/block-html', '@usewaypoint/block-container',
      '@usewaypoint/block-columns-container',
    ],
    // `output: 'standalone'` traces which node_modules to copy by FOLLOWING
    // imports, and the addon is loaded through a guarded require() inside a
    // try/catch — exactly the shape a static tracer can miss. Naming it here
    // means the Docker image gets the binary rather than silently falling back
    // to text-only extraction in production and nowhere else.
    outputFileTracingIncludes: {
      '/api/files/extract': ['./node_modules/@firecrawl/pdf-inspector*/**'],
    },
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Baseline security headers + CSP. The CSP ships REPORT-ONLY first: watch
  // the browser console / reports in prod for a few days, then rename the key
  // to 'Content-Security-Policy' to enforce. 'unsafe-inline' stays until Next
  // inline scripts get nonces; 'unsafe-eval' is dev-only (webpack HMR).
  /**
   * Screens that were folded into another (2026-10 audit). Redirects rather
   * than deletions-with-404s, because these URLs are in Stripe's checkout
   * return addresses, in old emails and in people's bookmarks.
   * Query strings pass through, so ?success=true still reaches Plans & billing.
   */
  async redirects() {
    return [
      { source: '/dashboard/billing', destination: '/settings/plans', permanent: false },
      { source: '/dashboard/settings', destination: '/settings/branding', permanent: false },
      { source: '/dashboard/team', destination: '/settings/members', permanent: false },
      // Ask AI was a second door to the Copilot; the Copilot is on every screen.
      { source: '/ask', destination: '/home?copilot=1', permanent: false },
      { source: '/projects/board', destination: '/objects/issues?view=board', permanent: false },
    ];
  },
  async headers() {
    const csp = [
      "default-src 'self'",
      // 'wasm-unsafe-eval' lets the page COMPILE WebAssembly (public/sheetcalc.wasm, the
      // formula engine behind Docs sheets) without allowing eval() of strings.
      `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      // Find leads reads the open data from the browser (lib/leads/overture-browser.ts);
      // company lookup searches the web from the browser (lib/company/websearch.ts).
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://auth.privy.io https://*.privy.io https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com https://nominatim.openstreetmap.org https://photon.komoot.io https://overpass-api.de https://overpass.kumi.systems https://overpass.private.coffee https://api.firecrawl.dev",
      "frame-src https://auth.privy.io https://challenges.cloudflare.com",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ');
    return [
      {
        /**
         * Static assets in /public.
         *
         * Lighthouse measured these at a FOUR HOUR TTL — 237 KB re-fetched on
         * every repeat visit, most of it the hero image. Thirty days rather
         * than the usual year because these filenames are NOT content-hashed:
         * `immutable` on `/logo.svg` means a logo change takes a year to reach
         * anyone who has already visited. `stale-while-revalidate` is what
         * keeps the repeat visit instant anyway while the new copy is fetched
         * in the background.
         *
         * Next's own /_next/static/* output IS hashed and already ships a
         * year with immutable; nothing here touches that.
         */
        source: '/:path*.(svg|png|jpg|jpeg|gif|webp|avif|ico|woff|woff2|ttf)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=86400' },
        ],
      },
      {
        /*
         * The support chat, booking pages and surveys are the ONLY routes that
         * render inside another site's iframe — the chat's panel, an embedded
         * "book a meeting" and an embedded survey. Every other path keeps X-Frame-Options:
         * SAMEORIGIN, so this source excludes /support/ and /book/ and the
         * rule below gives them the same headers minus framing. Neither page
         * does anything the visitor did not type, so framing lends a
         * clickjacker nothing.
         */
        source: '/:area(support|book|survey)/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        source: '/((?!support/|book/|survey/).*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Content-Security-Policy-Report-Only', value: csp },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
