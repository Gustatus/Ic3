import type { Collection, Product } from "./types";

const sek = (amount: string) => ({ amount, currencyCode: "SEK" });

const dropImages = [
  "/images/limited-drop/KepsD1.jpeg",
  "/images/limited-drop/KepsD2.jpeg",
  "/images/limited-drop/KepsD3.jpeg",
  "/images/limited-drop/KepsD4.jpeg",
  "/images/limited-drop/KepsD5.jpeg",
  "/images/limited-drop/KepsD6.jpeg",
  "/images/limited-drop/KepsD7.jpeg",
  "/images/limited-drop/KepsD.jpeg",
];

// The cap worn, cut out on white (1600×1600). Gallery only — the angle viewer
// keeps the studio packshots, since it plays its images as rotation frames.
const wornImages = [
  { src: "/images/ic3-modell/produkt-01.jpg", alt: "IC3 Face-Off Cap på huvudet, framifrån" },
  { src: "/images/ic3-modell/produkt-02.jpg", alt: "IC3 Face-Off Cap på huvudet, snett från sidan" },
  { src: "/images/ic3-modell/produkt-03.jpg", alt: "IC3 Face-Off Cap på huvudet, från sidan med IC3-broderiet" },
  { src: "/images/ic3-modell/produkt-04.jpg", alt: "IC3 Face-Off Cap på huvudet, bakifrån med de tre ränderna" },
];

const makeImage = (url: string, alt: string, w = 1200, h = 1200) => ({
  url,
  altText: alt,
  width: w,
  height: h,
});

export const mockProducts: Product[] = [
  {
    id: "mock-face-off-cap",
    // Must match FEATURED_PRODUCT_HANDLE and the real Shopify handle so that
    // hardcoded product links resolve in both mock and live mode.
    handle: "drop-01-face-off-cap",
    title: "DROP 01 – Face-Off Cap",
    description:
      "Premiärkepsen från IC3. Strukturerad 6-panel med broderad frontlogga, curved brim och justerbar passform bak. Stilren, självsäker och full av attityd.",
    tags: ["hats", "drop-01"],
    collectionHandles: ["drop-01"],
    priceRange: {
      minVariantPrice: sek("299.00"),
      maxVariantPrice: sek("299.00"),
    },
    featuredImage: makeImage(dropImages[0], "IC3 Face-Off Cap front"),
    images: [
      ...dropImages.map((src, i) => makeImage(src, `IC3 Face-Off Cap angle ${i + 1}`)),
      ...wornImages.map((w) => makeImage(w.src, w.alt, 1600, 1600)),
    ],
    // Angle viewer: the packshots in turning order, without the two smaller
    // duplicates (KepsD, KepsD2) and the second stripe close-up (KepsD5).
    turntableImages: [
      makeImage("/images/limited-drop/KepsD3.jpeg", "IC3 Face-Off Cap framifrån"),
      makeImage("/images/limited-drop/KepsD1.jpeg", "IC3 Face-Off Cap snett från sidan"),
      makeImage("/images/limited-drop/KepsD7.jpeg", "IC3 Face-Off Cap, IC3-broderiet på sidan"),
      makeImage("/images/limited-drop/KepsD4.jpeg", "IC3 Face-Off Cap bakifrån, de tre ränderna"),
      makeImage("/images/limited-drop/KepsD6.jpeg", "IC3 Face-Off Cap, närbild på frontbroderiet"),
    ],
    options: [{ name: "Size", values: ["One size"] }],
    variants: [
      {
        id: "mock-variant-face-off-cap-one",
        title: "One size",
        price: sek("299.00"),
        availableForSale: true,
        selectedOptions: [{ name: "Size", value: "One size" }],
        image: makeImage(dropImages[0], "IC3 Face-Off Cap"),
      },
    ],
    availableForSale: true,
    createdAt: "2025-12-01T00:00:00Z",
    story:
      "Född ur kalla hallar och sena kvällar på isen. Drop 01 är vår kärleksförklaring till hockeykulturen — översatt till gatan.",
  },
];

export const mockCollections: Collection[] = [
  {
    id: "mock-col-drop-01",
    handle: "drop-01",
    title: "Drop 01",
    description:
      "Premiärdroppen. En keps som firar hockeylivet utanför isen.",
    productHandles: ["drop-01-face-off-cap"],
  },
];
