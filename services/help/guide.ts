// Uputstvo za korišćenje aplikacije — iz njega pomoćnik ("Pomoć", services/help/assistant.ts)
// odgovara na pitanja osoblja. Pomoćnik zna SAMO ono što piše ovde, zato:
//  - kad se promeni ekran, dugme ili postupak, promenite i ovaj tekst (i pokrenite proveru:
//    tests/api/help.test.ts proverava da su nazivi iz uputstva stvarno u aplikaciji, gde je moguće)
//  - nazivi dugmadi, kartica i stavki menija pišu se TAČNO kako stoje u aplikaciji, pod navodnicima
//  - svaki deo ima uloge (ko ga vidi) i stranice (pages) na kojima se korisnik nalazi kad mu je
//    taj deo najvažniji — pomoćnik ga tada čita prvog
//  - nikakvi podaci o pacijentima ne idu ovde (ovo se šalje AI usluzi)

export type GuideRole = "admin" | "main-nurse" | "nurse" | "doctor" | "social-worker" | "physiotherapist" | "caregiver";

export const ROLE_LABEL: Record<GuideRole, string> = {
  admin: "administrator (uprava)",
  "main-nurse": "glavna sestra (uprava)",
  nurse: "medicinska sestra",
  doctor: "doktor",
  "social-worker": "socijalni radnik",
  physiotherapist: "fizioterapeut",
  caregiver: "negovateljica",
};

const MANAGERS: GuideRole[] = ["admin", "main-nurse"];
const ALL: GuideRole[] = ["admin", "main-nurse", "nurse", "doctor", "social-worker", "physiotherapist", "caregiver"];

/** Meni sa leve strane, po ulozi — isto kao src/app/navigation.tsx u frontendu */
const MENU: Record<GuideRole, string> = {
  admin:
    '"Početna", "Korisnici", "Fizikalna terapija", "Za odobrenje", "Aktivnosti osoblja", "Kalendar", "Obaveštenja"; grupa Službe: "Lekarski izveštaji", "Socijalni karton", "Dodatne usluge" (kartice: perionica veša, higijenski paket, dodatne fizikalne terapije); grupa Zalihe: "Lekovi", "Potrošni materijali", "Rezerva lekova", "Kuhinja"; grupa Šifarnici: "Kombinacije" (kartice "Kombinacije stavki" i "Kombinacije analiza"), "Šabloni i cene" (sve cene, i analize); grupa Tim: "Dnevnik nege", "Osoblje", "Podešavanja". Porodične zalihe nisu u meniju: vode se na profilu korisnika (dugme "Porodične zalihe" u traci "Dodaj za korisnika" i kartica "Porodične zalihe"). Grupe Zalihe i Tim su podrazumevano skupljene (pored naslova je broj stavki): klik na naslov grupe je otvara ili skuplja, a meni pamti izbor. Grupa u kojoj je otvorena stranica je uvek otvorena.',
  "main-nurse":
    '"Početna", "Korisnici", "Fizikalna terapija", "Za odobrenje", "Aktivnosti osoblja", "Kalendar", "Obaveštenja"; grupa Službe: "Lekarski izveštaji", "Socijalni karton"; grupa Zalihe: "Lekovi", "Potrošni materijali", "Rezerva lekova", "Kuhinja"; grupa Šifarnici: "Kombinacije" (kombinacije analiza), "Šabloni i cene" (i cene analiza); grupa Tim: "Dnevnik nege", "Osoblje". Porodične zalihe nisu u meniju: vode se na profilu korisnika (dugme "Porodične zalihe" u traci "Dodaj za korisnika" i kartica "Porodične zalihe"). Grupe Zalihe i Tim su podrazumevano skupljene (pored naslova je broj stavki): klik na naslov grupe je otvara ili skuplja, a meni pamti izbor. Grupa u kojoj je otvorena stranica je uvek otvorena. (Glavna sestra NEMA "Kombinacije stavki", "Podešavanja" ni "Dodatne usluge" — to ima administrator.)',
  nurse: '"Početna", "Korisnici", "Rad doktora", "Kalendar"; grupa Službe: "Lekarski izveštaji"; grupa Zalihe: "Potrošni materijali". Porodične zalihe nisu u meniju: vode se na profilu korisnika (dugme "Porodične zalihe" u traci "Dodaj za korisnika" i kartica "Porodične zalihe").',
  doctor: '"Početna", "Korisnici", "Kalendar"; grupa Službe: "Lekarski izveštaji", "Socijalni karton".',
  "social-worker":
    '"Početna", "Korisnici", "Kalendar"; grupa Službe: "Socijalni karton", "Dodatne usluge" (kartice: perionica veša, higijenski paket, dodatne fizikalne terapije).',
  physiotherapist: '"Početna", "Korisnici", "Fizikalna terapija", "Kalendar".',
  caregiver: '"Početna", "Korisnici", "Kalendar".',
};

/** Kartice na profilu korisnika, po ulozi — isto kao tabsFor u PatientPage.tsx */
const PROFILE_TABS: Record<GuideRole, string> = {
  admin: 'kartice "Pregled", "Nega", "Porodične zalihe", "Lekarski izveštaj" (uz lekarske i "Izveštaji fizioterapeuta") i "Socijalno". Fizikalna terapija nema posebnu karticu: u "Osnovno o korisniku" je deo "Fizikalna terapija" (dodatne dodeljene i "Poslednje urađeno"). Na "Pregled" je "Aktivna specifikacija": period, ukupan iznos i SVE stavke po vrstama (lekovi, potrošni materijal, nega, fizikalna…), sa dugmetom "Otvori specifikaciju". Ako je rađen vanstandardni period, gore su kartice "Aktivna" i "Vanstandardna" — druga pokazuje stavke tog perioda i dugme "Otvori vanstandardni period"',
  "main-nurse": 'kartice "Pregled", "Nega", "Porodične zalihe", "Lekarski izveštaj" (uz lekarske i "Izveštaji fizioterapeuta") i "Socijalno". Fizikalna terapija nema posebnu karticu: u "Osnovno o korisniku" je deo "Fizikalna terapija" (dodatne dodeljene i "Poslednje urađeno"). Na "Pregled" je "Aktivna specifikacija": period, ukupan iznos i SVE stavke po vrstama (lekovi, potrošni materijal, nega, fizikalna…), sa dugmetom "Otvori specifikaciju". Ako je rađen vanstandardni period, gore su kartice "Aktivna" i "Vanstandardna" — druga pokazuje stavke tog perioda i dugme "Otvori vanstandardni period"',
  nurse: 'kartice "Nega" (otvara se prva), "Lekarski izveštaj" i "Porodične zalihe"',
  doctor: 'kartice "Lekarski izveštaj" (otvara se prva), "Nega" (samo pregled) i "Socijalno" (samo čitanje)',
  "social-worker": 'samo deo "Socijalno" (bez drugih kartica)',
  physiotherapist: 'samo deo "Fizikalna terapija" (bez drugih kartica)',
  caregiver: 'samo deo "Nega" (bez drugih kartica)',
};

/** Profil po ulozi: dugmad u zaglavlju, traka "Dodaj za korisnika" i "Osnovno o korisniku" — isto kao PatientHeader, PatientQuickActions i PatientFacts */
const PROFILE_DETAILS: Record<GuideRole, string> = {
  admin:
    'Dugmad u zaglavlju: "Izmeni podatke", "Istorija specifikacija", "Raspored perioda (20 godina)", "Otpusti pacijenta" (otpuštenom "Reaktivacija"), "Vanstandardni period" i "Napravi specifikaciju za redovnog pacijenta". Traka "Dodaj za korisnika": "Porodične zalihe", "Perionica veša", "Higijenski paket", "Dodatna fizikalna", "Fizikalna terapija", "Lekarski izveštaj", "Termin". "Osnovno o korisniku": "Pokretljivost i samostalnost", "Cena smeštaja (ugovor)", "Usluge perionice veša", "Higijenski paket" i "Fizikalna terapija" (mesečnu uslugu obustavljate dugmetom "Obustavi").',
  "main-nurse":
    'Dugmad u zaglavlju: "Izmeni podatke", "Istorija specifikacija", "Raspored perioda (20 godina)", "Otpusti pacijenta" (otpuštenom "Reaktivacija"), "Vanstandardni period" i "Napravi specifikaciju za redovnog pacijenta". Traka "Dodaj za korisnika": "Porodične zalihe", "Perionica veša", "Higijenski paket", "Dodatna fizikalna", "Fizikalna terapija", "Termin" (lekarski izveštaj piše doktor ili administrator). "Osnovno o korisniku": "Pokretljivost i samostalnost", "Cena smeštaja (ugovor)", "Usluge perionice veša", "Higijenski paket" i "Fizikalna terapija" (mesečnu uslugu obustavljate dugmetom "Obustavi").',
  nurse:
    'U zaglavlju nema dugmadi za izmenu (podatke menjaju uprava i socijalni radnik). Traka "Dodaj za korisnika": "Porodične zalihe" i "Termin". "Osnovno o korisniku": "Pokretljivost i samostalnost", "Usluge perionice veša", "Higijenski paket" i "Fizikalna terapija" (i "Poslednje urađeno").',
  doctor:
    'U zaglavlju nema dugmadi za izmenu. Traka "Dodaj za korisnika": "Lekarski izveštaj" i "Termin". "Osnovno o korisniku": "Pokretljivost i samostalnost", "Usluge perionice veša", "Higijenski paket" i "Fizikalna terapija" (i "Poslednje urađeno").',
  "social-worker":
    'Dugmad u zaglavlju: "Izmeni podatke", "Raspored perioda (20 godina)" i "Otpusti pacijenta" (otpuštenom "Reaktivacija"). Traka "Dodaj za korisnika": "Perionica veša", "Higijenski paket", "Dodatna fizikalna" i "Termin". "Osnovno o korisniku" (odmah ispod trake): prvo "Cena smeštaja (ugovor)" — uvek je prikazana (ako cena nije upisana, piše da nije uneta), pa "Usluge perionice veša" i "Higijenski paket" — uz svaki unos piše cena ako ga obezbeđuje dom, ili "ne naplaćuje se" ako ga donosi porodica — i "Fizikalna terapija": dodeljene dodatne terapije (koliko puta nedeljno, od kog datuma i napomena) i "Poslednje urađeno" (redovna/vanredna, datum, stanje i cena). Pokretljivost i samostalnost ne vidite (vode se u kartonu).',
  physiotherapist:
    'U zaglavlju nema dugmadi za izmenu. Traka "Dodaj za korisnika": "Fizikalna terapija" i "Termin". "Osnovno o korisniku": "Pokretljivost i samostalnost", "Usluge perionice veša", "Higijenski paket" i "Fizikalna terapija" (dodeljene dodatne i "Poslednje urađeno").',
  caregiver:
    'U zaglavlju nema dugmadi za izmenu. Traka "Dodaj za korisnika": samo "Termin". "Osnovno o korisniku": "Pokretljivost i samostalnost", "Usluge perionice veša", "Higijenski paket" i "Fizikalna terapija".',
};

interface Section {
  title: string;
  /** Kome se ovaj deo daje (ostali ga ne vide, pa pomoćnik ne nudi ono što osoba nema) */
  roles: GuideRole[];
  /** Putanje (bez id-jeva) na kojima je ovaj deo "trenutni ekran" */
  pages?: RegExp[];
  text: string;
}

const SECTIONS: Section[] = [
  {
    title: "Osnovno o aplikaciji",
    roles: ALL,
    text: `
Aplikacija služi za vođenje doma za stara lica: korisnici (pacijenti) na smeštaju, nega, lekovi i potrošni materijal, lekarski izveštaji, socijalni rad, fizikalna terapija i mesečna specifikacija troškova koju dobija porodica.
- "Korisnik" i "pacijent" znače isto: osoba na smeštaju u domu.
- Meni je sa leve strane; svako vidi samo stavke za svoju ulogu. Dugme "Skupi meni" (dole u meniju) sužava meni na ikonice; ponovni klik ga vraća. Na telefonu se meni otvara dugmetom sa tri crtice gore levo ("Otvori meni").
- Pretraga je u gornjoj traci ("Pretraži pacijente, lekove, materijal..."); otvara se i tasterima Ctrl + K. Ukucajte deo imena i kliknite rezultat (Pacijenti, Lekovi, Potrošni materijal).
- Gore desno je zvonce sa obaveštenjima i vaše ime. Zvonce: crveni broj pokazuje nepročitana (broj stoji i u nazivu kartice pregledača). Klik na zvonce otvara listu "Novo" (poslednja 24 sata) i "Ranije", sa "Sva" / "Nepročitana" i "Označi sve kao pročitano"; nepročitano je plavo istaknuto. Klik na obaveštenje ga označava kao pročitano i otvara korisnika (ili stranicu) na koga se odnosi. Kad stigne novo, čuje se kratak zvuk i dole levo se pojavi poruka (zvuk radi tek posle prvog klika na stranici); ikonica zvučnika u zvoncu uključuje ili isključuje zvuk.
- Klik na ime otvara meni: "Tema" (Svetla, Tamna, Sistem), "Pismo" (Latinica ili Ћирилица), "Promeni lozinku", "Prijavljeni uređaji" i "Odjavi se".
- Dugme "Pomoć" gore u traci otvara ovog pomoćnika.
- "Početna" pokazuje šta je danas važno za vašu ulogu.
- Prozor (dijalog) se zatvara dugmetom "Otkaži", "Odustani", krstićem gore desno ili tasterom Esc.
- Datum se upisuje kao DD.MM.GGGG (npr. 05.03.2026) ili bira klikom na ikonicu kalendara; vreme kao SS:MM (npr. 09:30).
- Liste imaju stranice: dole su strelice "Prethodna strana" i "Sledeća strana".
- Ako nešto ne vidite u meniju, vaša uloga verovatno nema pristup — obratite se upravi (administrator ili glavna sestra). Stranica "Nemate pristup" znači isto; dugme "Na početnu" vraća nazad.`,
  },
  {
    title: "Početna strana (uprava)",
    roles: MANAGERS,
    pages: [/^\/$/],
    text: "", // MANAGER_HOME (isti tekst kao u "Vaš meni")
  },
  {
    title: "Početna strana (doktor)",
    roles: ["doctor"],
    pages: [/^\/$/],
    text: `
- "Početna" doktora: "Današnji pregledi", "Nedovršeni izveštaji", "Zakaži pregled", "Napiši izveštaj".`,
  },
  {
    title: "Prijava, lozinka i odjava",
    roles: ALL,
    pages: [/^\/signin/, /^\/forgot-password/, /^\/invite/],
    text: `
- Prijava: upišite "E-mail ili korisničko ime" i "Lozinka", pa "Prijavi se". Može i "Prijava preko Google-a" (ako je uprava to omogućila). "Zapamti me na ovom uređaju" — uključite samo na svom računaru.
- Nalog se ne pravi sam: pristup dobijate pozivnicom od uprave (link na mejl ili poruku). Na linku sami postavite lozinku ili izaberete Google.
- Zaboravljena lozinka: na stranici za prijavu "Zaboravljena lozinka?", upišite e-mail ili korisničko ime i "Pošalji link". Link važi 1 sat; proverite i folder "Spam". Ako nemate e-mail, zamolite upravu da u "Osoblje" napravi "Link za novu lozinku".
- Promena lozinke: klik na svoje ime gore desno → "Promeni lozinku". Posle promene bićete odjavljeni sa ostalih uređaja.
- "Prijavljeni uređaji" (meni pod imenom): gde je nalog otvoren; "Odjavi sve ostale uređaje" ako ne prepoznajete neki.
- Posle 30 minuta bez rada aplikacija pita "Da li ste još tu?" — kliknite "Nastavi rad", inače vas odjavi radi zaštite podataka. Tada se samo ponovo prijavite.
- Odjava: klik na svoje ime gore desno → "Odjavi se".`,
  },
  {
    title: "Korisnici: lista i profil",
    roles: ALL,
    pages: [/^\/patients/],
    text: `
Lista ("Korisnici" u meniju):
- Gore su filteri "Na smeštaju", "Otpušteni" i "Svi", i polje za pretragu. Socijalni radnik i uprava imaju i "U pripremi": korisnici bez broja dosijea; čim se upiše broj dosijea, korisnik prelazi u "Na smeštaju". Broj se upisuje odmah iz liste: dugme "Upiši" u koloni "Broj dosijea" (ili tri tačke → "Upiši broj dosijea"); na "Početna" dugme "+ Broj dosijea". Isti broj ne mogu imati dva korisnika. Klik na red otvara profil korisnika. Na profilu je zaglavlje zeleno za korisnike na smeštaju, a sivo za otpuštene.
- Na kraju reda su tri tačke ("Akcije"): "Otvori profil"; upravi i socijalnom radniku još "Otpusti pacijenta" i "Obriši korisnika" (samo za korisnika unetog greškom, bez dokumentacije); administratoru i socijalnom radniku "Trajno obriši korisnika" (traži da se ukuca ime i prezime).
- Uprava i socijalni radnik imaju gore dugme "Novi korisnik" i "Obriši duplikate" (briše dvaput unete korisnike bez ikakvih podataka; ostaje onaj sa dokumentacijom).
- Socijalni radnik i uprava vide i kolonu "Broj dosijea" i mogu da traže po broju dosijea.
Profil korisnika:
- Gore je zaglavlje: ime, "Prijem", "Adresa", "Kontakt". Ispod je traka "Dodaj za korisnika": dugmad za sve što se upisuje tom korisniku (koja dugmad vidite zavisi od uloge — npr. usluge perionice, higijenski paket, fizikalna terapija, lekarski izveštaj, termin). Svako dugme otvara unos baš za tog korisnika (ne bira se iz liste); otpuštenom korisniku traka se ne prikazuje. Ispod trake je "Osnovno o korisniku" (pokretljivost, cena smeštaja iz ugovora, usluge perionice, higijenski paket, dodatne fizikalne terapije) — samo za pregled, usluge se dodaju iz trake "Dodaj za korisnika". Socijalni radnik ne vidi pokretljivost i samostalnost.
- Na dnu zaglavlja su sva dugmad, uvek vidljiva (nema menija sa još dugmadi). Koja dugmad imate vi, piše u delu Profil korisnika — šta vi vidite.
- Otpušten korisnik: zaglavlje je sivo, sa oznakom "Otpušten" i datumom; umesto otpusta stoji dugme "Reaktivacija" (uprava i socijalni radnik) — ponovni prijem istog korisnika. Novi unosi za otpuštenog nisu mogući.`,
  },
  {
    title: "Profil korisnika — šta vi vidite",
    roles: ALL,
    pages: [/^\/patients\/:id$/],
    text: "", // popunjava se po ulozi (PROFILE_TABS), vidi guideFor
  },
  {
    title: "Upis nege, leka, materijala i dijagnoze (sestra, negovateljica)",
    roles: ["nurse", "caregiver", "admin", "main-nurse", "doctor"],
    pages: [/^\/patients\/:id$/],
    text: `
Upisuju medicinska sestra i negovateljica, na profilu korisnika:
1. "Korisnici" u meniju → kliknite korisnika (ili ga nađite pretragom gore).
2. Sestra: kartica "Nega" (otvara se sama). Levo je "Novi unos" sa karticama "Nega", "Lek", "Materijal" i "Dijagnoza".
3. "Nega": označite urađene usluge (strelicama "Manje"/"Više" menjate broj puta), po želji "Napomena (nije obavezno)". Vreme je "Urađeno sada" — klik na "promeni vreme" ako je urađeno ranije ("Datum", "Vreme"; ne može u budućnosti). Kliknite "Sačuvaj" (na dugmetu piše i koliko ste usluga označili, npr. "Sačuvaj (2)").
4. "Lek" ili "Materijal": izaberite stavku iz liste (kucajte deo naziva), upišite količinu, pa "Zabeleži lek" / "Zabeleži potrošni materijal". Ako ne znate ukupnu količinu, "Kalkulator doze": "Dana", "Puta dnevno" i "Doza" (npr. "Polovina").
5. "Dijagnoza": izaberite "Šablon dijagnoze" ili upišite tekst u "Dijagnoza / učinak rada", pa "Sačuvaj unos".
- Ono što se naplaćuje ide upravi na odobrenje ("Uprava odobrava unos pre ulaska u specifikaciju"). Dok uprava ne prihvati, ništa se ne skida sa stanja i ne ulazi u specifikaciju.
- Desno je "Nega i unosi": vaši unosi sa ishodom (čeka odobrenje, prihvaćeno, odbijeno — uz razlog ako ga je uprava upisala). Filteri "Danas", "7 dana", "Sve".
- Pogrešan unos dok još čeka odobrenje: kliknite "Povuci unos" pored njega i potvrdite "Povuci". Prihvaćen unos ispravlja uprava.
- Negovateljica vidi samo "Nega" (bez lekova, materijala i dijagnoza).
- Lista usluga nege je prazna? Usluge dodaje uprava u "Šabloni i cene → Medicinsko osoblje".
- Lekovi i materijal koje je porodica donela troše se prvi i ne naplaćuju se.
- Uprava i doktor na kartici "Nega" samo gledaju šta je urađeno (ne upisuju).`,
  },
  {
    title: "Porodične zalihe",
    roles: ["admin", "main-nurse", "nurse"],
    pages: [/^\/patients\/:id$/],
    text: `
Lekovi i potrošni materijal koje porodica donosi korisniku. Troše se prvi i ne naplaćuju se.
1. Otvorite profil korisnika ("Korisnici" → klik na korisnika, ili pretraga gore). Porodične zalihe nisu u meniju.
- Brz unos: u traci "Dodaj za korisnika" dugme "Porodične zalihe" (uprava i sestre; uprava i "Dodaj" na kartici "Porodične zalihe" na "Pregled", gde se vidi i šta je porodica donela) — prozor se zatvara posle unosa.
- Sve zalihe sa ispravkama i rezervom: kartica "Porodične zalihe" na profilu.
2. U delu "Novi unos" ("Šta je porodica donela?") izaberite "Lek" ili "Potrošni materijal", pa stavku iz liste (mora postojati u šifarniku doma).
3. Upišite "Pakovanja" i/ili "Pojedinačno" i kliknite "Dodaj … kom.".
- Desno je "Trenutno porodično stanje" (kartice "Lekovi" i "Potrošni materijal"). Uprava na svakom redu — i za lekove i za potrošni materijal — ima "U rezervu" (prebacuje se u "Rezerva lekova"), "Izmeni" (ispravka količine) i "Obriši" (skida se sa porodičnog stanja, uz potvrdu "Ukloni").
- Uprava na istoj kartici vidi i "U rezervi": lekovi i potrošni materijal tog korisnika u rezervi, sa "Vrati" (korisniku ili "Na stanje doma") i "Otpiši iz rezerve" (tri tačke).
- Otpuštenom korisniku nema novog unosa, ali preostale lekove možete prebaciti "U rezervu".
- Kad se korisniku da lek ili materijal, prvo se uzima porodično stanje, a tek ostatak sa stanja doma (i samo taj ostatak se naplaćuje).`,
  },
  {
    title: "Lekovi i potrošni materijal doma (zalihe)",
    roles: ["admin", "main-nurse", "nurse"],
    pages: [/^\/medicines/, /^\/articles/, /^\/reserve/],
    text: `
- "Lekovi" (samo uprava) i "Potrošni materijali": stanje doma. Gore "Ukupno stavki", "Pri kraju / nema", "Vrednost zaliha"; filteri "Sve", "Pri kraju", "Nema na stanju".
- Sestra stanje samo gleda; dodaju i menjaju uprava.
- Nov lek (uprava): "Lekovi" → dugme "Novi lek" → izaberite vrstu ("Tablete, kapsule", "Ampule", "Mast", "Gel", "Sirup", "Rastvor", "Supozitorije") → upišite "Naziv", "Cena po jedinici", koliko komada je u pakovanju i "Početno stanje" → sačuvajte.
- Nov potrošni materijal (uprava): "Potrošni materijali" → "Dodaj potrošni materijal".
- Dopuna stanja (stigla roba): na redu dugme "Dopuni" → "Dodaj na stanje" (pakovanja ili pojedinačno). Na stranici leka isto dugme "Dopuni stanje".
- Izmena ili brisanje: tri tačke na kraju reda → "Izmeni" / "Obriši".
- "Razvrstaj lekove": označite lekove i prebacite ih u drugu vrstu (u specifikaciji je svaka vrsta posebna grupa).
- Klik na red otvara stranicu leka ili materijala ("Na stanju", "Pakovanja", "Cena po jedinici").
- "Rezerva lekova" (uprava): lekovi i potrošni materijal skinuti sa porodičnog stanja (npr. posle otpusta). Na redu "Vrati" (porodici ili "Na stanje doma") ili "Otpiši" (trajno, npr. istekao rok). Filter po pacijentu. Rezerva jednog korisnika je i na njegovom profilu, kartica "Porodične zalihe" → "U rezervi".
- "Kuhinja" (uprava): lekovi i potrošni materijal koje kuhinja uzima sa stanja doma. "Izdaj kuhinji" → izaberite "Potrošni materijal" ili "Lekovi", stavku, "Pakovanja" i/ili "Pojedinačno", "Datum" i (nije obavezno) napomenu → "Izdaj". Količina se odmah skida sa stanja doma i ne naplaćuje se nijednom korisniku. Gore se bira period ("Od", "Do"; podrazumevano tekući mesec) i vidi se "Vrednost izdatog". Uneto greškom: tri tačke → "Poništi (vrati na stanje)". Prečica: u listi "Lekovi" ili "Potrošni materijali" tri tačke na redu → "Izdaj kuhinji".`,
  },
  {
    title: "Za odobrenje i Dnevnik nege (uprava)",
    roles: MANAGERS,
    pages: [/^\/approvals/, /^\/care-log/],
    text: `
- Meni "Za odobrenje" (broj pored pokazuje koliko čeka): unosi sestara, vanredna fizikalna terapija, i perionica veša / higijenski paketi koje je socijalni radnik upisao "od doma".
- Za svaki unos: "Prihvati" ili "Odbij" (uz "Razlog (nije obavezno)" — sestra vidi razlog). Više odjednom: označite ih pa "Prihvati izabrane" / "Odbij izabrane".
- Prihvaćeno ulazi u specifikaciju korisnika (lekovi i materijal se skidaju sa stanja, prvo porodično). Odbijeno se ne naplaćuje i ne skida sa stanja.
- Isti unosi se mogu odobriti i u specifikaciji korisnika (na profilu "Pregledaj" kad piše da unosi čekaju).
- Ako se prihvaćena stavka kasnije obriše iz specifikacije, unos se vraća na odobrenje.
- "Dnevnik nege": sve što su sestre unele, sa ishodom ("Urađena nega", "Čeka odobrenje", "Naplaćeno"). Filteri "Period", "Sestra", "Pacijent", "Vrsta"; "Po sestri" pokazuje koliko je ko uneo. Dugme "Izvezi u Excel".`,
  },
  {
    title: "Specifikacija troškova (uprava)",
    roles: MANAGERS,
    pages: [/^\/patients\/:id/, /^\/specifications/],
    text: `
Specifikacija je obračun za korisnika za period od 30 dana (od dana prijema) koji dobija porodica.
Otvaranje:
1. Profil korisnika → kartica "Pregled" → "Otvori specifikaciju" (ili gore dugme "Napravi specifikaciju za redovnog pacijenta"; ili "Pregledaj" kad piše da unosi osoblja čekaju odobrenje).
2. Specifikacija se otvara u velikom prozoru. Kad ga zatvorite, dole desno ostaje kartica "Specifikacija u toku" sa dugmetom "Nastavi specifikaciju" (sačuvano ostaje sačuvano).
Dodavanje stavki — levo "Dodaj u specifikaciju" → "Šta dodajete":
- "Lek", "Potrošni materijal", "Stručne usluge", "Analize", "Nega", "Fizikalna terapija", "Drugi trošak" ili "Kombinacija". Izaberite, popunite polja ispod i kliknite dugme za dodavanje (npr. "Dodaj lek", "Dodaj trošak", "Dodaj u specifikaciju").
- Lek / materijal: izaberite stavku, količinu (ili "Kalkulator doze"), i odakle: "Sa porodičnog stanja (ne naplaćuje se)" ili "Sa stanja doma".
- "Analize": dodaje se kombinacija analiza (pravi je uprava u "Kombinacije" → "Kombinacije analiza").
- "Drugi trošak": "Iz cenovnika" ili "Unesi ručno" (opis i iznos).
- "Kombinacija": unapred složena grupa stavki jednim klikom; upisuje se kao JEDNA stavka "Naziv - A + B + C". Ima pretragu po nazivu, leku ili materijalu. Kombinacije pravi administrator u "Kombinacije" → "Kombinacije stavki".
Desno su dodate stavke po grupama:
- "Izmeni količinu" (klik na količinu ili olovku).
- Količina ili sadržaj KOMBINACIJE u specifikaciji ne može da se menja: kliknite "Ukloni stavku" (korpa) kod kombinacije, pa je dodajte ponovo ("Kombinacija") sa onim što treba.
- "Ukloni stavku" (ikonica korpe): lekovi i materijal se vraćaju na stanje (doma i porodično).
Ostalo u prozoru:
- Period: "Izmeni datume", "Ručno izaberi period…", "Promeni period…". "Kurs evra": "Niži" i "Srednji" (isti za sve korisnike).
- "Dodaj smeštaj" / "Smeštaj i dug": "Dug iz prethodnog perioda", "Smeštaj za naredni period" (izbor cene ili "Drugi iznos (ručno)…"), "Vanstandardni period smeštaja", pa "Sačuvaj obračun".
- "Napomena" (štampa se ispod tabela) i "Zabeleške iz ovog perioda" (sve što je osoblje upisalo, i ono što se ne naplaćuje; "Dodaj kao trošak").
- Dole: "Pošalji mejlom" (adrese iz kartona ili "Druge adrese"), "Pregled specifikacije", "Skini PDF", "Štampaj".
- Uplata: "Označi kao plaćeno"; greškom označeno: "Poništi uplatu".
- Zatvorena (stara) specifikacija je samo za pregled; ispravka: "Omogući izmene" pa "Razumem, omogući izmene".
- "Vanstandardni period" (dugme na profilu): specifikacija za ručno izabrane datume van redovnih perioda.
- Na profilu, u zaglavlju: "Istorija specifikacija" (svi periodi) i "Raspored perioda (20 godina)".
- Porodica može da plati preko QR koda na PDF-u (NBS IPS) — kod se uključuje u "Podešavanja" → "Specifikacija".`,
  },
  {
    title: "Dodatne usluge: perionica veša, higijenski paket, dodatne fizikalne terapije",
    roles: ["admin", "main-nurse", "social-worker"],
    pages: [/^\/laundry/, /^\/hygiene-packages/, /^\/physio-extras/],
    text: `
Meni "Dodatne usluge" (administrator i socijalni radnik), gore kartice "Usluge perionice veša", "Higijenski paket" i "Dodatne fizikalne terapije":
- Za jednog korisnika najbrže je sa njegovog profila: dugme usluge u traci "Dodaj za korisnika" — bez biranja korisnika. Ako je korisnik već imao tu uslugu, paket i "Od koga je" su unapred izabrani kao prošli put.
1. Levo "Novi unos": "Korisnik" (kucajte ime), paket iz liste, "Datum početka korišćenja".
2. "Od koga je": od doma (naplaćuje se u specifikaciji) ili od porodice / srodnika / staratelja (samo se beleži; "Ko tačno", npr. ćerka).
3. "Naplaćuje se svakog meseca": usluga se sama upisuje u svaki period dok je uprava ne obustavi. Isključite za jednokratnu uslugu.
4. "Sačuvaj". Desno su "Poslednji unosi"; "Obriši unos" briše greškom unet.
- Dodatne fizikalne terapije: upisuje se "Koliko puta nedeljno". U "Poslednji unosi" olovka menja terapiju (broj puta nedeljno, datum, napomena), a korpa je briše — to može svako ko vodi dodatne usluge, jer se ne naplaćuje. Na profilu korisnika, u prozoru za dodatnu fizikalnu, gore su "Trenutne terapije" sa dugmetom "Izmeni" i korpom — postojeća terapija se menja odmah, bez novog unosa.
- Kad izaberete paket, uz "Od doma" piše njegova cena (i "mesečno" ako se naplaćuje svakog meseca).
- Higijenski paket: dugme "Štampaj sadržaj paketa" (na kartici "Higijenski paket", u prozoru za korisnika i ikonica štampača pored unosa) štampa spisak šta je u paketu, sa imenom korisnika, datumom i mestom za potpis.
- Unos "od doma" koji upiše socijalni radnik odobrava uprava u "Za odobrenje".
- Paketi i cene perionice i higijenskog paketa su u "Šabloni i cene" → "Perionica veša" / "Higijenski paket" (administrator): "Nova opcija", "Cena (RSD)" → "Dodaj"; olovka menja, korpa briše. Varijante dodatne fizikalne (bez cene) dodaju se na kartici "Dodatne fizikalne terapije", "Nova opcija" → "Dodaj".
- Obustava mesečne usluge (uprava): dugme "Obustavi" i datum kada je korisnik prestao da koristi uslugu.`,
  },
  {
    title: "Socijalni rad",
    roles: ["admin", "main-nurse", "social-worker", "doctor"],
    pages: [/^\/social/, /^\/patients\/:id$/, /^\/$/],
    text: `
- "Početna" socijalnog radnika:
  - Gore je "Novi korisnik", a ispod red "Sledeći korak" — najhitnija obaveza; "Otvori" vodi pravo na taj obrazac.
  - Lista korisnika ("Kliknite na korisnika da otvorite dosije"), sa rokom koji kasni i dugmadima "Dosije" i "Karton". Glavni filteri su "Procena" (otvoren je odmah) i "List praćenja": samo korisnici kojima to predstoji, najhitniji (koji najviše kasni) prvi. U "Na smeštaju" i "Novi" prvo su korisnici sa brojem dosijea, poređani po broju dosijea od manjeg ka većem, pa ispod "U pripremi — bez broja dosijea". I u "Korisnici" socijalni radnik vidi korisnike poređane po broju dosijea.
  - "Za uraditi" — procene, individualni planovi i pregledi plana, najhitnije prvo.
  - Kad je na redu list praćenja, dugme "Upiši" otvara "Upis u list praćenja" odmah na početnoj, bez odlaska u dosije.
- Pretraga u gornjoj traci (Ctrl K) nalazi korisnika i po broju dosijea.
- Rokovi: procena 10 dana od prijema, individualni plan 10 dana od procene, pa pregled plana po roku iz plana; list praćenja na 30 dana. Oznaka "Kasni N dana" pokazuje šta kasni.
Novi korisnik (socijalni radnik i uprava):
1. "Korisnici" → "Novi korisnik" (isto dugme je i na "Početna").
2. Prva kartica je "Socijalno-anamnestički podaci" (list DS-2) — sa njom počinje unos i ti podaci se sami prepisuju u sve obrasce. Zatim "Prijem i ugovor" (podnosilac zahteva, obveznik, ugovor, osoba od poverenja; na kraju "Upisuje se naknadno": "Broj ugovora" i "Datum ugovora") i "Dodatne usluge". Obavezni su samo prezime, ime i "Datum prijema u dom:" (od njega se računaju periodi od 30 dana); pored njega je "Broj dosijea:" (može i kasnije). Ostalo se dopunjava kasnije.
- Srodniku se mogu upisati dva broja telefona ("Drugi telefon") i e-pošta; sve ide u obrasce.
3. "Sačuvaj korisnika". Nesačuvan unos ostaje zapamćen na tom računaru ("Počni ispočetka" ga briše).
- Kad se upiše JMBG, sami se popune datum rođenja i pol. Mesto i adresu prepišite sa lične karte (iz broja lične karte se ne mogu dobiti).
- "9. Školska sprema:" bira se iz liste (bez škole, OŠ, SSS, VSS). U "10. Socijalni status:" postoji i TNP (tuđa nega i pomoć); u poslovnoj sposobnosti: "nije lišen poslovne sposobnosti", delimično/potpuno lišen i "privremeno starateljstvo".
- "11. Zdravstveno osiguranje-osnov:" bira se iz liste šifara (prva je 401 — korisnik penzije); kucajte šifru ili reč (npr. 413 ili penzija), a može se upisati i nešto drugo. Iz LBO broja se osnov ne može dobiti.
- "Ko plaća smeštaj": izaberite ili ukucajte novu opciju. "Redovna lična primanja (iznos)": samo iznos, npr. 38.500 dinara.
- "Dodatne usluge" počinju od datuma prijema.
- Desno je panel "Dokumenta za prijem": dok kucate, vidi se koji su obrasci spremni, a narandžasto šta kom fali ("Nedostaje: …"). Klik na podatak koji fali vodi pravo na to polje. Klik na naziv obrasca (ili oko pored njega) otvara pregled obrasca sa do sada upisanim podacima, i pre čuvanja.
- Ime jednog roditelja se ne kuca posebno: uzima se iz "Prezime i ime oca" (ako oca nema — iz imena majke).
- "Isto lice kao u kontaktima": srodnik iz kontakata jednim klikom postaje podnosilac zahteva, obveznik, staratelj, osoba od poverenja ili poverenik. Kod lica koja će posećivati korisnika (socijalno-anamnestički podaci) upisuju se i JMBG i broj lične karte — jednom; klikom na ime u "Prijem i ugovor" prenose se podnosiocu ili obvezniku (ne kucaju se ponovo), a ako je lice već izabrano, izmena JMBG-a ili lične karte se tamo odmah ažurira.
Profil korisnika → "Socijalno" ima dva dela: "Karton" i "Dosije". U kartonu tekst sam počinje velikim slovom — ne morate ga kucati (osim e-pošte, telefona, broja dosijea i "Ko plaća smeštaj").
- "Karton": podaci korisnika koji idu u sve dokumente ("Izmeni karton" — iste kartice kao kod novog korisnika: "Socijalno-anamnestički podaci" i "Prijem i ugovor", gde su osnov prestanka smeštaja — pod 8. "Ostalo" upišite opis — i "Datum prestanka smeštaja": kad ga upišete i potvrdite "Otpusti korisnika", korisnik se odmah otpušta), "Karton popunjen" (procenat) i "Istorija izmena". Šta fali stoji u narandžastoj traci "Nedostaje u kartonu": klik na podatak otvara izmenu tačno na tom polju (izmene po odeljcima više nema). Desno je pregled dosijea: "Prijem korisnika" i "Stručni postupak" sa stanjem svakog obrasca; klik na podatak koji fali otvara izmenu na tom polju; klik na spreman obrazac (ili oko pored njega) otvara Word popunjen podacima korisnika ("Preuzmi Word" ili "Štampaj"), a "Word i štampa obrazaca" vodi u dosije.
- "Kontakt osoba" se menja samo u kartonu ("Izmeni karton" → lica koja posećuju korisnika i "Koga obavestiti u slučaju bolesti-smrti:"); prozor za izmenu pacijenta ima dugme "Otvori karton".
- "Dosije": gore birate "Prijem korisnika" (zahtev, odluka, izjave, saglasnosti, ugovor) ili "Stručni postupak" (procene, plan, praćenje, prestanak smeštaja). Svaki obrazac je jedan red sa dugmadima:
  - "Word": odmah pravi Word obrazac popunjen podacima korisnika iz kartona; u pregledu "Preuzmi Word" ili "Štampaj". Ako piše "Nedostaje: …", podaci fale — dugme "Dopuni karton".
  - "Napiši" (kod procena, plana i sličnih dokumenata koji se pišu u aplikaciji): popunite, pa "Sačuvaj nacrt" (nastavljate kasnije dugmetom "Nastavi") ili "Zaključi". Zaključen se ispravlja dugmetom "Izmeni" → "Sačuvaj izmene" (izmena se beleži u istoriji); "Novi" pravi novi primerak.
  - "Upiši aktivnost" (list praćenja): upisuje belešku o aktivnosti.
  - U belešci za list praćenja ima "Gotove rečenice:" — klik dodaje rečenicu u tekst, pa je samo dopunite.
  - Kod procene, skale, plana i pregleda plana dugme "Prepiši iz prethodnog" prepisuje tekst iz poslednjeg zaključenog dokumenta iste vrste; menjate samo ono što je novo. "Poništi" vraća kako je bilo.
- "Paket za prijem (.zip)" skida sve obrasce za prijem odjednom. Stariji primerci su pod "Raniji dokumenti".
- Procena stepena podrške: "Skala za procenu intenziteta podrške", rezultat "Stepen podrške" (običan broj 1–4). Rimski brojevi (npr. II.1) ostaju isti i na ćirilici.
Meni "Socijalni karton": rokovi za procene i planove svih korisnika i "Obrasci doma" (prazni obrasci za štampu).
- Doktor socijalni karton samo čita.
- Otpust: profil → dugme "Otpusti pacijenta" u zaglavlju → "Datum otpusta" → "Potvrdi otpust" (ili tri tačke u listi korisnika, ili "Datum prestanka smeštaja" u kartonu). Dokument o prestanku je odmah dostupan, bez osvežavanja. Povratak: "Reaktivacija" (profil ili tri tačke u listi korisnika, kartica "Otpušteni") — jedan klik, bez prozora. Ako otpust još nije nastupio (datum je danas ili kasnije), otpust se samo poništava i sve ostaje kao pre. Ako je otpust prošao, korisnik je ponovo primljen od danas: karton ostaje, dokumentacija za novi boravak se pravi ponovo, a periodi kreću od danas. Aktivna specifikacija se zatvara na dan otpusta.`,
  },
  {
    title: "Lekarski izveštaji",
    roles: ["doctor", "admin", "main-nurse", "nurse"],
    pages: [/^\/reports/, /^\/patients\/:id$/],
    text: `
- Meni "Lekarski izveštaji". Doktor vidi "Moji izveštaji" i "Svi potpisani"; nacrte vidi samo onaj ko ih piše. Pišu doktor i administrator (u ime doktora); sestre i glavna sestra čitaju (zbog terapije).
Nov izveštaj (doktor):
1. Dugme "Nov izveštaj" (na stranici izveštaja, na "Početna" ili na profilu korisnika, kartica "Lekarski izveštaj").
2. "Pacijent", "Datum", "Vreme", "Šta je urađeno" (npr. "Pregled").
3. "1. Dijagnoza" (kucajte MKB-10 šifru ili naziv, npr. I10; "Dodaj dijagnozu"), "2. Anamneza", "3. Objektivni nalaz", "Vitalni parametri" (pritisak, puls, temperatura, saturacija, šećer, težina), "4. Terapija" (sestre je vide na profilu), "Zaključak i preporuke", "Datum kontrole".
4. "Preuzmi iz poslednjeg izveštaja" prepisuje dijagnoze i terapiju iz prethodnog.
5. Nacrt se čuva sam dok kucate. Kad je gotovo: "Potpiši" i potvrdite.
- Potpisan izveštaj se ne menja; ispravka je "Dodaj dopunu" → "Sačuvaj dopunu". Nacrt se briše dugmetom "Obriši nacrt".
- "Pregled i štampa", "PDF", "Skini PDF", "Štampaj". "Zakaži u kalendaru" zakazuje kontrolu.
- Na profilu, "Lekarski izveštaj": "Medicinska dokumentacija" (od najnovijeg), "Aktuelna terapija" i izveštaji fizioterapeuta.
- Sestra u meniju ima "Rad doktora": šta je doktor radio (vizite, promene terapije, nalozi).
- Početna doktora: "Današnji pregledi", "Nedovršeni izveštaji", "Zakaži pregled", "Napiši izveštaj".`,
  },
  {
    title: "Fizikalna terapija",
    roles: ["physiotherapist", "admin", "main-nurse"],
    pages: [/^\/physio/, /^\/patients\/:id$/],
    text: `
- Meni "Fizikalna terapija" ima kartice "Unos terapije" i "Izveštaji".
Upis urađene terapije:
1. "Fizikalna terapija" → "Unos terapije" (ili na profilu korisnika traka "Dodaj za korisnika").
2. "Pacijent", "Vrsta" / "Terapija", pa "Redovna" (ne naplaćuje se) ili "Vanredna" (naplaćuje se — odobrava uprava).
3. Vreme je "Urađeno sada"; "promeni vreme" za ranije. "Napomena (nije obavezno)".
4. Kliknite "Zabeleži terapiju" (redovna) ili "Pošalji na odobrenje" (vanredna).
- Kad vanrednu upiše uprava (administrator ili glavna sestra), ne čeka odobrenje: dugme je "Dodaj u specifikaciju" i terapija odmah ulazi u specifikaciju sa cenom iz cenovnika. Ako ta vrsta nema cenu, javlja se greška i unos ostaje u "Za odobrenje".
- Na profilu korisnika, u "Osnovno o korisniku", deo "Fizikalna terapija" pokazuje dodatne dodeljene terapije i "Poslednje urađeno" (redovna/vanredna, datum, da li je u specifikaciji i cena).
- Cena vanredne uzima se iz "Šabloni i cene → Fizikalna terapija".
Izveštaj fizioterapeuta:
1. "Izveštaji" → "Nov izveštaj" (ili na profilu korisnika; administrator na kartici "Lekarski izveštaj", deo "Izveštaji fizioterapeuta").
2. "Korisnik", "Vrsta izveštaja" (prijemni, kontrolni, završni), "Datum", "Pokretljivost", "Bol (0–10)" i delovi 1–7 (dijagnoza, anamneza, funkcionalni status, ciljevi, sprovedena terapija, tok, preporuka).
3. "Sačuvaj nacrt", pa kad je gotovo "Potpiši". Potpisan se ne menja; vide ga uprava, doktor i sestre. "Pregled i štampa", "PDF".`,
  },
  {
    title: "Kalendar",
    roles: ALL,
    pages: [/^\/calendar/],
    text: `
- Meni "Kalendar": pregledi, kontrole, posete. Gore "Danas", "Prethodno", "Sledeće" i "Prikaz": "Mesec", "Nedelja", "Dan" ili lista. Sa strane "Narednih 14 dana".
Novi događaj:
1. Dugme "Novi događaj" (ili taster C; ili označite vreme mišem na praznom delu kalendara).
2. "Naziv" (izaberite iz liste ili ukucajte), "Počinje" (datum i vreme ili "Ceo dan"), "Trajanje".
3. Po potrebi "Ponavljanje", "Pacijent (nije obavezno)", "Mesto (nije obavezno)", "Opis (nije obavezno)", "Vrsta".
4. "Sačuvaj".
- Klik na događaj: "Izmeni", "Obriši"; doktor i "Napiši izveštaj". Kod ponavljanja birate samo ovaj ili sve termine. Događaj se može i prevući na drugo vreme.
- Uprava menja sve termine, ostali samo svoje. Termini korisnika vide se i na njegovom profilu ("Termini", dugme "Zakaži").
- Nazive za padajuću listu pravi uprava u "Šabloni i cene → Kalendar".`,
  },
  {
    title: "Šabloni, cene i kombinacije (uprava)",
    roles: MANAGERS,
    pages: [/^\/templates/, /^\/combinations/, /^\/bundles/],
    text: `
"Šabloni i cene" ima sekcije (levo ili gore):
- "Nega" — "Šabloni nege": gotovi tekstovi koje sestre biraju pri unosu dijagnoze/učinka rada ("Novi šablon": naziv i tekst).
- "Medicinsko osoblje" — usluge nege koje sestre beleže ("Nova usluga nege" ili "Dodaj predložene usluge"): naziv, grupa, potrošni materijal koji troši, cena. Brisanje je trajno; već upisana nega ostaje u istoriji.
- "Fizikalna terapija" — vrste i cene vanredne terapije ("Nova fizikalna terapija").
- "Kalendar" — "Nazivi događaja" za padajuću listu ("Novi naziv").
- "Smeštaj" — "Cene smeštaja" ("Nova cena": naziv npr. „30 dana”, cena u evrima), nazivi i napomene za vanstandardni smeštaj.
- "Stručne usluge" i "Drugi troškovi" — cenovnici za specifikaciju ("Nova usluga", "Novi trošak"). "Sakrij iz specifikacije" privremeno skida stavku iz ponude; "Vrati u ponudu".
- "Analize" — šifarnik laboratorijskih analiza i cena ("Nova analiza"; klik na red menja).
- "Perionica veša" i "Higijenski paket" (administrator) — paketi i cene ("Nova opcija", "Cena (RSD)", "Dodaj").
Sve što ima cenu podešava se ovde (osim cena lekova i materijala, koje su u "Lekovi" i "Potrošni materijali").
Meni "Kombinacije" (jedna stranica; administrator ima kartice "Kombinacije stavki" i "Kombinacije analiza", glavna sestra samo kombinacije analiza):
- "Kombinacije analiza": grupe analiza za specifikaciju ("Nova kombinacija": "Grupa", "Naziv kombinacije", izbor analiza, "Dodaj kombinaciju").
- "Kombinacije stavki" (samo administrator): "Nova kombinacija" → "Naziv" → stavke jednu po jednu ("Vrsta", "Stavka", "Količina", "Dodaj stavku") → sačuvajte. U specifikaciji se dodaje jednim klikom ("Kombinacija").`,
  },
  {
    title: "Osoblje, aktivnosti i obaveštenja (uprava)",
    roles: MANAGERS,
    pages: [/^\/users/, /^\/activity/, /^\/notifications/],
    text: `
- "Osoblje": pristup samo po pozivu. Novi zaposleni: "Pozovi korisnika" → "Ime", "Prezime", "Uloga", "E-mail" ili "Korisničko ime" → "Napravi pozivnicu". Link se šalje mejlom ili ga kopirate i pošaljete ("Pošalji na e-mail").
- Kartice "Aktivni", "Pozivnice", "Bez pristupa", "Ostalo osoblje". Na kraju reda (tri tačke): "Promeni ulogu", "Izmeni podatke", "Link za novu lozinku", "Ukini pristup" (odjavljuje odmah; unosi ostaju), "Vrati pristup", "Kopiraj novi link pozivnice", "Povuci pozivnicu", "Obriši iz evidencije".
- "Osoblje bez pristupa": zaposleni koji se vode u evidenciji, a ne prijavljuju se.
- "Aktivnosti osoblja": ko je šta radio i kada; filteri "Osoblje", "Period", "Vrsta unosa".
- Obaveštenja upravi: specifikacije koje ističu, uplate, i perionica / higijenski paket koji čekaju odobrenje. Na dnu zvonca "Prikaži sva obaveštenja" otvara stranicu "Obaveštenja" (i u meniju), sa "Sva" / "Nepročitana".
- Specifikacija koja ističe: 5 dana pre kraja 30-dnevnog perioda upravi stiže obaveštenje (jednom po periodu), a korisnik je na "Početna" u "Prioritetni korisnici".`,
  },
  {
    title: "Podešavanja (administrator)",
    roles: ["admin"],
    pages: [/^\/settings/],
    text: `
- Meni "Podešavanja", kartice "Ustanova" i "Specifikacija".
- "Ustanova": "Logo" ("Izaberi logo"), "Naziv ustanove", "Vrsta ustanove", "Adresa", "Mesto", "PIB", "Matični broj", "Šifra delatnosti", "Telefon", "E-mail", "Sajt", "Naziv banke" i "Tekući račun" (na specifikaciji stoje jedno pored drugog). Na kraju "Sačuvaj".
- "Specifikacija": izgled PDF-a za porodicu — "1. Izaberite izgled", "2. Uredite specifikaciju" (klik na tekst da ga izmenite), "Boja i slova", "QR kod" (link za pregled bez prijave, "Šifra plaćanja", "Link važi (dana)", dugme "Plati"). "Pogledaj PDF", "Poništi", "Vrati početni", pa "Sačuvaj".`,
  },
];

// Profil: tekst po ulozi
const PROFILE_TITLE = "Profil korisnika — šta vi vidite";

const MANAGER_HOME = '"Početna" uprave, odozgo nadole: kartice sa brojevima ("Niske zalihe lekova", "Čeka odobrenje", "Korisnici na smeštaju", "Termini" u narednih 7 dana — klik vodi tamo gde se radi); zatim "Prioritetni korisnici" (korisnici kojima 30-dnevni period ističe u narednih 5 dana, najhitniji gore; lista je visoka kao prečice pored nje i prikazuje koliko korisnika stane, ostali se vide skrolovanjem u kartici; dole piše ukupan broj), sa rokom ("Ističe danas" ili koliko je dana ostalo), brojem unosa koji čekaju odobrenje i dugmetom "Specifikacija"; pored njih "Prečice" — kućice za svaku stranicu sa kratkim objašnjenjem; ispod "Nedavne aktivnosti" (isto što i "Aktivnosti osoblja", poslednjih 7 dana, link "Sve aktivnosti"), a desno "Narednih 7 dana" i "Niske zalihe lekova". Gore desno su dugmad "Za odobrenje" i "Novi korisnik".';

const ROLE_HOME: Partial<Record<GuideRole, string>> = {
  nurse: '"Početna" sestre: gore brojevi "Pacijenti na smeštaju", "Događaji (7 dana)" i "Nepročitana obaveštenja"; brzi linkovi "Pacijenti" i "Potrošni materijal" (porodične zalihe su na profilu korisnika); "Moji nedavni unosi" — sve što ste upisali u poslednjih 30 dana (nega, lekovi, materijal, učinak rada) sa stanjem: "Čeka odobrenje", "U specifikaciji", "Odbijeno" ili "Zabeleženo · ne naplaćuje se"; desno "Narednih 7 dana".',
  caregiver: '"Početna" negovateljice: brojevi "Pacijenti na smeštaju", "Događaji (7 dana)" i "Nepročitana obaveštenja", link "Pacijenti", "Moji nedavni unosi" (nega koju ste upisali u poslednjih 30 dana) i "Narednih 7 dana". Negu upisujete na profilu korisnika: meni "Korisnici" → klik na korisnika.',
  physiotherapist: '"Početna" fizioterapeuta odmah otvara "Fizikalna terapija" (unos terapije).',
};

function render(s: Section, r: GuideRole): string {
  if (s.title === "Početna strana (uprava)") return `## ${s.title}\n${MANAGER_HOME}`;
  const text = s.title === PROFILE_TITLE ? `Na profilu korisnika vi (${ROLE_LABEL[r]}) vidite ${PROFILE_TABS[r]}.\n${PROFILE_DETAILS[r]}` : s.text.trim();
  return `## ${s.title}\n${text}`;
}

const sectionsFor = (r: GuideRole) => SECTIONS.filter((s) => s.roles.includes(r));

/** Uputstvo za datu ulogu (nepoznata uloga dobija samo opšte delove) */
export function guideFor(role: string): string {
  const r = role as GuideRole;
  if (!MENU[r]) return SECTIONS.filter((s) => s.roles === ALL && s.title !== PROFILE_TITLE).map((s) => `## ${s.title}\n${s.text.trim()}`).join("\n\n");
  const head = `## Vaš meni (uloga: ${ROLE_LABEL[r]})\n${MENU[r]}${ROLE_HOME[r] ? `\n${ROLE_HOME[r]}` : ""}`;
  return [head, ...sectionsFor(r).map((s) => render(s, r))].join("\n\n");
}

/** Naslovi delova uputstva za stranicu na kojoj je korisnik (najviše 3) */
export function screenSections(role: string, path: string): string[] {
  const r = role as GuideRole;
  if (!MENU[r] || !path) return [];
  return sectionsFor(r)
    .filter((s) => s.pages?.some((re) => re.test(path)))
    .slice(0, 3)
    .map((s) => s.title);
}

/** Svi nazivi pod navodnicima iz uputstva (za test da uputstvo ne izmišlja dugmad) */
export function quotedLabels(): string[] {
  const all = [MANAGER_HOME, ...Object.values(MENU), ...Object.values(PROFILE_TABS), ...Object.values(PROFILE_DETAILS), ...Object.values(ROLE_HOME), ...SECTIONS.map((s) => s.text)].join("\n");
  return [...new Set([...all.matchAll(/"([^"\n]{2,60})"/g)].map((m) => m[1]!))];
}
