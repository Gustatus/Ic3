import type { Metadata, Viewport } from "next";
import { Bebas_Neue, Inter, JetBrains_Mono } from "next/font/google";

import { Analytics } from "@/components/analytics";
import { siteConfig } from "@/lib/site";

import "./globals.css";

const display = Bebas_Neue({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

const body = Inter({
  subsets: ["latin"],
  variable: "--font-body",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: `${siteConfig.name} — ${siteConfig.tagline}`,
    template: `%s · ${siteConfig.name}`,
  },
  description: siteConfig.description,
  applicationName: siteConfig.name,
  keywords: [
    "IC3",
    "IC3 Sweden",
    "streetwear",
    "hockey streetwear",
    "Swedish streetwear",
    "face-off cap",
  ],
  authors: [{ name: siteConfig.legalEntity }],
  openGraph: {
    type: "website",
    locale: "sv_SE",
    url: siteConfig.url,
    siteName: siteConfig.name,
    title: `${siteConfig.name} — ${siteConfig.tagline}`,
    description: siteConfig.description,
    images: [
      {
        url: "/images/om-oss/grundarna.jpg",
        width: 1560,
        height: 878,
        alt: siteConfig.name,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${siteConfig.name} — ${siteConfig.tagline}`,
    description: siteConfig.description,
    images: ["/images/om-oss/grundarna.jpg"],
  },
  icons: {
    icon: "/images/brand/Loga-ic3.png",
    shortcut: "/images/brand/Loga-ic3.png",
    apple: "/images/brand/Loga-ic3.png",
  },
  robots: { index: true, follow: true },
  // OBS: sätt INTE alternates.canonical här — root-layoutens värde ärvs av alla
  // undersidor, vilket pekade varje sida mot startsidan. Varje sida sätter sin egen.
};

export const viewport: Viewport = {
  themeColor: "#050b14",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="sv"
      className={`${display.variable} ${body.variable} ${mono.variable}`}
    >
      <body className="font-body antialiased">
        {/* Sidans ram (meny, sidfot, varukorg) ligger i respektive
            ruttgrupp: (shop) för butiken, (checkout) för kassan och admin
            för den interna vyn. Här finns bara det som alla delar. */}
        {children}
        <Analytics />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Organization",
              name: siteConfig.name,
              url: siteConfig.url,
              logo: `${siteConfig.url}/images/brand/Loga-ic3.png`,
              email: siteConfig.email,
              sameAs: [siteConfig.social.instagram, siteConfig.social.tiktok],
            }),
          }}
        />
      </body>
    </html>
  );
}
