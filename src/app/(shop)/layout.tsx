import { CartProvider } from "@/components/cart/cart-provider";
import { CartDrawer } from "@/components/cart/cart-drawer";
import { ChatWidget } from "@/components/chat/chat-widget";
import { GlobalFX } from "@/components/fx/global-fx";
import { Footer } from "@/components/layout/footer";
import { Navbar } from "@/components/layout/navbar";
import { siteConfig } from "@/lib/site";
import { isChatConfigured } from "@/server/chat/config";

/**
 * Butikens ram: meny, sidfot, varukorg och effekter. Ruttgruppen (shop)
 * ändrar inga adresser — /shop, /products/… och övriga sidor ligger kvar
 * där de alltid legat.
 */
export default function ShopLayout({ children }: { children: React.ReactNode }) {
  // Chatten finns bara när den är påslagen (ANTHROPIC_API_KEY satt). Kollen
  // görs här på servern, så utan nyckel skickas ingenting chattrelaterat till
  // besökarens webbläsare.
  const chat = isChatConfigured();
  return (
    <CartProvider>
      <div className="relative flex min-h-screen flex-col">
        <Navbar />
        <main className="relative flex-1">{children}</main>
        <Footer />
      </div>
      <CartDrawer />
      {chat ? <ChatWidget contactEmail={siteConfig.email} /> : null}
      <GlobalFX />
    </CartProvider>
  );
}
