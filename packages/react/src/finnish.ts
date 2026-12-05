import { english } from './strings.js';
import type { Strings } from './strings.js';

/**
 * Everything participants see, in Finnish. Have a native speaker read it, together with your own
 * texts, before your ethics committee does.
 */
export const finnish: Strings = {
  loading: 'Ladataan…',
  continue: 'Jatka',
  tryAgain: 'Yritä uudelleen',
  close: 'Sulje',
  leave: 'Poistu tutkimuksesta',

  codeTitle: 'Kirjoita osallistujakoodisi',
  codeText: 'Löydät sen kutsustasi.',
  codeLabel: 'Osallistujakoodi',
  codeInvalid: 'Kirjoita koodi täsmälleen samoin kuin kutsussa, ilman välilyöntejä.',

  recordsTitle: 'Mitä tässä tutkimuksessa tallennetaan',
  recordsIntro: 'Sinä päätät, mitä sallit. Mitään ei tallenneta ennen kuin hyväksyt.',
  allowAll: 'Salli kaikki alla olevat',
  needed: 'Tarvitaan osallistumiseen',
  details: 'Mitä tarkalleen tallennetaan',
  weRecord: 'Tallennetaan',
  neverRecorded: 'Ei koskaan tallenneta',
  statementsTitle: 'Vahvista vielä',
  agree: 'Hyväksy ja jatka',
  decline: 'En osallistu',
  saveCopy: 'Tallenna kopio tästä sivusta',
  missingSensor: (sensor) =>
    `”${sensor}” tarvitaan osallistumiseen. Jos et halua sallia sitä, valitse ”En osallistu”.`,
  missingStatement: 'Rastita tämä, jos haluat osallistua.',
  consentFailed: 'Valintaasi ei voitu tallentaa tälle laitteelle. Yritä uudelleen.',

  declinedTitle: 'Selvä',
  declinedText: 'Et osallistu, eikä mitään tallennettu. Voit sulkea tämän sivun.',
  reconsider: 'Palaa takaisin',

  returningTitle: 'Tervetuloa takaisin',
  returningText:
    'Sivu ladattiin uudelleen, mutta mitään ei kadonnut. Tallennus on pois päältä, kunnes valitset Jatka.',

  startingTitle: 'Valmistellaan',
  startingText: 'Tämä vie vain hetken.',
  cameraPromptTitle: 'Valitse ”Salli”, niin kamerasi käynnistyy',
  cameraPromptText: 'Selaimesi kysyy lupaa, yleensä ikkunan yläreunassa.',
  cameraPromptHidden: 'Etkö näe kysymystä? Etsi osoiteriviltä kameran kuvake ja valitse se.',
  cameraLoadingTitle: 'Kameraa otetaan käyttöön',
  cameraLoadingText:
    'Videokuvasi analysoidaan tällä laitteella, joten ohjelmisto on ladattava ensin. Hitaalla yhteydellä tämä voi kestää minuutin.',

  problemTitle: (sensor) => `${sensor} ei vielä toimi`,
  problemText: {
    'permission-denied': 'Selaimesi estää kameran käytön tällä sivulla. Salli se näin:',
    'permission-denied-system': 'Laitteesi ei anna tämän selaimen käyttää kameraa. Salli se näin:',
    'not-found': 'Kameraa ei löytynyt. Liitä kamera tai avaa sen suojus ja yritä sitten uudelleen.',
    'in-use':
      'Toinen sovellus käyttää kameraa. Sulje videopuhelut ja muut kameraa käyttävät sovellukset ja yritä sitten uudelleen.',
    unsupported:
      'Tämä selain ei pysty analysoimaan kamerakuvaa. Avaa sivu toisessa selaimessa, esimerkiksi Chromessa.',
    'insecure-context':
      'Kamera toimii vain suojatuilla sivuilla. Tarkista, että osoite alkaa ”https”.',
    other: 'Käynnistyksessä meni jokin vikaan. Uusi yritys auttaa usein.',
  },
  unblock: {
    chromium: [
      'Valitse ikkunan yläreunasta osoitteen vasemmalla puolella oleva symboli.',
      'Ota kamera käyttöön.',
      'Palaa tänne ja valitse ”Yritä uudelleen”.',
    ],
    firefox: [
      'Valitse ikkunan yläreunasta osoitteen vieressä oleva yliviivattu kamera.',
      'Poista kameran esto.',
      'Valitse ”Yritä uudelleen” ja sitten ”Salli”.',
    ],
    safari: [
      'Avaa valikkoriviltä Safari ja valitse tämän verkkosivuston asetukset.',
      'Valitse kameran kohdalla Salli.',
      'Palaa tänne ja valitse ”Yritä uudelleen”.',
    ],
    safariTouch: [
      'Napauta osoiterivin sivuvalikkoa ja valitse verkkosivuston asetukset.',
      'Napauta Kamera ja valitse Salli.',
      'Palaa tänne ja valitse ”Yritä uudelleen”.',
    ],
  },
  unblockSystem: [
    'Avaa laitteesi asetukset, sitten tietosuoja ja sitten kamera.',
    'Salli tämän selaimen käyttää kameraa. Selain on ehkä käynnistettävä uudelleen.',
    'Palaa tänne ja valitse ”Yritä uudelleen”.',
  ],
  continueWithout: 'Jatka ilman sitä',

  checkTitle: 'Tarkista kamerasi',
  checkPrivacy: 'Vain sinä näet tämän kuvan. Sitä ei tallenneta eikä lähetetä.',
  checkAdvice: {
    waiting: 'Etsitään kasvojasi…',
    'no-face': 'Emme näe kasvojasi. Istu lähemmäs niin, että koko kasvosi näkyvät kuvassa.',
    dark: 'Kuva on liian tumma. Sytytä valo tai käänny ikkunaa kohti.',
    bright: 'Kuva on liian kirkas. Siirry pois takanasi olevan valon edestä.',
    closer: 'Tule vähän lähemmäs.',
    back: 'Siirry vähän kauemmas.',
    centre: 'Siirry kuvan keskelle.',
    good: 'Kaikki on valmista.',
  },
  checkSkip: 'Jatka silti',

  recording: 'Tallennetaan',
  paused: 'Tauolla',
  pause: 'Tauko',
  fix: 'Korjaa',
  sensorStopped: (sensor) => `${sensor} pysähtyi`,
  pausedTitle: 'Tauolla',
  pausedText: (camera) =>
    camera
      ? 'Mitään ei tallenneta, ja kamerasi on pois päältä. Pidä niin pitkä tauko kuin tarvitset.'
      : 'Mitään ei tallenneta. Pidä niin pitkä tauko kuin tarvitset.',
  leaveTitle: 'Poistutko tutkimuksesta?',
  leaveText: 'Kaikki tähän mennessä tallennettu poistetaan. Tätä ei voi perua.',
  leaveConfirm: 'Poista tietoni ja poistu',
  leaveCancel: 'Jatka tutkimuksessa',

  savingTitle: 'Vastauksiasi tallennetaan',
  savingText: 'Pidä tämä sivu auki.',
  unsavedTitle: 'Vastauksiasi ei ole vielä lähetetty',
  unsavedText:
    'Ne ovat tallessa tällä laitteella, mutta lähettäminen epäonnistui. Tarkista internetyhteytesi ja yritä uudelleen.',
  saveFile: 'Tallenna ne tiedostoksi',
  saveFileDone: 'Tiedosto on latauskansiossasi. Lähetä se tutkijalle.',
  finishedTitle: 'Kiitos osallistumisestasi',
  finishedText: 'Vastauksesi on tallennettu. Voit sulkea tämän sivun.',

  deletingTitle: 'Tietojasi poistetaan',
  withdrawnTitle: 'Poistuit tutkimuksesta',
  withdrawnText: 'Tämän istunnon tietosi poistettiin. Voit sulkea tämän sivun.',
  undeletedTitle: 'Osaa tiedoistasi ei ole vielä poistettu',
  undeletedText:
    'Ne on poistettu tältä laitteelta, mutta tutkimuksen palvelimeen ei saatu yhteyttä. Tarkista internetyhteytesi ja yritä uudelleen.',

  supersededTitle: 'Tutkimus on auki toisessa ikkunassa',
  supersededText: 'Jatka siellä. Tämä ikkuna ei enää tallenna mitään.',
  errorTitle: 'Tutkimusta ei voitu aloittaa',
  errorText: 'Lataa sivu uudelleen ja yritä uudestaan.',
  startAgain: 'Aloita alusta',

  probeDone: 'Valmis',
  probeSkip: 'Ohita',
  probeAnswerAll: 'Vastaa kaikkiin kysymyksiin, niin voit jatkaa.',
  probeAnswerOne: 'Valitse vähintään yksi vastaus, niin voit jatkaa.',

  contact: (contact, code) =>
    code
      ? `Kysyttävää? Ota yhteyttä: ${contact}. Mainitse koodi ${code}.`
      : `Kysyttävää? Ota yhteyttä: ${contact}.`,
};

/** The built-in words for a language tag such as `fi` or `en-GB`: Finnish or English. */
export function stringsFor(language: string | null | undefined): Strings {
  return /^fi(-|$)/i.test(language ?? '') ? finnish : english;
}
