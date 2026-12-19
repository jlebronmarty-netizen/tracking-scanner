import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "CPSI Package Manager",
  description: "PMB inventory, package dispatch and receiving reconciliation.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "CPSI Package Manager",
    statusBarStyle: "default"
  }
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#714B67"
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
