import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bill Basket — Household receipts and bills",
  description:
    "Private household receipts, recurring bills, basket splits, and payment tracking.",
  applicationName: "BILL BASKET",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/assets/favicon.svg",
    shortcut: "/assets/favicon.svg",
    apple: "/assets/icon-180.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "BILL BASKET",
  },
  other: {
    "theme-color": "#faf8f5",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#faf8f5",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <Script src="/theme-init.js" strategy="beforeInteractive" />
        <Script src="/invite-link.js?v=1" strategy="beforeInteractive" />
        <meta httpEquiv="Content-Security-Policy" content="default-src 'self'; base-uri 'self'; object-src 'none'; form-action 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; worker-src 'self' blob:; media-src 'self' blob:; manifest-src 'self'; upgrade-insecure-requests" />
        <meta name="referrer" content="same-origin" />
        <link rel="preload" href="/assets/fonts/dm-sans-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/assets/fonts/fraunces-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <script src="/assets/vendor/dompurify-3.5.0.min.js" defer />
        <script src="/assets/vendor/tesseract.min.js" defer />
        <script src="/assets/vendor/pdf.min.js" defer />
        <script src="/assets/vendor/heic-to.js" defer />
        <script src="/assets/vendor/paddleocr.js" defer />
        <script src="/receipt-intelligence.js?v=18" defer />
        <script src="/app.js?v=reminder-controls-1" defer />
      </head>
      <body>{children}</body>
    </html>
  );
}
