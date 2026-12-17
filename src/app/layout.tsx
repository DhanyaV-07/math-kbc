import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Math KBC — Real-Time Multiplayer Math Quiz",
  description:
    "Kaun Banega Crorepati inspired live multiplayer math quiz synced across phones, host laptop, and stage projector.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen kbc-bg text-slate-100 antialiased selection:bg-amber-400/30">
        {children}
      </body>
    </html>
  );
}
