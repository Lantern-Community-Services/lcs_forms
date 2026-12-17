import type { Metadata, Viewport } from "next";
import "@/index.css";
import { FONTS_URL } from "@/lib/fonts";

export const metadata: Metadata = {
  title: "Lantern Forms",
  icons: { icon: "/lcs_logo_color.svg" },
  appleWebApp: { capable: true, title: "Forms", statusBarStyle: "default" },
};

/** viewport-fit=cover so env(safe-area-inset-*) is real on notched phones. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#dfeaf1",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href={FONTS_URL} rel="stylesheet" />
      </head>
      <body>{children}</body>
    </html>
  );
}
