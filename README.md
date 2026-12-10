# Työpisteseuranta

Työpisteanturi päättelee läsnäolon pöytäfoliosta ja hiirimaton alla olevasta
foliosta. Dashboard näyttää päivän läsnäoloajan, päättyneet poissaolojaksot,
läsnäolojaksot ja 7, 14 tai 30 päivän historian. Valinnainen DHT22 tuo mukaan lämpötilan ja ilmankosteuden.
Lisätoiminnot ovat selaimessa säädettävä taukomuistutus ja ESP32:een kytketyn
merkkivalon kaksisuuntainen ohjaus.

## Asenna omalle koneelle

1. Asenna ja käynnistä [Docker Desktop tai Docker ja Compose-laajennus](https://docs.docker.com/compose/install/).
   Tarkista komentorivillä `docker compose version`.
2. Kloonaa repo Gitillä tai lataa se GitHubista kohdasta **Code → Download ZIP**
   ja pura tiedostot. Avaa komentorivi hakemistoon, jossa on `compose.yaml`.

   ```sh
   git clone https://github.com/solinet-jussi/tyopisteseuranta.git
   cd tyopisteseuranta
   docker compose up -d
   ```

3. Avaa [http://localhost:8080](http://localhost:8080). Dashboard avautuu
   demotilaan. Voit kokeilla yläpalkin asetuksista taukovälin säätöä ja
   pääsivulta merkkivalon ohjausta.

   Avaa demotilassa **Asetukset → Avaa simulaatio-ohjaus**. Erillisen ikkunan
   **Poissa** päättää käynnissä olevan jakson ja **Paikalla** aloittaa uuden.
   Demo käyttää paikallista kellonaikaa. Lähtötilanteessa näkyvät päättynyt
   läsnäolojakso, yksi poissaolo ja käynnissä oleva läsnäolojakso. Vuorokauden
   alussa esimerkkijaksot lyhenevät päivän alusta kuluneen ajan mukaan.
   **Palauta lähtötilanne** muodostaa esimerkin uudelleen ja palauttaa tilaksi
   **Paikalla**.
   Demotila tallennetaan paikallisen palvelimen SQLite-tietokantaan. Kaikki
   samaan palvelimeen yhdistetyt selaimet päivittyvät noin sekunnissa.

Tarkista palvelun tila komennolla `docker compose ps` ja lokit komennolla
`docker compose logs -f dashboard`. Jos portti 8080 on varattu, kopioi
`.env.example` tiedostoksi `.env`, muuta `DASHBOARD_PORT`-arvoa ja aja
`docker compose up -d` uudelleen. Käytä selaimessa valitsemaasi porttia.

Pysäytä palvelu komennolla `docker compose down`. Mittaukset säilyvät Dockerin
nimetyssä taltiossa. Selain tallentaa taukovälin paikallisesti.

## Yhdistä ESP32 paikalliseen palveluun

### 1. Määritä Dockerin laiteportti ja avain

Kopioi `.env.example` tiedostoksi `.env` samaan hakemistoon kuin
`compose.yaml`. Selvitä Dockeria ajavan tietokoneen lähiverkon IPv4-osoite
aktiivisen verkkoyhteyden asetuksista. Windowsissa voit käyttää myös komentoa
`ipconfig`. Etsi oman Wi-Fi- tai Ethernet-yhteyden osoite.

- Aseta `DASHBOARD_DEVICE_BIND`-arvoksi tämä osoite, esimerkiksi `192.168.1.25`.
- Jätä `DASHBOARD_DEVICE_PORT` arvoon `8081`, jos portti on vapaa.
- Aseta `DASHBOARD_DEVICE_KEY`-arvoksi pitkä satunnainen avain. Esimerkiksi
  `openssl rand -hex 24` luo sellaisen, jos OpenSSL on asennettu. Voit käyttää
  myös salasanojen hallinnan satunnaisgeneraattoria ja valita kirjaimia ja numeroita.

Aja `docker compose up -d` uudelleen. Dashboard avautuu edelleen oman
tietokoneen `localhost`-osoitteesta. ESP32 lähettää mittaukset suoraan
tietokoneesi lähiverkko-osoitteeseen ja laiteporttiin. Tavallinen HTTP-yhteys
on tarkoitettu ryhmän omaan, luotettuun lähiverkkoon.

### 2. Kytke kortti ja määritä Arduino-ohjelma

1. Katkaise ESP32:n virta ja rakenna anturi ja merkkivalo alla olevan
   [kytkentätaulukon](#kytkennät) mukaan. Yhdistä kortti tietokoneeseen
   USB-datakaapelilla.
2. Asenna Arduino IDE. Lisää sen asetuksissa **Additional Boards Manager URLs**
   -kenttään `https://espressif.github.io/arduino-esp32/package_esp32_index.json`.
   Asenna Boards Managerissa **esp32 by Espressif Systems**. Testauksessa
   käytettiin versiota 3.3.12. [Espressifin asennusohje](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html).
3. Kopioi `firmware/workstation/secrets.example.h` nimellä `secrets.h`
   samaan hakemistoon. Aseta `WIFI_SSID`, `WIFI_PASSWORD` ja `DEVICE_KEY`.
   Käytä `DEVICE_KEY`-kentässä täsmälleen samaa avainta kuin `.env`-tiedostossa.
   Käytä 2,4 GHz:n WLAN-verkkoa, josta ESP32 pääsee samassa lähiverkossa olevalle
   tietokoneellesi.
4. Muuta `DEVICE_URL` osoittamaan tietokoneesi lähiverkko-osoitteeseen
   ja laiteporttiin. Esimerkiksi `http://192.168.1.25:8081/api/device/measurements`.
   Osoitteen IP:n ja portin pitää vastata `.env`-tiedostoa.
5. Avaa `firmware/workstation/workstation.ino` Arduino IDE:ssä. Valitse
   **ESP32 Dev Module** ja kortin sarjaportti. Jos käytät DHT22:ta, asenna
   Library Managerista **DHT sensor library** riippuvuuksineen ja vaihda
   `DHT_PIN` arvosta `-1` arvoon `26`.
6. Lataa ohjelma. Jätä työpiste tyhjäksi käynnistyksen ensimmäisen kymmenen
   sekunnin ajaksi, jolloin laite mittaa molempien anturien perusarvot.

### 3. Varmista yhteys ja merkkivalon ohjaus

Valitse dashboardista **Asetukset → Datalähde → ESP32-mittaukset**. Kun
ensimmäinen mittaus saapuu, yläpalkissa lukee **Sensori: yhteydessä**. Kokeile
merkkivaloa selaimesta. ESP32 lähettää mittauksen noin 20 sekunnin välein ja
kuittaa uuden tilan ohjausta seuraavassa mittauksessa. Kuittaukseen voi
kulua noin 40–45 sekuntia.

Jos mittauksia ei näy:

| Havainto | Tarkista |
| --- | --- |
| Yläpalkissa odotetaan ESP32:ta | Tarkista `docker compose ps`, WLAN-asetukset, tietokoneen IP-osoite, portti ja palomuuri. Vierasverkko voi estää laitteiden välisen liikenteen. |
| Sarjamonitorissa HTTP 401 tai 503 | Käytä nopeutta 115200 baud. Tarkista sama avain tiedostoissa `.env` ja `secrets.h`. HTTP 503 tarkoittaa, että palvelulta puuttuu laiteavain. |
| Tietokoneen IP-osoite vaihtui | Päivitä `DASHBOARD_DEVICE_BIND` ja `DEVICE_URL`, aja `docker compose up -d` ja lataa ESP32-ohjelma uudelleen. |

Pidä `.env` ja `secrets.h` paikallisina. Repo sisältää niiden tyhjät
esimerkkipohjat.

## Kytkennät

| Osa | Arduino-ohjelman oletus | Kytkentä |
| --- | --- | --- |
| Pöytäfolio | GPIO27 / T7 | Yksi johdin foliosta touch-pinniin. |
| Hiirimattofolio | GPIO33 / T8 | Yksi johdin foliosta touch-pinniin. |
| Selaimella ohjattava LED | GPIO16 | GPIO16 → 270 Ω vastus → LEDin anodi. LEDin katodi → GND. |
| DHT22, valinnainen | GPIO26 | DATA → GPIO26, VCC → 3V3, GND → GND. Paljas anturi tarvitsee vetovastuksen DATA- ja VCC-nastojen väliin. |

Merkkivalon kytkentä:

```text
ESP32 GPIO16 ── 270 Ω ── LED (anodi → katodi) ── ESP32 GND
```

## Lohkokaavio

```mermaid
flowchart LR
    Sensors["Pöytäfolio, hiirimattofolio ja valinnainen DHT22"] --> Device["ESP32 / Arduino"]
    Device -->|GPIO16| LED["Merkkivalo"]
    Device -->|Wi-Fi ja HTTP, mittaus sekä LEDin toteutunut tila| Server["Python-backend Dockerissa"]
    Server -->|Mittauksen HTTP-vastaus, LEDin pyydetty tila| Device
    Server <--> Store[("SQLite")]
    Server <-->|HTTP, mittaukset ja LEDin ohjaus| Browser["Selain / Bootstrap ja Chart.js"]
```

## Vuokaavio

```mermaid
flowchart TD
    Start["Käynnistys"] --> Baseline["Mittaa tyhjän työpisteen perustaso"]
    Baseline --> Sample["Lue foliot ja päivitä läsnäolotila"]
    Sample --> Sample
    Sample -->|20 sekunnin välein| Send["Lähetä mittaus ja LEDin tila backendille"]
    Send --> Save["Backend tallentaa mittauksen SQLiteen"]
    Save --> Show["Selain päivittää tunnusluvut ja kuvaajat"]
    Browser["Käyttäjä vaihtaa LEDin tilaa selaimessa"] --> Desired["Backend tallentaa pyydetyn tilan"]
    Save --> Reply["Backend palauttaa pyydetyn tilan"]
    Desired --> Reply
    Reply --> Output["ESP32 asettaa merkkivalon"]
    Output -->|Seuraava mittaus| Send
```

Arduino-ohjelman oletuksena paikalle tulo vaatii 10 sekunnin vahvan signaalin.
Poistuminen perustuu kahden minuutin liukuvaan keskiarvoon tai viiteen minuuttiin
ilman vahvaa havaintoa. Kun laite on ensin tunnistanut läsnäolon, se alkaa
siirtää molempien anturien perusarvoja hitaasti kohti uusia lukemia, kun
kahden minuutin liukuva keskiarvo ja 10 viimeistä peräkkäistä mittausta
osoittavat rauhallista signaalia. Pelkkä viiden minuutin aikakatkaisu ei
käynnistä päivitystä. Kynnysarvot ovat prototyypin oletuksia.

Dashboard arvioi läsnäoloajan ESP32:n ilmoituksista. Yhtenäisessä mittaussarjassa
jakso alkaa ensimmäisestä paikalla-ilmoituksesta ja päättyy ensimmäiseen
poissa-ilmoitukseen. Tunnistusviive ja noin 20 sekunnin lähetysväli vaikuttavat
kumpaankin ajankohtaan. Viimeistä vahvaa havaintoa voi seurata myös hiljaista
työskentelyä, joten se olisi epävarma arvio lähtöhetkestä. Dashboard käyttää
selaimen paikallista vuorokautta ja katkaisee laskennan yli 90 sekunnin mittauskatkossa.
Päivän poissaolojakso lasketaan päättyneeksi, kun poistuminen ja paluu
tapahtuvat saman päivän aikana. Taukomuistutuksen ajastin perustuu käynnissä olevan
läsnäolojakson kestoon.
Läsnäoloaika-kuvaajassa voi valita 7, 14 tai 30 päivää kuluva päivä mukaan
luettuna. Mittauksia säilytetään 31 vuorokauden ajalta. Päivät ilman
mittauksia näkyvät kuvaajassa aukkoina.

## Testausraportti

| Tarkistus | Tulos |
| --- | --- |
| Docker Compose, Python 3.12 ja SQLite | Paikallinen käynnistys, mittausten tallennus, nouto ja säilyminen Docker-kontin uudelleenkäynnistyksessä tarkistettu. |
| Selain, demo | Kuvaajat ja läsnäolojaksot renderöityivät. Taukovälin vaihto toi muistutuksen näkyviin ja demovalon kytkin toimi. |
| Selain, ESP32-rajapinta | Simuloitu ESP32 lähetti läsnäolon, lämpötilan, kosteuden ja LEDin tilan. Selaimesta asetettu ohjaus palautui laitteelle ja kuittaus näkyi selaimessa vasta seuraavan mittauksen jälkeen. Virheelliset syötteet ja väärä laiteavain hylättiin. |
| Läsnäoloajan laskenta | Vuorokauden vaihtuminen, päättynyt poissaolojakso ja yli 90 sekunnin yhteyskatko tarkistettu keinotekoisella datalla. |
| ESP32 | Ohjelma käännetty Arduino ESP32 Dev Module -kohteelle. Oikeiden folioantureiden, LEDin ja DHT22:n laitteistotestaus on vielä tekemättä. |

## Kirjastot

Bootstrap 5.3.8 ja Chart.js 4.5.0 ovat hakemistossa `vendor`.
Kirjastojen MIT-lisenssit ovat samassa hakemistossa.
