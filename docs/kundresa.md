# Kundresan — vad som händer efter köpet, och var du kollar det

Skriven 17 augusti 2026. Det här dokumentet är kartan: vilket mejl som går ut
när, var klubben ligger, och hur du ser läget utan att gräva i Shopify.

> **Uppdaterat 11 december 2026:** Shopify används inte längre. Butikens egen
> backend skickar alla mejl (orderbekräftelse, skickat, klubbvälkomst,
> kampanjer), med mallarna i `src/server/email/templates.ts`. Shopify-mallarna
> i `emails/` är borttagna, och avsnitt 2 och 6 nedan är historik.

---

## 1. Nuläget innan den här genomgången

Efter ett köp fick kunden **två mejl, båda Shopifys standardmallar**: en vit
orderbekräftelse med Shopify-typsnitt och en leveransbekräftelse. Inget mer.
Ingen välkomst, ingen anledning att komma tillbaka, ingenting som såg ut som
IC3.

Det syns i siffrorna: **0 % återköp på sju månader**. Med en produkt i
sortimentet finns det förvisso inget andra köp att göra — men det fanns inte
heller någon kontakt mellan köpen. En kund som handlade i december 2025 hörde
aldrig av oss igen.

Det som saknades helt:

- **Klubb/medlemskap** — fanns inte. Bara en nyhetsbrevsruta i sidfoten.
- **Välkomstmejl** — den som anmälde sig fick inget kvitto alls på det.
- **Överblick** — för att se prenumeranter eller meddelanden krävdes
  inloggning i Shopify-admin och rätt filter.

---

## 2. Mejlkedjan efter ett köp

| # | Mejl | Skickas | Av vem | Ändras i |
|---|---|---|---|---|
| 1 | **Orderbekräftelse** | direkt vid köp | Shopify | Inställningar → Aviseringar → Orderbekräftelse |
| 2 | **Leveransbekräftelse** | när du markerar ordern som distribuerad | Shopify | Inställningar → Aviseringar → Leveransbekräftelse |
| 3 | **Övergiven kassa** | 1h efter avbrutet köp | Shopify | Inställningar → Kassa + Aviseringar |
| 4 | **Välkommen till klubben** | vid anmälan på /klubb | Shopify Email-automatisering | Marknadsföring → Automatiseringar |
| 5 | **Drop-mejl** | 24h före varje release | du, manuellt | Marknadsföring → Skapa kampanj |

Mall 1–3 ligger färdiga i `emails/` och klistras in som kod. Mall 4 byggs en
gång i Shopify Email. Mall 5 är den du skickar inför varje drop — det är den
som gör klubben till något värt att gå med i.

Steg-för-steg-instruktionerna låg i `emails/README.md`, som togs bort i december 2026.

### Vad kunden faktiskt får nu

Orderbekräftelsen säger: *vi har din order, den packas inom 1–3 arbetsdagar, du
får spårningsnummer när den skickas, 14 dagars ångerrätt* — och avslutas med en
inbjudan till klubben. Leveransbekräftelsen ger spårningsnumret stort och
tydligt, plus en påminnelse om att spårningen kan dröja några timmar innan den
visar något (det är den vanligaste supportfrågan i svensk e-handel).

Båda uppmanar kunden att svara på mejlet. Det förutsätter att svarsadressen i
Shopify är `ic3.kontakt@outlook.com` — kontrollera det när du klistrar in.

---

## 3. IC3 Klubb

**Var den ligger:** [ic3sweden.se/klubb](https://ic3sweden.se/klubb) — egen sida
i menyn, länkad från sidfoten och från orderbekräftelsen. Sidfotens
nyhetsbrevsruta anmäler numera till klubben.

**Vad medlemskapet är:** gratis, ingen inloggning, ingen rabatt. Förmånen är
**tid** — köplänken 24 timmar före publik release, restock-varning, och insyn i
vad som kommer.

Ingen rabatt är ett medvetet val. Enhetsekonomin tål den inte: kunden betalar
49 kr frakt medan PostNord kostar 56,27 kr, så varje order går back på frakten
redan innan en rabatt räknas in. Tidig access kostar noll kronor och är den
enda förmån som blir *mer* värd ju mer efterfrågan växer.

**Tekniskt:** anmälan taggar kunden `ic3-klubb` + `nyhetsbrev` i Shopify och
sätter marknadsföringssamtycke. Ingen extern tjänst, ingen ny databas — allt
ligger kvar i Shopify.

**Löftet du måste hålla:** skicka drop-mejlet till taggen `ic3-klubb` ett dygn
innan du announcerar publikt. Gör du inte det är klubben tom marknadsföring, och
avregistreringarna kommer.

---

## 4. Så kollar du läget

### Översiktssidan — [ic3sweden.se/admin](https://ic3sweden.se/admin)

En lösenordsskyddad sida som hämtar allt direkt ur Shopify. Fungerar i mobilen.

Den visar:

- **Kräver åtgärd** — betalda ordrar äldre än två dagar som fortfarande inte är
  skickade. Röd ruta högst upp, annars osynlig. (Det var precis det som gick
  fel efter releasen.)
- **Nyckeltal** — klubbmedlemmar, prenumeranter, hur många som handlat,
  återkommande kunder i procent, ordrar och omsättning senaste 30 dagarna.
- **Senaste ordrar** — med skickad/ej skickad och spårningsnummer.
- **Meddelanden** — allt som kommit in via kontaktformuläret, med mejladress att
  svara på.
- **Klubbmedlemmar** — vem som gått med, när, hur mycket de handlat för.
- **Genvägar** — direktlänkar till rätt vy i Shopify för de fyra vanligaste
  sakerna du gör.

**Innan den fungerar:** sätt `ADMIN_PASSWORD` (minst 8 tecken) i Vercel →
Project `ic3` → Settings → Environment Variables → Redeploy. Utan den går det
inte att logga in, och sidan säger det rakt ut.

Lösenordet är också signeringsnyckel för sessionen — byter du det loggas alla
ut automatiskt. Sidan är utesluten ur `robots.txt` och `noindex`.

### När du hellre går direkt till Shopify

| Vad | Var |
|---|---|
| Alla klubbmedlemmar | Kunder → filter `tag:ic3-klubb` |
| Alla prenumeranter | Kunder → filter `tag:nyhetsbrev` |
| Kontaktformulärets meddelanden | Kunder → filter `tag:kontaktformular` → noteringen på kundkortet |
| Ordrar att packa | Ordrar → vy *Ej distribuerade* |

Dessutom går ett automatiskt mejl till `ic3.kontakt@outlook.com` varje dag med
alla öppna ordrar äldre än två dagar (Shopify Flow, aktiv sedan 1 aug 2026).

---

## 5. Kundstocken — senast kända läget

Siffrorna nedan är från 2 augusti 2026. **Översiktssidan visar den aktuella
sanningen** — använd den, inte den här tabellen, när du fattar beslut.

| Mått | Värde |
|---|---|
| Sålda kepsar totalt | 35 (32 st dec 2025 + ~5 st sedan releasen) |
| Kunder som handlat | ~37 |
| Återkommande kunder | 0 % på sju månader |
| Lager | 218 st |
| Klubbmedlemmar | 0 vid start — klubben lanseras med den här ändringen |

De ~37 som redan handlat är den varmaste listan som finns, och de har hittills
inte fått något alls. De ligger kvar i Shopify med mejladress och samtycke.
Första drop-mejlet bör gå till dem också, inte bara till nya medlemmar
(filtrera på kunder som handlat, inte bara på taggen).

---

## 6. Att göra i Shopify — engångslista

Inget av det här går att göra från koden. Ordnat efter effekt:

1. **Aktivera välkomstautomatiseringen** (Marknadsföring → Automatiseringar →
   Välkomna nya prenumeranter). Utan den får nya medlemmar ingenting.
2. **Klistra in de tre aviseringsmallarna** (mallarna är borttagna, se ovan).
3. **Slå på övergiven kassa** (Inställningar → Kassa), 1 timme.
4. **Sätt `ADMIN_PASSWORD` i Vercel** så översiktssidan går att logga in på.
5. **Kontrollera avsändarnamn och svarsadress** i Aviseringar.
6. **Skicka det första drop-/restock-mejlet** till klubbtaggen + befintliga
   kunder. Det är det första riktiga testet av om listan är värd något.

---

## 7. Öppet, inte löst här

- **Moms.** Sajten säger "inkl. moms" men momsuppbörd är inte påslaget i
  Shopify (Sverige står som *Under tröskelvärde*). Antingen aktivera moms eller
  ta bort formuleringen — mejlmallarna visar momsrader bara om Shopify faktiskt
  räknar moms, så de blir korrekta i båda fallen.
- **Double opt-in.** Anmälan är single opt-in. För leveransbarhet på sikt är
  double opt-in bättre, men det kräver att någon kan skicka bekräftelsemejlet —
  idag har sajten ingen egen mejlavsändare.
- **Produkt nummer två.** Ingen mejlkedja i världen ger återköp när det bara
  finns en produkt att köpa. Se `docs/tillvaxtplan.md` punkt 4.
