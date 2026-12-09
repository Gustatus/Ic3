/**
 * Köpvillkor för den egna butiken.
 *
 * UTKAST. Texten beskriver hur butiken faktiskt fungerar (betalning, frakt,
 * ångerrätt, reklamation), men den är inte juridiskt granskad. Ägaren ska läsa
 * och godkänna den innan butiken slås om från Shopify — se docs/egen-butik.md.
 */
import Link from "next/link";

import { legalFacts } from "./company";

export async function OwnTerms() {
  const { company, vatRegistered, shippingKr } = await legalFacts();
  const address = [company.address1, [company.postalCode, company.city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  return (
    <>
      <span className="chip">Legal</span>
      <h1>IC3 — Köpvillkor</h1>
      <p>Senast uppdaterad: 2026-12-09</p>
      <p>
        De här villkoren gäller när du handlar på ic3sweden.se. Läs dem innan du
        slutför ett köp — du godkänner dem i kassan.
      </p>

      <h2>1. Vem du handlar av</h2>
      <p>
        IC3SWEDEN drivs av {company.legalName}
        {company.orgNumber ? `, org.nr ${company.orgNumber}` : ""}
        {address ? `, ${address}` : ""}. Du når oss på{" "}
        <a href={`mailto:${company.email}`}>{company.email}</a>.
      </p>

      <h2>2. Beställning</h2>
      <p>
        Du måste vara minst 18 år eller ha målsmans godkännande för att handla.
        Köpet är bindande när betalningen har gått igenom. Du får då en
        orderbekräftelse via e-post med ordernummer och en länk där du kan följa
        ordern. Kontrollera att uppgifterna stämmer och hör av dig direkt om
        något är fel.
      </p>

      <h2>3. Priser och betalning</h2>
      <p>
        Alla priser anges i svenska kronor
        {vatRegistered ? " och inkluderar moms (25 %)" : ""}. Frakt tillkommer
        med {shippingKr} kr per order och visas i kassan innan du betalar.
      </p>
      <p>
        Du betalar med Swish, kort eller Klarna. Betalningen hanteras av vår
        betalleverantör Mollie — vi ser eller sparar aldrig dina kortuppgifter.
        Väljer du Klarna gäller dessutom Klarnas egna villkor.
      </p>

      <h2>4. Rabattkoder</h2>
      <p>
        En rabattkod skrivs in i kassan och gäller på varorna, inte på frakten
        (om koden inte uttryckligen ger fri frakt). Villkoren för en kod — till
        exempel minsta köp, giltighetstid, hur många gånger den kan användas och
        om den gäller en gång per kund — står där koden delas ut. Koder kan inte
        kombineras, bytas mot pengar eller användas i efterhand på en redan
        lagd order. Gäller koden inte längre när du betalar säger kassan det
        innan du debiteras. Ångrar du ett köp med rabatt får du tillbaka det du
        faktiskt betalade.
      </p>

      <h2>5. Leverans</h2>
      <p>
        Vi skickar inom Sverige med PostNord. Ordern packas normalt inom 1–3
        arbetsdagar och leveransen tar därefter vanligtvis 2–4 arbetsdagar. Du
        får ett spårningsnummer via e-post, och PostNord aviserar via sms.
        Leveranstiderna är uppskattningar; blir en leverans kraftigt försenad
        har du de rättigheter som följer av konsumentköplagen.
      </p>

      <h2>6. Ångerrätt</h2>
      <p>
        Du har 14 dagars ångerrätt enligt distansavtalslagen. Tiden räknas från
        den dag du tar emot varan. Meddela oss på{" "}
        <a href={`mailto:${company.email}`}>{company.email}</a> och uppge ditt
        ordernummer — du kan också använda Konsumentverkets ångerblankett, som
        finns på konsumentverket.se.
      </p>
      <ul>
        <li>Skicka tillbaka varan inom 14 dagar från att du meddelat oss.</li>
        <li>Du står själv för returfrakten.</li>
        <li>
          Vi betalar tillbaka det du betalat, inklusive den ursprungliga
          frakten, inom 14 dagar från att vi fått ditt meddelande — men vi får
          vänta tills varan kommit tillbaka eller du visat att den är skickad.
          Återbetalningen går till samma betalsätt som du använde.
        </li>
        <li>
          Du får prova varan som i en butik. Har den hanterats mer än så kan vi
          göra avdrag för värdeminskningen.
        </li>
      </ul>

      <h2>7. Reklamation</h2>
      <p>
        Är varan felaktig har du rätt att reklamera enligt konsumentköplagen —
        upp till tre år från köpet. Hör av dig inom skälig tid från att du
        upptäckt felet, gärna med en bild, till{" "}
        <a href={`mailto:${company.email}`}>{company.email}</a>. Vid godkänd
        reklamation står vi för returfrakten.
      </p>

      <h2>8. Tvist</h2>
      <p>
        Kan vi inte lösa en tvist tillsammans kan du vända dig till Allmänna
        reklamationsnämnden (ARN), arn.se.
      </p>

      <h2>9. Omdömen</h2>
      <p>
        Omdömen på sajten kan bara lämnas av kunder som har köpt varan, via en
        personlig länk som skickas efter leverans. Vi läser varje omdöme innan
        det publiceras, men vi tar inte bort omdömen för att de är negativa.
      </p>

      <h2>10. Mitt konto</h2>
      <p>
        Du behöver inget konto för att handla. Vill du se dina ordrar loggar du
        in på <Link href="/konto">Mitt konto</Link> med en länk som mejlas till
        din e-postadress. Kontot är kostnadsfritt och du kan be oss ta bort det
        när som helst.
      </p>

      <h2>11. Personuppgifter</h2>
      <p>
        Hur vi hanterar dina personuppgifter beskrivs i vår{" "}
        <Link href="/legal/integritet">integritetspolicy</Link>.
      </p>

      <h2>12. Ändringar</h2>
      <p>
        Vi kan uppdatera villkoren. För ditt köp gäller de villkor som låg på
        sajten när du lade ordern.
      </p>
    </>
  );
}
