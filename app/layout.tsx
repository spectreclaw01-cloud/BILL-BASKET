import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bill Basket — Shared bills, finally clear",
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
    "theme-color": "#123c31",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#123c31",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/assets/fonts/dm-sans-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/assets/fonts/fraunces-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <script src="/assets/vendor/tesseract.min.js" defer />
        <script src="/assets/vendor/pdf.min.js" defer />
        <script src="/assets/vendor/heic-to.js" defer />
        <script src="/assets/vendor/email.min.js" defer />
        <script src="/assets/vendor/paddleocr.js" defer />
        <script src="/app.js" defer />
      </head>
      <body>{children}</body>
    </html>
  );
}
