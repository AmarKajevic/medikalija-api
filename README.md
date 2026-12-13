# Medikalija API

Backend (server) za **Medikaliju**, aplikaciju za vođenje doma za stara lica. Server čuva sve podatke, proverava ko je prijavljen i šta njegova uloga sme, i sprovodi poslovna pravila: obračun, zalihe, rokove socijalnog rada i zaključavanje dokumentacije.

Frontend (ono što osoblje vidi u pregledaču) je poseban repozitorijum: [medikalija-frontend](../medikalija-frontend). Pregledač nikad ne pristupa bazi direktno, nego svaki zahtev ide preko ovog servera.

```
Pregledač (React)  ──HTTPS + token──▶  Medikalija API (Express)  ──▶  MongoDB Atlas
                                              │
                                              ├──▶ Google prijava
                                              └──▶ Mejl (pozivnice, nova lozinka)
```

## Šta sistem radi

| Oblast | Šta server radi |
|---|---|
| **Korisnici doma** | Prijem, ispravka podataka, otpust sa razlogom, ponovni prijem (raniji boravci ostaju u istoriji). Pronalazi duplikate i kada je jedno ime uneto ćirilicom, a drugo latinicom. Briše samo korisnike bez ikakve dokumentacije. |
| **Unosi osoblja** | Sestra beleži dat lek, potrošen artikal ili uslugu nege, a fizioterapeut terapiju. Ono što se ne naplaćuje samo se beleži. Ono što se naplaćuje čeka da ga uprava odobri ili odbije. |
| **Zalihe** | Lekovi i artikli doma, porodične zalihe po korisniku i rezerva lekova. Prvo se troši porodično stanje i ono se ne naplaćuje. Stanje se menja atomično, pa dve sestre istovremeno ne mogu da ga oteraju u minus. |
| **Specifikacija (obračun)** | Periodi od 30 dana od prijema, a ručno skraćen period pomera sve naredne. Uprava može da otvori propušten ili vanstandardni period. Stavke: analize, lekovi, artikli, nega, fizikalna terapija, stručne usluge i drugi troškovi. Obračun sabira dug i smeštaj: specifikacija ide u EUR po nižem kursu, a dug i smeštaj u RSD po srednjem. |
| **Cenovnici i šabloni** | Analize i kombinacije analiza, usluge nege, fizikalna terapija, smeštaj, napomene za vanstandardni smeštaj, stručne usluge, drugi troškovi i gotovi tekstovi za osoblje. |
| **Lekarski izveštaji** | Nacrt vidi samo autor. Potpisan izveštaj se zaključava, a ispravka ide kao dopuna sa autorom i vremenom. Izveštaj sadrži vitalne parametre i dijagnoze sa MKB-10 šifrom. |
| **Socijalni rad** | Socijalni karton (srodnici, staratelj, obveznik ugovora, socijalno-zdravstveni podaci), beleške sa podsetnicima i stručni dokumenti (prijemna procena, anamneza, procena, stepen podrške, individualni plan, ponovni pregled). Dokument je nacrt dok se ne zaključi. Server računa rokove (procena 10 dana od prijema, plan 10 dana od procene). |
| **Podaci za obrasce** | Za 20 Word obrazaca doma server sprema polja (`/api/social/merge-data`): imena u padežima, JMBG i datum rođenja iz njega, stepen podrške iz skale. Čuva i sopstvene Word šablone ustanove. |
| **Kalendar** | Događaji po satima ili celodnevni, sa ponavljanjem (dnevno, nedeljno, mesečno) i izuzecima. Uprava menja sve termine, ostali samo svoje. |
| **Pregledi za upravu** | Kontrolna tabla po ulozi, aktivnosti osoblja (ko je šta uradio i kome), dnevnik nege, obaveštenja i pretraga. |
| **Osoblje i pristup** | Pristup samo po pozivu (mejl ili link). Osoblje bez mejla dobija korisničko ime. Uprava menja uloge, ukida i vraća pristup. Zapisnik izmena osetljivih podataka beleži ko, kada i koja polja, bez samih vrednosti. |
| **Podešavanja ustanove** | Naziv, logo, adresa, PIB, matični broj, kontakt i tekući račun (za zaglavlje specifikacije), kao i kursevi evra. |

## Uloge

| Uloga | Sme |
|---|---|
| `admin` | Sve, uključujući osoblje, podešavanja i trajno brisanje korisnika |
| `main-nurse` | Uprava: odobravanje, zalihe, specifikacije, cenovnici, aktivnosti |
| `nurse` | Unosi nege, lekova i artikala; porodične zalihe |
| `doctor` | Lekarski izveštaji; čita negu i socijalni karton |
| `social-worker` | Prijem i podaci korisnika, socijalni karton, obrasci, raspored perioda (samo datumi), ponovni prijem |
| `physiotherapist` | Fizikalna terapija |

Ostalo osoblje (negovateljice, kuhinja, higijena, radni terapeut, administracija) vodi se samo u evidenciji, bez prijave. Uloga se proverava na serveru za svaki zahtev (`middleware/requireRole.ts`, `middleware/roleScope.ts`), ne samo u izgledu ekrana.

## Bezbednost

- **Sesije.** Access token (JWT) važi 15 minuta. Refresh token je nasumičan, u httpOnly kolačiću ograničenom na `/api/auth`, a u bazi se čuva samo njegov SHA-256 heš.
- **Rotacija.** Refresh token se menja pri svakom osvežavanju. Upotreba već zamenjenog tokena gasi celu sesiju.
- **Rokovi.** Posle 7 dana neaktivnosti, odnosno najkasnije posle 30 dana, traži se nova prijava. Odjava uređaja i ukidanje pristupa važe odmah.
- **Lozinke.** Pravila po NIST 800-63B, čuvaju se kao bcrypt heš. Postoji i prijava Google nalogom (opciono).
- **Jednokratni linkovi** za pozivnicu i novu lozinku. U bazi je samo njihov heš, a novi link poništava prethodni.
- **Ograničenje pokušaja.** Prijava i nova lozinka imaju ograničen broj pokušaja po IP adresi. Brojač je u bazi, jer na Vercelu zahtevi stižu na različite instance.
- **Zaštita.** CSRF zaštita za rute sa kolačićem (`originGuard`), CORS samo za adrese frontenda i `helmet` zaglavlja.

## Tehnologije

- **Node.js 22**, **Express 5**, **TypeScript** (strict), pokreće se preko `tsx`
- **MongoDB** (Atlas) i **Mongoose**
- `jsonwebtoken`, `bcrypt`, `google-auth-library`, `nodemailer` (Gmail ili Resend), `helmet`, `@sentry/node`
- Testovi: `node:test` + `supertest` na MongoDB-u u memoriji (`mongodb-memory-server`)
- Hosting: **Vercel** (`vercel.json`, ulaz `index.ts`)

## Struktura

```
app.ts         Express aplikacija (rute, CORS, helmet); uvoze je index.ts i testovi
index.ts       ulaz: učitava .env, povezuje se na MongoDB, pokreće server
routes/        ruteri, montirani pod /api/<resurs>
controllers/   obrada zahteva, jedan fajl po resursu
models/        Mongoose šeme (34 modela)
services/      poslovna logika:
               specificationCharges.ts         jedino mesto koje menja specifikaciju i stanje zaliha
               getOrCreateActiveSpecification  lanac perioda od 30 dana
               nurseEntries.ts                 odobravanje unosa osoblja
               patientStay.ts                  tekući boravak i ponovni prijem
               auth/                           sesije, linkovi, lozinke, Google prijava
               social/                         polja za obrasce, padeži, JMBG, skala podrške
middleware/    authMiddleware (JWT + sesija), requireRole, roleScope, originGuard, rateLimit
utils/         datumi (Europe/Belgrade, periodi), greške, mejl, logger
scripts/       jednokratne migracije podataka
tests/         unit, servisni i API testovi
```

## Pokretanje

Potrebni su Node.js 22+ i MongoDB baza (npr. MongoDB Atlas).

```bash
npm install
cp .env.example .env   # pa upisati prave vrednosti
npm run dev            # server sa automatskim restartom, port 5000
```

| Komanda | Šta radi |
|---|---|
| `npm run dev` | Pokreće API sa automatskim restartom (`tsx watch`) |
| `npm run typecheck` | Stroga provera TypeScript tipova |
| `npm test` | Svi testovi (unit, servisni, API) na bazi u memoriji |
| `npm run normalize-dates` | Jednokratna migracija datuma (probni rad; `-- --apply` upisuje) |
| `npm run migrate-auth` | Jednokratna migracija naloga na novi sistem prijave |

### Promenljive okruženja

| Promenljiva | Obavezna | Opis |
|---|---|---|
| `MONGODB_URL` | da | Adresa MongoDB baze |
| `JWT_KEY` | da | Ključ za potpis access tokena, najmanje 32 nasumična znaka |
| `CORS_ORIGIN` | da | Adrese frontenda, odvojene zarezom (CORS i CSRF zaštita) |
| `PORT` | ne | Port servera (podrazumevano 5000) |
| `APP_URL` | ne | Adresa frontenda za linkove u mejlu (podrazumevano prva iz `CORS_ORIGIN`) |
| `APP_TIME_ZONE` | ne | Vremenska zona doma (podrazumevano `Europe/Belgrade`) |
| `GOOGLE_CLIENT_ID` | ne | Uključuje prijavu Google nalogom |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `MAIL_FROM_NAME` | ne | Slanje pozivnica sa Gmail naloga doma |
| `RESEND_API_KEY`, `MAIL_FROM` | ne | Slanje mejla preko Resend-a (sopstveni domen) |
| `SENTRY_DSN` | ne | Prijava grešaka u Sentry |
| `GEMINI_API_KEY` | ne | Uključuje pomoćnika „Pomoć” (Google AI Studio ključ); bez njega dugme se ne prikazuje |
| `GEMINI_MODEL` | ne | Model za pomoćnika (podrazumevano `gemini-flash-lite-latest`, rezerva `gemini-flash-latest`) |

Bez podešenog mejla aplikacija i dalje radi: admin kopira link pozivnice i prosleđuje ga sam. `NODE_ENV=production` (Vercel ga postavlja sam) uključuje `Secure` kolačiće.

## API ukratko

Sve rute su pod `/api` i traže `Bearer` token, osim prijave, osvežavanja, odjave, zaboravljene lozinke i linkova za pozivnicu.

| Putanja | Resurs |
|---|---|
| `/api/auth` | prijava (lozinka, Google), sesije, pozivnice, osoblje |
| `/api/patient` | korisnici: prijem, izmena, otpust, ponovni prijem, duplikati |
| `/api/nurse-entries` | unosi osoblja i odobravanje |
| `/api/medicine`, `/api/articles`, `/api/medicine-reserve` | zalihe doma, porodične zalihe, rezerva |
| `/api/specification` | periodi, stavke, obračun, raspored perioda |
| `/api/analysis`, `/api/analysis/combination`, `/api/combinationGroup` | analize i kombinacije |
| `/api/care-tasks`, `/api/physio-prices`, `/api/lodging-prices`, `/api/lodging-notes`, `/api/professional-services`, `/api/extra-costs`, `/api/diagnosisTemplate` | cenovnici i šabloni |
| `/api/medical-reports` | lekarski izveštaji (nacrt, potpis, dopuna) |
| `/api/social`, `/api/social-notes` | socijalni karton, dokumenti, rokovi, podaci za obrasce, šabloni |
| `/api/calendar` | kalendar |
| `/api/dashboard`, `/api/activity`, `/api/notifications`, `/api/search` | kontrolna tabla, aktivnosti, obaveštenja, pretraga |
| `/api/settings`, `/api/exchange-rates` | podaci ustanove i kursevi |

## Rad na kodu

- Svaka izmena ide kroz posebnu granu i pull request.
- GitHub Actions (`.github/workflows/ci.yml`) pokreće proveru tipova i testove. Spajanje je moguće samo kada je provera „CI OK“ prošla.
- Vercel pravi probnu verziju za svaki PR, a produkciju objavljuje sa grane `main`.
- `.env` se nikad ne commituje, jer sadrži pristup bazi i ključeve.
