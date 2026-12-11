# Egen butik — så fungerar den, och vad som krävs för att slå på den

Skriven 28 november 2026. Det här är kartan över IC3:s egna butik: den som
ersätter Shopify. Läs avsnitt 1–2 för att förstå den, avsnitt 3 för vad som
måste göras innan den kan slås på, och avsnitt 5 för vardagen.

**Läget just nu:** allt är byggt och testat lokalt med simulerade betalningar
och simulerade fraktsedlar. Sajten på ic3sweden.se kör fortfarande Shopify och
gör det tills omkopplaren i avsnitt 4 slås om. Inget i den här ändringen
påverkar den levande butiken förrän dess.

---

## 0. Läget 9 december 2026 — vad som är kvar

**Klart**

- Mollie-konto och bankkonto (verifierat enligt ägaren 2026-12-09).
- Testsajt `test.ic3sweden.se` (gren `shop-test`) med egen butik påslagen,
  simulerade fraktsedlar och en Neon-databas för förhandsvisningar.
- `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET` och `CRON_SECRET` satta i Vercel
  för Preview och Production (2026-12-09).
- Databasen migreras och produkten läggs in **automatiskt vid varje
  driftsättning** som har `DATABASE_URL` (`scripts/vercel-build.sh`). Ingen
  behöver köra `db:migrate` för hand längre. Lagret rörs aldrig.
- Köpvillkor och integritetspolicy nämner nu Mitt konto, kakan `ic3_konto`
  och rabattkoder (fortfarande utkast att godkänna, se 9).

**Kvar — i den här ordningen**

| # | Vad | Vem | Var |
|---|---|---|---|
| 1 | Kontrollera att Swish, Kort och Klarna står som *Aktiverad* | Ägaren | Mollie → Inställningar → Online betalningar |
| 2 | Skapa Mollie-nycklar (test + live), kopiera dem direkt | Ägaren | Mollie → Utvecklare → API-nycklar |
| 3 | `MOLLIE_API_KEY=test_…` för Preview | Ägaren | Vercel → ic3 → Settings → Environment Variables |
| 4 | Eget Resend-konto för IC3 och domänen `ic3sweden.se` där | Ägaren | resend.com (inte Gustatus-kontot) |
| 5 | Resends DNS-poster in i Loopia (se 3.4) | Ägaren | Loopia → ic3sweden.se → DNS-editor |
| 6 | `RESEND_API_KEY` + `EMAIL_FROM` i Vercel | Ägaren | Vercel |
| 7 | Org.nr, adress, telefon, momsfrågan | Ägaren | test.ic3sweden.se/admin → Inställningar |
| 8 | Testköp hela vägen på testsajten | Ägaren | test.ic3sweden.se |
| 9 | Läsa och godkänna villkor + integritetspolicy | Ägaren | /legal/villkor, /legal/integritet |
| 10 | Koppla databasen till **Production** | Ägaren | Vercel → Storage → databasen → Connect Project → Production |
| 11 | `read_orders` på Shopify-appen, sedan import | Ägaren | Shopify → Appar → IC3 Site Backend; admin → Inställningar |
| 12 | Vercel Pro (butik som tar betalt) | Ägaren | Vercel → Settings → Billing |
| 13 | Slå i gren till `main`, live-nyckel, slå om | Ägaren säger ja | Avsnitt 4, steg 5–7 |

PostNord-API (3.3) är inget släppkrav: butiken går i manuellt läge tills
PostNord godkänt.

---

## 1. Vad som byts ut

| Förut | Nu |
|---|---|
| Shopify Basic, 359 kr/mån + SYNKA+ | Ingen plattformsavgift |
| Shopifys kassa på shop.ic3sweden.se | Egen kassa på ic3sweden.se/kassa |
| Shopify Payments | Mollie: Swish, kort (inkl. Apple Pay/Google Pay) och Klarna |
| Ordrar, kunder, lager i Shopify-admin | ic3sweden.se/admin |
| Fraktsedel för hand i PostNord Portal | Bokas automatiskt via PostNords API (se 3.3) |
| Shopifys mejlmallar | Egna mejl i IC3:s formspråk, via Resend |
| Shopify Email för klubbutskick | Utskick direkt från admin |

### Varför Mollie

Kravet var Swish + Klarna + kort till lägsta kostnad. Prislistorna lästes hos
respektive leverantör 2026-11-28:

| | Fast avgift | Swish | Kort | Klarna |
|---|---|---|---|---|
| Mollie | 0 kr | 0,90 % + 3 kr | 1,20–1,80 % + 2,80 kr | 2,99 % + 5,15 kr |
| Stripe | 0 kr | 1 % + 3 kr | 1,5 % + 1,80 kr | 2,99 % + 4,00 kr |

Vid 10 ordrar à 348 kr i månaden blir det cirka 83–89 kr hos Mollie och 82 kr
hos Stripe (egen uträkning med antagandet 50 % Swish, 30 % kort, 20 % Klarna).
Priset skiljer alltså inte. Det som avgör är att **Stripes Swish fortfarande är
en stängd förhandsversion** som man ansöker om, medan Mollie erbjuder alla tre
öppet. Källor: stripe.com/se/pricing, mollie.com/se/pricing,
docs.stripe.com/payments/swish, docs.mollie.com/docs/swish.

Betalningen är byggd bakom ett eget gränssnitt i koden. Att byta leverantör
senare är en fil, inte en ombyggnad.

---

## 2. Vad som händer när någon handlar

```
Kund klickar "Betala"
  → ordern skapas (obetald) och kepsen reserveras i lagret
  → kunden skickas till Mollie och betalar
  → Mollie meddelar sajten → sajten frågar Mollie vad som faktiskt gäller
  → ordern blir betald, lagret räknas ner
  → fraktsedel bokas hos PostNord (eller hamnar i "att boka" i manuellt läge)
  → kunden får orderbekräftelse med spårningsnummer
  → ni får mejl "Ny order" med fraktsedeln bifogad som PDF
  → ni skriver ut, klistrar på och lämnar in
  → PostNords första skanning → kunden får "Nu är den på väg"
  → levererad → några dagar senare: "Hur blev det?" (omdöme)
```

### Skyddsnäten — så att ingen order tappas eller dubbleras

- **Priset kommer från databasen.** Webbläsaren säger bara vilken vara och hur
  många. Den kan inte påverka vad det kostar.
- **Ordern finns innan kunden betalar.** En betalning kan aldrig komma in för
  en order som inte finns.
- **Lagret kan inte översäljas.** Två som köper den sista kepsen samtidigt:
  exakt en lyckas. Databasen själv vägrar negativt saldo.
- **Samma betalningsbesked två gånger gör ingenting andra gången.**
- **Missat besked fångas ändå.** Kommer aldrig Mollies besked fram frågar
  sajten själv — när kunden landar på ordersidan, och i den schemalagda
  körningen. En betald order räddas, en övergiven släpper sitt lager.
- **En fraktsedel bokas aldrig två gånger.** Avbryts en bokning mitt i anropet
  vet ingen om PostNord skapade en fraktsedel. Då bokas den **inte** om
  automatiskt — ordern flaggas och ni får ett mejl.
- **Allt som går fel hamnar på ett ställe.** "Kräver åtgärd" högst upp i admin,
  plus mejl till `ic3.kontakt@outlook.com`.

Detta är inte bara påståenden: 67 automatiska tester kör hela flödet mot en
riktig databas (`npm test`) — bland annat dubbelköp av sista varan, samma
betalningsbesked flera gånger, betalning som kommer för sent, avbruten
fraktbokning och återbetalning över ordersumman.

---

## 3. Det här måste ni göra — ingen kan göra det åt er

Ordnat så att det med längst väntetid kommer först.

### 3.1 Betalningar: Mollie-konto (väntetid upp till 10 arbetsdagar)

1. Skapa konto på mollie.com för **Ferdin Sweden AB**. Det ska göras av en
   firmatecknare: Mollie vill ha bolagsuppgifter, verklig huvudman, legitimation
   och ett bankkonto som verifieras med en liten betalning.
2. Aktivera betalsätten **Swish, Kort och Klarna** under Inställningar →
   Online betalningar. Begärda 2026-12-01; Mollie anger 1–2 dagars granskning
   per betalsätt, men aktiverar dem först när registreringen (bankkontot)
   är klar. I testläge räknas de som aktiva direkt.
3. Skapa API-nycklar under Utvecklare → API-nycklar (Standard-API-nyckel,
   profil ic3sweden.se). Det finns ingen nyckel förrän man skapar en.
   Testnyckeln (`test_…`) gick att skapa 2026-12-01, innan bankkontot var
   verifierat — lägg in den först. Kopiera nyckeln när den skapas; listan
   över nycklar visar den inte.
4. Registrera domänen `ic3sweden.se` på webbplatsprofilen i Mollie.

Mollie kräver att sajten visar priser, villkor och kontaktuppgifter — se 3.5.

### 3.2 Databas (10 minuter)

Vercel → Project `ic3` → Storage → **Neon Postgres** → Create. Då läggs
`DATABASE_URL` in automatiskt. Gratisnivån räcker gott för butikens storlek.

Migreringar och produktraden sköts av driftsättningen själv
(`scripts/vercel-build.sh`, körs av Vercel via `vercel-build`): finns
`DATABASE_URL` körs `db:migrate` och `db:seed` före bygget. Båda går att
köra om — redan körda migreringar hoppas över och ett befintligt lagersaldo
skrivs aldrig över. Produkten skapas med 0 i lager; rätt saldo kommer från
importen (4.3) eller sätts under Lager.

**Produktion:** databasen som finns idag är bara kopplad till Preview.
Antingen kopplar ni samma databas även till Production (enklast — då följer
testordrar med, rensa dem eller börja om), eller skapar en ny för Production.
Välj en ny om ni vill hålla testordrar borta från bokföringen.

### 3.3 PostNord: API-nyckel (väntetid: okänd, PostNord godkänner)

Automatisk bokning kräver att PostNord släpper in kundnumret i deras
Booking API. Den som har PostNord-inloggningen gör detta:

1. Registrera er på **atdeveloper.postnord.com** (testmiljö) och
   **developer.postnord.com** (skarp). Nyckeln kommer i registreringsmejlet.
2. Mejla **kundintegration.se@postnord.com**: ni vill boka *PostNord Home
   Small Prio (tjänstekod 86)* via Booking API med ert kundnummer, från eget
   system. Fråga vad som krävs för godkännande och be om ett `applicationId`.
3. PostNord skriver att etiketter för brevtjänster ska godkännas av dem innan
   skarp drift. Räkna med att de vill se en testetikett.

**Läget 2026-12-11.** PostNord (Christopher Hedqvist, Kundintegration)
svarade: kundnumret 93696097 betyder att Ferdin Sweden AB redan är
avtalskund. Gången är: registrera er i testmiljön atdeveloper.postnord.com →
lägg nyckeln som `POSTNORD_API_KEY` för Preview i Vercel → ta bort
`SHIPPING_MODE=simulated` på grenen `shop-test` → lägg en testorder på
test.ic3sweden.se → mejla kollinumret till kundintegration.se@postnord.com →
de verifierar och skickar ett `applicationId` för produktion. Då:
skarp nyckel från developer.postnord.com, `POSTNORD_APPLICATION_ID` och
`POSTNORD_ENV=production` i Production. `POSTNORD_CUSTOMER_NUMBER` och
`POSTNORD_LABEL_TYPE=small` (Preview) är redan satta.

Obs: butiken bokar som standard *Home Small Prio* (86) med 700 g, men
fraktsedlarna som bokats för hand hittills är *Home Small Ekonomi*, max
250 g. Bestäm vilken som gäller innan första API-bokningen — tjänsten väljs
i `src/server/settings.ts` och vikten på varianten i admin.

**Tills dess fungerar butiken i manuellt läge**, precis som idag fast med
bättre stöd: ordern dyker upp under *Packa & skicka*, ni bokar fraktsedeln i
PostNord Portal som vanligt, klistrar in spårningsnumret på ordern — och
kunden får sitt mejl automatiskt.

Ärligt om läget: PostNord-kopplingen är skriven efter deras publicerade
specifikation men har **inte kunnat köras mot PostNord** utan nyckel. Två saker
avgörs av första testbokningen: att tjänst 86 ger en PDF-etikett från
API:t, och att det lilla etikettformatet (75×105 mm, det som passar era
2×4-ark) går att välja för den tjänsten.

### 3.4 Mejl: avsändardomän (30 minuter + DNS)

Mejlen skickas via Resend. Två val som är era:

- **Vilket Resend-konto.** Det konto som finns idag tillhör Gustatus och har
  bara `gustatus.se`. IC3 är ett annat bolag och bör ha eget konto. Resend har
  en gratisnivå — kontrollera att den räcker för era utskick när ni skapar
  kontot.
- **Verifiera `ic3sweden.se`** i Resend: tre DNS-poster hos den som sköter
  domänen. Sätt sedan `RESEND_API_KEY` och
  `EMAIL_FROM="IC3SWEDEN <order@ic3sweden.se>"`.

**Så läggs posterna in i Loopia.** Domänen ligger hos Loopia (namnservrar
`ns1/ns2.loopia.se`). Resend visar exakta värden när domänen läggs till —
DKIM-nyckeln är unik och måste kopieras därifrån. Med region EU ser det ut så
här:

| Loopia: underdomän | Typ | Värde |
|---|---|---|
| `send` | MX (prioritet 10) | `feedback-smtp.eu-west-1.amazonses.com` |
| `send` | TXT | `v=spf1 include:amazonses.com ~all` |
| `resend._domainkey` | TXT | den långa `p=…`-nyckeln från Resend |
| `_dmarc` | TXT | `v=DMARC1; p=none;` (rekommenderas) |

I Loopia Kundzon: ic3sweden.se → DNS-editor → *Lägg till underdomän* för
varje namn ovan, sedan *Lägg till post*. Rör inte `@`, `www` eller `test` —
de pekar på Vercel. Rör inte heller befintliga MX-poster på `@` om ni tar emot
mejl på domänen. Tryck *Verify* i Resend; det brukar ta några minuter till en
timme.

Utan detta **skickas inga mejl** — de sparas i admin → Händelser och syns där,
men kunden får ingenting. Det är därför det här steget är ett släppkrav.

### 3.5 Uppgifter som saknas — krävs i lag på en egen kassa

Fyll i under admin → Inställningar:

- **Organisationsnummer** och **postadress** för Ferdin Sweden AB. Måste stå
  på kvitto och på sajten (e-handelslagen, distansavtalslagen).
- **Avsändaradress och telefon** för fraktsedlarna.
- **Moms: är bolaget momsregistrerat?** Det styr om kvittot visar
  "varav moms" och om "inkl. moms" får stå på sajten. Frågan har varit öppen
  sedan juli. Butiken är inställd på *ja, 25 %* — stämmer inte det måste
  reglaget ändras **innan** första ordern, annars blir kvittona fel.

### 3.6 Vercel: miljövariabler och plan

Alla variabler står förklarade i `.env.example`. Utöver nycklarna ovan:
`ADMIN_PASSWORD` (minst 12 tecken), `ADMIN_SESSION_SECRET`, `CRON_SECRET`.

Två saker att känna till om Vercel:

- **Hobby-planen är enligt Vercels villkor till för icke-kommersiellt bruk.**
  En butik som tar betalt ska ligga på Pro. Kontrollera vilken plan kontot har
  och vad Pro kostar idag — det gick inte att läsa ut härifrån.
- Den schemalagda säkerhetskörningen är satt till **en gång per dygn**. Kontot
  ligger på Hobby, och där går det inte att schemalägga oftare — ett tätare
  schema gör att hela driftsättningen misslyckas. Därför kompletteras den av
  att vanlig trafik (en kund i kassan, någon som öppnar admin) startar samma
  körning om det gått mer än tio minuter. På Pro kan `schedule` i
  `vercel.json` ändras till `*/15 * * * *`.

---

## 4. Omkopplingen — i den här ordningen

Inget av detta är gjort. Varje steg är ert beslut.

1. **Förhandsvisning.** Lägg in testnycklar (Mollie `test_…`, PostNord sandbox
   eller manuellt läge) för *Preview*-miljön i Vercel, sätt
   `NEXT_PUBLIC_SHOP_BACKEND=own` där, och öppna förhandsvisningen av grenen
   `own-shop`.
2. **Testköp.** Lägg en order hela vägen: kassa → Mollies testsida →
   orderbekräftelse i inkorgen → fraktsedel → markera skickad → spårningsmejl.
   Testbetalning i SEK är bekräftad lokalt 2026-12-01 (`npm run mollie:probe`
   och ett testköp: misslyckad → nytt försök → betald → delåterbetalning),
   trots att Mollies testsida säger att testläget bara stöder EUR. Det som
   återstår att prova här är webhooken, som Mollie inte kan nå på localhost.
3. **Importera från Shopify.** Admin → Inställningar → *Förhandsgranska*, sedan
   *Importera*. Tar med kunder (med samtycke exakt som det står — den som
   avregistrerat sig förblir avregistrerad), orderhistorik och lagersaldo.
   Orderhistoriken kräver att Shopify-appen "IC3 Site Backend" har behörigheten
   `read_orders`. Importen är inte körd mot riktiga Shopify än; förhandsgranska
   först och läs rapporten.
4. **Räkna lagret för hand** och rätta saldot under Lager om det skiljer sig.
5. **Riktiga nycklar** i *Production*: `MOLLIE_API_KEY=live_…`, och
   `POSTNORD_ENV=production` först när PostNord godkänt.
6. **Slå om:** `NEXT_PUBLIC_SHOP_BACKEND=own` i Production → Redeploy.
7. **Ett skarpt köp** med eget kort direkt efteråt. Återbetala det från admin.
8. **Låt Shopify ligga kvar en månad** innan abonnemanget sägs upp. Gamla
   ordrar kan behöva återbetalas där, och det är er väg tillbaka.

**Ångra:** ta bort `NEXT_PUBLIC_SHOP_BACKEND` (eller sätt `shopify`) och
deploya om. Sajten kör Shopify igen. Ordrar som lagts i den egna butiken finns
kvar i admin.

---

## 5. Vardagen

Allt sker på **ic3sweden.se/admin**. Fungerar i mobilen.

| När | Gör så här |
|---|---|
| Mejlet "Ny order" kommer | Skriv ut den bifogade fraktsedeln, klistra på, lämna in. Klart — resten sker av sig självt när PostNord skannar. |
| Flera ordrar samtidigt | Admin → *Packa & skicka* → markera → *Skriv ut fraktsedlar* (en PDF). |
| Manuellt läge | Boka i PostNord Portal, klistra in spårningsnumret på ordern. |
| "Kräver åtgärd" lyser | Öppna ordern. Texten säger vad som är fel och vad som ska göras. |
| Kund ångrar köpet | Ordern → *Återbetala*. Bocka i "återför till lager" om varan kommit tillbaka. |
| Ny leverans av varor | *Lager* → justera saldot med orsak "Inleverans". |
| Nytt drop | *Utskick* → skriv mejlet → *Skicka test till oss* → skicka till klubben. **24 timmar före** publik release. |
| Omdöme inkommet | *Recensioner* → godkänn eller avslå. Inget publiceras utan godkännande. |
| Bokföring | *Ordrar* → exportera CSV för perioden (netto, moms, frakt, betalsätt). |

**Återbetala alltid från admin, inte i Mollies egen panel.** En återbetalning
som görs direkt hos Mollie syns inte i admin, och då stämmer inte order och
lager med verkligheten.

### Rabattkoder

Admin → **Rabattkoder**. En kod ger procent eller kronor på varorna, eller fri
frakt. Rabatten dras aldrig från frakten. Möjliga villkor: minsta köp, start-
och slutdatum, max antal användningar, en gång per kund.

- En kod räknas som använd så fort en order med den finns, även en obetald.
  Betalas ordern aldrig blir användningen ledig igen.
- En kod kan stängas av men inte ändras. Gör en ny kod om villkoren ska vara
  andra, så stämmer historiken.
- Gäller koden inte längre när kunden trycker Betala stoppas köpet med ett
  meddelande — kunden debiteras aldrig fullt pris utan att ha sett det.
- Bokföringsexporten har kolumnerna *Rabatt inkl. moms* och *Rabattkod*.
- Fria fraktgränsen (om ni sätter en) räknas på varuvärdet **efter** rabatt.

### Mitt konto

Kunden loggar in på `/konto` med en länk som mejlas till adressen — inget
lösenord. Länken gäller i 15 minuter och fungerar en gång. Där ser kunden sina
betalda ordrar, kan ändra namn och mobilnummer och gå med i eller lämna
klubben. Kontot är samma kundrad som redan finns i admin → Kunder; inget
skapas av att någon ber om en länk.

Utan mejltjänst (avsnitt 3.4) går länken inte att skicka. Sidan säger då att
inloggningen öppnar snart i stället för att lova ett mejl.

---

## 6. Chatten och orderspårningen

**Chatten** (IC3-assistenten, nere till höger i butiken) svarar på frågor om
frakt, retur, storlek och klubben. Den är byggd men **avstängd tills
`ANTHROPIC_API_KEY` är satt** — utan nyckel visas den inte alls.

- Den säger tydligt att den är en AI och kan ha fel.
- Den kan inte se ordrar eller kunduppgifter. Frågor om en viss order
  hänvisas till *Spåra order* och till mejlen.
- Inga chattsamtal sparas. Det kunden skriver skickas till Anthropic för att
  få ett svar — därför står det "skriv inga personuppgifter" i rutan, och
  därför nämns Anthropic i integritetspolicyn för den egna butiken. Slår ni
  på chatten **innan** omkopplingen måste den nuvarande policyn kompletteras.
- **Kostnad:** förvalet är modellen Claude Opus 5.5 (4 USD per miljon tokens
  in, 20 USD ut). Med `CHAT_MODEL=claude-haiku-5-5` kostar det 0,10 / 0,50 USD
  — fyrtio gånger billigare, och fullt tillräckligt för den här sortens
  frågor. Valet är ert. Prislistan är Anthropics, avläst 2026-11-03.
- Chatten har inte kunnat provas med en riktig modell härifrån (ingen nyckel).
  Läs igenom några svar själva innan ni lämnar den påslagen.

**Spåra order** (`/spara-order`): kunden fyller i ordernummer och e-post och
får länken till sin ordersida **på mejl**. Den visas medvetet inte direkt på
skärmen: ordernummer går i följd och en e-postadress är sällan hemlig, så
kombinationen bevisar inte vem som frågar — och ordersidan visar namn och
hemadress.

## 7. Det som ändrats i butiken för kunden

Gäller oavsett vilket system som är påslaget:

- **Texterna följer lagret.** Startsidan, hero och Drop 01-sidan sa
  fortfarande "Restock 1 augusti" och "Gå med i väntelistan" — fyra månader
  efter att kepsen kom tillbaka. Nu står det "I lager nu" med köpknapp när
  varan finns, och "Slutsåld — gå med i klubben" när den inte gör det.
- **Köpknapp som alltid syns i mobilen.** Knappen låg mer än en skärm ner på
  produktsidan. Nu finns en fast köprad längst ner tills den riktiga syns.
- **Raka besked vid köpknappen:** i lager, skickas inom 1–3 arbetsdagar,
  frakt 49 kr, 14 dagars ångerrätt. *"Skickas inom 1–3 arbetsdagar" är ett
  löfte ni måste kunna hålla — ändra texten om det inte stämmer.*
- **"Bara N kvar"** visas när lagret är fem eller färre (egen butik).
- **Riktiga 404-svar** och inga hemliga länkar till Google Analytics.

## 8. Tekniken, kort

- **Kod:** `src/server/` är butiken (ordrar, lager, betalning, frakt, mejl,
  jobbkö). `src/app/admin` är adminvyn. `src/app/(checkout)` är kassan.
- **Databas:** Postgres. Schemat ligger i `src/server/db/schema.ts`,
  ändringar görs med `npm run db:generate` + `npm run db:migrate`.
- **Tester:** `npm test`. Kräver en lokal Postgres med databasen `ic3_test`.
- **Lokalt:** `.env.local` med `PAYMENT_PROVIDER=dev` och
  `SHIPPING_MODE=simulated` kör hela flödet utan konton. `npm run db:demo`
  fyller databasen med exempelordrar.
- **Omkopplaren:** `src/lib/backend.ts`. Shopify-koden ligger kvar orörd så
  länge den behövs för att kunna gå tillbaka.

## 9. Känt och inte löst

- PostNord-, Mollie- och Shopify-importkoden är skriven efter respektive
  dokumentation men **inte körd mot de riktiga tjänsterna**. Det kräver era
  nycklar. Steg 1–3 i avsnitt 4 är provet.
- Återbetalningar gjorda direkt i Mollies panel speglas inte i admin.
- Det går inte att lägga upp en ny produkt eller ladda upp bilder i admin
  ännu — bara ändra den som finns. Nästa drop läggs in via kod.
- Etikettutskrift på 2×4-ark förutsätter att PostNord levererar det lilla
  etikettformatet via API:t. Gör de inte det skrivs etiketterna ut en per
  sida.
- Rabattkoder och kundkonton (2026-12-01) är provade lokalt och mot Mollies
  testläge, inte i drift. Det finns inga kampanjpriser eller automatiska
  erbjudanden — bara koder som kunden skriver in.
- Villkor och integritetspolicy är uppdaterade som **utkast**. De ska läsas
  och godkännas av er — ingen här intygar att de uppfyller lagen.
- Enhetsekonomin är densamma som förut: frakten kostar 56,27 kr exkl. moms
  och kunden betalar 49 kr. Det löser inte den här ombyggnaden.
