/**
 * Integritetspolicy för den egna butiken.
 *
 * UTKAST. Den räknar upp vilka uppgifter systemet faktiskt hanterar och vilka
 * leverantörer som får dem — det är hämtat ur koden. Rättslig grund,
 * lagringstider och formuleringar ska granskas och godkännas av ägaren innan
 * butiken slås om — se docs/egen-butik.md.
 */
import { legalFacts } from "./company";

export async function OwnPrivacy() {
  const { company } = await legalFacts();
  const mail = <a href={`mailto:${company.email}`}>{company.email}</a>;
  return (
    <>
      <span className="chip">Legal</span>
      <h1>IC3 — Integritetspolicy</h1>
      <p>Senast uppdaterad: 2026-12-09</p>
      <p>
        Här står vilka personuppgifter vi hanterar, varför, hur länge och vilka
        som får ta del av dem. Personuppgiftsansvarig är {company.legalName}
        {company.orgNumber ? `, org.nr ${company.orgNumber}` : ""}. Frågor
        skickar du till {mail}.
      </p>

      <h2>1. Vilka uppgifter vi hanterar</h2>
      <ul>
        <li>
          <strong>När du handlar:</strong> namn, leveransadress, e-postadress,
          mobilnummer, vad du köpt, belopp, betalsätt och orderns status.
        </li>
        <li>
          <strong>När du loggar in på Mitt konto:</strong> din e-postadress,
          när du bad om en inloggningslänk och när du senast var inloggad. Vi
          har inget lösenord att spara — du loggar in med en länk som mejlas
          till dig.
        </li>
        <li>
          <strong>När du använder en rabattkod:</strong> vilken kod du använde
          och hur mycket den drog av, kopplat till ordern.
        </li>
        <li>
          <strong>När du går med i IC3 Klubb eller nyhetsbrevet:</strong> din
          e-postadress, när du anmälde dig och var.
        </li>
        <li>
          <strong>När du skriver till oss:</strong> namn, e-postadress och det
          du skriver.
        </li>
        <li>
          <strong>När du lämnar ett omdöme:</strong> betyg, text och det namn du
          väljer att visa.
        </li>
        <li>
          <strong>När du besöker sajten:</strong> teknisk information som
          IP-adress, och — om du godkänt det — besöksstatistik via cookies.
        </li>
      </ul>
      <p>
        Kortuppgifter hanteras enbart av betalleverantören. Vi ser eller sparar
        dem aldrig.
      </p>

      <h2>2. Varför, och med vilken rättslig grund</h2>
      <ul>
        <li>
          <strong>Leverera din order</strong> och sköta retur, reklamation och
          support — för att fullgöra avtalet med dig.
        </li>
        <li>
          <strong>Bokföring</strong> — en rättslig förpliktelse enligt
          bokföringslagen.
        </li>
        <li>
          <strong>Utskick till klubben och nyhetsbrevet</strong> — ditt
          samtycke. Du tar tillbaka det när som helst via länken i varje mejl.
        </li>
        <li>
          <strong>En fråga om omdöme efter leverans</strong> och arbetet med att
          förbättra sajten — vårt berättigade intresse. Du kan invända mot det.
        </li>
      </ul>

      <h2>3. Vilka som får uppgifterna</h2>
      <p>Vi säljer aldrig uppgifter. De delas bara med leverantörer som behövs för att butiken ska fungera:</p>
      <ul>
        <li><strong>Mollie</strong> — betalning (Swish, kort, Klarna).</li>
        <li>
          <strong>PostNord</strong> — leverans. De får namn, adress, mobilnummer
          och e-postadress för att kunna leverera och avisera.
        </li>
        <li><strong>Resend</strong> — skickar våra mejl.</li>
        <li><strong>Vercel</strong> och vår databasleverantör — drift av sajten och lagring av order- och kunduppgifter.</li>
        <li>
          <strong>Anthropic</strong> — om du använder chatten på sajten skickas
          det du skriver dit för att assistenten ska kunna svara. Skriv därför
          inga personuppgifter i chatten. Vi sparar inte chattsamtalen.
        </li>
      </ul>
      <p>
        Några av leverantörerna finns utanför EU/EES. Överföringen sker då med
        stöd av EU-kommissionens standardavtalsklausuler eller ett beslut om
        adekvat skyddsnivå.
      </p>

      <h2>4. Hur länge vi sparar uppgifterna</h2>
      <ul>
        <li>Order- och betalningsuppgifter: sju år, enligt bokföringslagen.</li>
        <li>E-postadress för utskick: tills du avregistrerar dig.</li>
        <li>
          Inloggning på Mitt konto: en inloggningslänk gäller i 15 minuter och
          en inloggning i 30 dagar. Därefter raderas de automatiskt.
        </li>
        <li>Meddelanden till oss: så länge ärendet kräver och en rimlig tid därefter.</li>
        <li>Omdömen: så länge de visas på sajten, eller tills du ber oss ta bort dem.</li>
      </ul>

      <h2>5. Dina rättigheter</h2>
      <p>
        Du har rätt att få veta vilka uppgifter vi har om dig, få dem rättade
        eller raderade, begränsa eller invända mot behandlingen och få ut dem i
        ett format du kan ta med dig. Uppgifter som bokföringslagen kräver kan vi
        inte radera i förtid, men vi tar bort allt annat som pekar ut dig. Skriv
        till {mail}.
      </p>
      <p>
        Är du missnöjd med hur vi hanterar dina uppgifter kan du klaga hos
        Integritetsskyddsmyndigheten (IMY), imy.se.
      </p>

      <h2>6. Cookies</h2>
      <p>
        Loggar du in på Mitt konto sparas en cookie som heter{" "}
        <code>ic3_konto</code>. Den behövs för att du ska förbli inloggad,
        innehåller inga personuppgifter i klartext och försvinner när du loggar
        ut eller efter 30 dagar. Det du skriver i kassan sparas bara i
        webbläsarens flik tills du stänger den. Besöksstatistik används bara om
        du godkänt det.
      </p>

      <h2>7. Säkerhet</h2>
      <p>
        All trafik till och från sajten är krypterad (https), och bara de som
        sköter butiken har åtkomst till order- och kunduppgifterna.
      </p>
    </>
  );
}
