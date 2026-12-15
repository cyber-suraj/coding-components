// The generator also runs in Node, independently of Angular and the host's UI language.
const de = {
  language: 'de',
  locale: 'de-DE',
  title: 'IQB Codebook',
  page: 'Seite',
  of: 'von',
  items: 'Item(s)',
  invalidMissing: 'kein valides Missing ',
  noValidMissings: 'kein validen Missings gefunden',
  htmlError: 'HTML konnte nicht verarbeitet werden.',
  legacyScheme: 'Kodierschema mit Schemer Version ab 1.5 erzeugen!',
  invalidScheme: (key: string) => `Ungültiges Kodierschema für Aufgabe ${key}.`
};

export type CodebookTexts = Readonly<typeof de>;

const en: CodebookTexts = {
  language: 'en',
  locale: 'en-GB',
  title: 'IQB Codebook',
  page: 'Page',
  of: 'of',
  items: 'Item(s)',
  invalidMissing: 'Invalid missing code',
  noValidMissings: 'No valid missing codes found',
  htmlError: 'The HTML could not be processed.',
  legacyScheme: 'Create the coding scheme with Schemer version 1.5 or later!',
  invalidScheme: key => `Invalid coding scheme for unit ${key}.`
};

export const codebookTexts = (language?: string): CodebookTexts => (language === 'en' ? en : de);
