import type { Metadata, Viewport } from "next";
import { EB_Garamond } from "next/font/google";
import "./globals.css";

// A classic book serif for the script title.
const title = EB_Garamond({ subsets: ["latin"], weight: ["500"], variable: "--font-garamond" });

export const metadata: Metadata = {
  title: "Scripter",
  applicationName: "Scripter",
  description: "Write it. Ship it. Film it.",
  icons: { icon: "/icon.svg", apple: "/icon-180.png" },
  appleWebApp: { capable: true, title: "Scripter", statusBarStyle: "default" },
  openGraph: { title: "Scripter", description: "Write it. Ship it. Film it.", images: ["/og.png"] },
  twitter: { card: "summary_large_image" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfaf7" },
    { media: "(prefers-color-scheme: dark)", color: "#16171a" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`antialiased ${title.variable}`}>
      <body>{children}</body>
    </html>
  );
}
