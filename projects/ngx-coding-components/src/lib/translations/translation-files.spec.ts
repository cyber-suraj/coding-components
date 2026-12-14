import {
  NGX_CODING_COMPONENTS_DE_TRANSLATIONS,
  NGX_CODING_COMPONENTS_EN_TRANSLATIONS
} from '@iqb/ngx-coding-components/translations';

type Texts = Map<string, string>;

const flatten = (tree: Record<string, unknown>, prefix = ''): Texts => new Map(
  Object.entries(tree).flatMap(([key, value]) => (
    typeof value === 'object' && value !== null ?
      [...flatten(value as Record<string, unknown>, `${prefix}${key}.`)] :
      [[`${prefix}${key}`, String(value)] as [string, string]]
  ))
);

const placeholders = (text: string): string => (text.match(/{{[^}]*}}/g) || []).sort().join(' ');
const edgeSpaces = (text: string): string => `${/^\s/.test(text)}/${/\s$/.test(text)}`;

/** Hosts show these texts in their interface language; a missing key would show the key itself. */
describe('translation files', () => {
  const de = flatten(NGX_CODING_COMPONENTS_DE_TRANSLATIONS);
  const languages: Record<string, Texts> = {
    en: flatten(NGX_CODING_COMPONENTS_EN_TRANSLATIONS)
  };

  Object.entries(languages).forEach(([language, texts]) => {
    it(`${language}.json has the keys of de.json`, () => {
      expect([...de.keys()].filter(key => !texts.has(key))).withContext('missing').toEqual([]);
      expect([...texts.keys()].filter(key => !de.has(key))).withContext('extra').toEqual([]);
    });

    it(`${language}.json keeps the placeholders and edge spaces of de.json`, () => {
      const differing = [...de.entries()]
        .filter(([key, text]) => texts.has(key) && (
          placeholders(text) !== placeholders(texts.get(key) as string) ||
          edgeSpaces(text) !== edgeSpaces(texts.get(key) as string)
        ))
        .map(([key]) => key);
      expect(differing).toEqual([]);
    });
  });
});
