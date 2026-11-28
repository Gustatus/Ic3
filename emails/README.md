# IC3 — mejlmallar

Fyra mejl i IC3:s formspråk. Tre av dem är Shopify-aviseringar som klistras in
som kod, det fjärde är en automatisering.

Alla mallar är mörka (`#050b14`), 600 px breda, byggda med tabeller och inline
CSS så att de håller i Gmail, Outlook och Apple Mail. Logotypen hämtas från
`https://ic3sweden.se/images/brand/Loga-ic3.png` — flyttas den filen slutar
bilden fungera i alla utskick.

---

## 1. Så klistrar du in en aviseringsmall

Gäller `orderbekraftelse.liquid`, `leveransbekraftelse.liquid` och
`overgiven-varukorg.liquid`.

1. Shopify admin → **Inställningar** → **Aviseringar** → **Kundaviseringar**
2. Välj mallen i tabellen nedan → **Redigera kod**
3. Markera allt i rutan (⌘A) och ersätt med hela innehållet i filen
4. **Förhandsgranska** → **Skicka testmejl till dig själv** → **Spara**

| Fil | Avisering i Shopify | Ämnesrad att sätta |
|---|---|---|
| `orderbekraftelse.liquid` | Orderbekräftelse | `Tack för din order {{ order.name }} — IC3SWEDEN` |
| `leveransbekraftelse.liquid` | Leveransbekräftelse | `Din order {{ order.name }} är på väg — IC3SWEDEN` |
| `overgiven-varukorg.liquid` | Övergiven kassa | `Du glömde något i kassan — IC3SWEDEN` |

Två saker att kontrollera samtidigt:

- **Avsändarnamn och svarsadress:** Inställningar → Aviseringar →
  *Avsändare*. Namnet ska vara `IC3SWEDEN`, svarsadressen
  `ic3.kontakt@outlook.com`. Alla mallar uppmanar kunden att svara på mejlet —
  då måste svaret komma fram.
- **Övergiven kassa måste vara påslaget** separat: Inställningar → **Kassa** →
  *Övergivna kassor* → skicka automatiskt efter **1 timme**. Utan det skickas
  mejlet aldrig, hur fin mallen än är.

Testa alltid med **Skicka testmejl** efter varje ändring. Testmejlet fyller i
påhittade orderrader, så du ser layouten men inte dina riktiga siffror.

---

## 2. Välkomstmejlet till klubben

`klubb-valkomstmejl.html` är en **designreferens**, inte en Shopify-mall — det
finns ingen aviseringsmall för nyhetsbrevsanmälan. Öppna filen i webbläsaren
för att se hur mejlet ska se ut, och bygg det sedan i Shopify Email:

1. Shopify admin → **Marknadsföring** → **Automatiseringar**
2. Välj mallen **"Välkomna nya prenumeranter"** → **Använd mall**
3. Byt ut texten mot blocken nedan, sätt bakgrunden mörk och knappen ljusblå
4. **Aktivera** automatiseringen

Utan det här steget får den som går med i klubben **inget mejl alls** — de
läggs bara tyst till i Shopify. Det är den enskilt viktigaste punkten i hela
mappen.

### Textblock att kopiera

**Ämnesrad:** `Välkommen in i kylan — du står på listan`

**Förhandsgranskningstext:** `Härifrån får du varje drop 24 timmar före alla andra.`

**Rubrik:** `Välkommen in i kylan.`

**Brödtext:**

> Du står på listan. Från och med nu får du köplänken till varje drop 24 timmar
> innan den announceras publikt — och mejl samma dag något är tillbaka i lager.
>
> Inget konto, inget lösenord, ingen avgift. Allt kommer hit till inkorgen.

**Punktlista:**

> 01 — 24 timmar före. Köplänken till varje drop innan den blir publik.
> 02 — Restock-varning. Mejl samma dag en slutsåld modell är tillbaka.
> 03 — Insyn bakom droppen. Skisser, prover och datum före alla andra.

**Knapp:** `Se vad som finns nu` → `https://ic3sweden.se/shop`

---

## 3. Drop-mejlet till klubben (skickas manuellt inför varje släpp)

Det här är själva förmånen — skickas **24 timmar innan** du announcerar droppen
publikt på Instagram/TikTok.

1. Shopify admin → **Marknadsföring** → **Skapa kampanj** → **Shopify Email**
2. Målgrupp: **Kundtagg är `ic3-klubb`**
3. Ämnesrad enligt nedan, knapp direkt till produkten
4. Nästa dag: publikt announce i sociala kanaler

**Ämnesrad:** `24 timmar före alla andra: [DROP-NAMN]`

**Brödtext:**

> Du får den här länken ett dygn innan resten av världen. Storlekarna tar slut i
> den ordningen.
>
> [DROP-NAMN] — [PRIS] kr. Frakt 49 kr inom Sverige.

**Knapp:** `Köp nu` → produktlänken

Skickar du aldrig det här mejlet är klubben ett löfte du inte håller. Det är
den enda regeln som räknas.

---

## 4. Ändra en mall

Redigera filen här i repot **och** klistra in den i Shopify — Shopify läser
inte från repot. Filerna här är originalet så att en trasig inklistring alltid
går att återställa.
