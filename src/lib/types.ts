export type Money = {
  amount: string;
  currencyCode: string;
};

export type ProductImage = {
  url: string;
  altText: string | null;
  width?: number;
  height?: number;
};

export type ProductVariant = {
  id: string;
  title: string;
  price: Money;
  availableForSale: boolean;
  selectedOptions: { name: string; value: string }[];
  image?: ProductImage | null;
  /**
   * Antal kvar — sätts bara när lagret är lågt (egen butik), så att sidan kan
   * visa "Bara 3 kvar" utan att hela lagersaldot ligger öppet i sidkoden.
   */
  quantityAvailable?: number;
};

export type ProductOption = {
  name: string;
  values: string[];
};

export type Product = {
  id: string;
  handle: string;
  title: string;
  description: string;
  descriptionHtml?: string;
  tags: string[];
  collectionHandles?: string[];
  priceRange: {
    minVariantPrice: Money;
    maxVariantPrice: Money;
  };
  featuredImage: ProductImage | null;
  images: ProductImage[];
  turntableImages?: ProductImage[];
  options: ProductOption[];
  variants: ProductVariant[];
  availableForSale: boolean;
  createdAt?: string;
  story?: string;
  /**
   * Sant när produkten visas från den lokala katalogen istället för Shopify.
   * Den kan visas men aldrig köpas — varianterna saknar riktiga Shopify-id:n.
   */
  isPlaceholder?: boolean;
};

export type Collection = {
  id: string;
  handle: string;
  title: string;
  description: string;
  productHandles: string[];
};

export type CartLine = {
  variantId: string;
  productHandle: string;
  productId: string;
  title: string;
  variantTitle: string;
  quantity: number;
  price: Money;
  image: ProductImage | null;
};

export type SortKey =
  | "featured"
  | "price-asc"
  | "price-desc"
  | "newest"
  | "popular";

/* ------------------------------------------------------------------------ *
 * Egen butik — det kassan och ordersidan får från /api/shop/*.
 * Alla belopp är heltal i öre (29900 = 299 kr).
 * ------------------------------------------------------------------------ */

export type ShopQuoteLine = {
  variantId: string;
  productHandle: string;
  title: string;
  variantTitle: string;
  imageUrl: string | null;
  quantity: number;
  unitPriceOre: number;
  lineTotalOre: number;
  /** Antal som går att köpa just nu. */
  available: number;
};

export type ShopShippingOption = {
  code: string;
  label: string;
  description: string;
  priceOre: number;
};

export type ShopPaymentOption = {
  id: string;
  label: string;
  description?: string;
  imageUrl?: string | null;
};

export type ShopTotals = {
  subtotalOre: number;
  /** Avdrag från varorna genom rabattkod. 0 utan kod. */
  discountOre: number;
  shippingOre: number;
  totalOre: number;
  vatOre: number;
};

/** Svar från POST /api/shop/quote. */
export type ShopQuote = {
  lines: ShopQuoteLine[];
  notices: string[];
  shippingMethods: ShopShippingOption[];
  shippingMethod: string | null;
  totals: ShopTotals;
  vatRegistered: boolean;
  /** Satt när en rabattkod skickades: antingen använd, eller varför inte. */
  discount: { code: string; applied: boolean; label: string | null; message: string | null } | null;
  /** Tom lista = betalsättet väljs på betalleverantörens sida. */
  paymentMethods: ShopPaymentOption[];
};

/** Vart webbläsaren ska härnäst efter POST /api/shop/checkout. */
export type ShopCheckoutNext =
  | { kind: "redirect"; url: string }
  | { kind: "done"; url: string };

export type ShopCheckoutIssue = {
  field: string;
  code: string;
  message: string;
  soft?: boolean;
};

export type ShopOrderStatus =
  | "pending"
  | "paid"
  | "cancelled"
  | "partially_refunded"
  | "refunded";

export type ShopFulfillmentStatus =
  | "unfulfilled"
  | "label_created"
  | "shipped"
  | "delivered"
  | "returned";

/** Betalningens läge hos betalleverantören, som ordersidan behöver det. */
export type ShopPaymentState =
  | "open"
  | "in_progress"
  | "paid"
  | "failed"
  | "cancelled"
  | "expired";

/** Svar från GET /api/shop/orders/[token]. Inga interna fält. */
export type ShopOrderStatusResponse = {
  number: number;
  status: ShopOrderStatus;
  fulfillmentStatus: ShopFulfillmentStatus;
  trackingNumber: string | null;
  trackingUrl: string | null;
  paymentState: ShopPaymentState | null;
};
