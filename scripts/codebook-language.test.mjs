import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { load } from 'cheerio';
import JSZip from 'jszip';
import * as esm from '../dist/ngx-coding-components/fesm2022/iqb-ngx-coding-components-codebook-generator.mjs';
import { defaults } from './fixtures/codebook-synthetic.mjs';

const cjs = createRequire(import.meta.url)('../dist/ngx-coding-components/cjs/codebook-generator.cjs');
const options = { ...defaults, hasOnlyManualCoding: false, hasClosedVars: false,
  hideItemVarRelation: false, codeLabelToUpper: false };
const missings = Object.freeze([Object.freeze({ code: 0, label: 'Leer', description: 'Keine Eingabe' })]);
const variable = {
  id: 'V', sourceType: 'BASE', label: 'Zahl', manualInstruction: '<p>Allgemeiner Hinweis</p>',
  codes: [
    { id: 1, type: 'FULL_CREDIT', score: 2, manualInstruction: '<p><em>Bitte prüfen</em></p>',
      ruleSets: [{ ruleOperatorAnd: true, rules: [
        { method: 'NUMERIC_MORE_THAN', parameters: ['2'] }, { method: 'NUMERIC_LESS_THAN', parameters: ['5'] }
      ] }] },
    { id: 2, type: 'UNSET', label: 'Eigene Bezeichnung', score: 1,
      ruleSets: [{ ruleOperatorAnd: false, rules: [
        { method: 'MATCH', parameters: ['Grün & Blau'] }, { method: 'IS_EMPTY' }
      ] }] },
    { id: 3, type: 'RESIDUAL_AUTO', score: 0, ruleSets: [{ rules: [] }] },
    { id: 4, rules: [] }
  ]
};
const units = [{ id: 1, key: 'U', name: 'Aufgabe', metadata: { items: [{ id: 'I1', variableId: 'V' }] },
  scheme: JSON.stringify({ version: '3.5', variableCodings: [variable] }) }];

async function document(blob) {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const xml = await zip.file('word/document.xml').async('string');
  const footer = await zip.file('word/footer1.xml').async('string');
  const text = load(xml, { xml: true })('w\\:t').text();
  return { xml, text, footer };
}

for (const [name, { CodebookGenerator, CodebookDocxGenerator, CodebookGenerationError }] of [['ESM', esm], ['CJS', cjs]]) {
  test(`${name}: JSON and data localise only generated text and keep authored content`, async () => {
    const data = CodebookGenerator.getCodebookData(units, options, missings, 'en');
    const exportJson = async language => (await CodebookGenerator.generateCodebook(
      units, { ...options, exportFormat: 'json' }, missings, language
    )).text();
    const german = await exportJson('de');
    assert.equal(await exportJson(), german);
    assert.equal(await exportJson('fr'), german);
    assert.match(german, /RICHTIG.*Wert größer als.*UND.*Wert geringer als/);
    const json = JSON.parse(await exportJson('en'));
    assert.deepEqual(json, data.map(({ items, ...unit }) => unit));
    assert.deepEqual(json[0].missings, missings);
    const [v] = json[0].variables;
    assert.equal(v.label, variable.label);
    assert.equal(v.generalInstruction, variable.manualInstruction);
    assert.deepEqual(v.codes[0], { id: '1', label: 'CORRECT', score: '2',
      description: "<p>Value greater than '2'\n\nAND\n\nValue less than '5'</p><p><em>Bitte prüfen</em></p>" });
    assert.equal(v.codes[1].label, 'Eigene Bezeichnung');
    assert.equal(v.codes[1].description, '<p>Grün &amp; Blau\n\nOR\n\nEmpty value</p>');
    assert.equal(v.codes[2].description, '<p>All other responses.</p>');
    assert.equal(v.codes[3].description, '<p>Create the coding scheme with Schemer version 1.5 or later!</p>');
  });

  test(`${name}: concurrent Word exports use their own language and preserve page fields`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 1, 3, 12) });
    const [english, german, fallback, implicit] = await Promise.all(['en', 'de', 'fr', undefined].map(async language =>
      document(await CodebookGenerator.generateCodebook(units, options, missings, language))));
    assert.deepEqual(fallback, german);
    assert.deepEqual(implicit, german);
    assert.match(german.text, /RICHTIG.*Wert größer als '2'.*UND.*Wert geringer als '5'/s);
    assert.match(german.text, /Kodierschema mit Schemer Version ab 1.5 erzeugen!/);
    assert.match(german.footer, /IQB Codebook .*03\.02\.2026.* Seite .*PAGE.* von .*NUMPAGES/s);
    assert.match(english.text, /CORRECT.*Value greater than '2'.*AND.*Value less than '5'/s);
    assert.match(english.text, /Item\(s\): I1.*Bitte prüfen.*Eigene Bezeichnung.*Grün & Blau.*OR.*Empty value/s);
    assert.match(english.text, /Keine Eingabe/);
    assert.match(english.footer, /IQB Codebook .*03\/02\/2026.* Page .*PAGE.* of .*NUMPAGES/s);
  });

  test(`${name}: direct Word rendering preserves supplied rules and translates both HTML error paths and missing warnings`, async () => {
    const data = CodebookGenerator.getCodebookData(units, options, [{ code: 9, label: '', description: '' }, null], 'de');
    const badImage = '<img src="data:image/png;base64,YnJva2Vu">';
    data[0].variables[0].generalInstruction = `<p>vor<strong>${badImage}</strong>nach</p>${badImage}`;
    const { text, footer } = await document(await CodebookDocxGenerator.generateDocx(data, options, 'en'));
    assert.match(text, /Invalid missing code.*No valid missing codes found/);
    assert.match(text, /vorThe HTML could not be processed\.nachThe HTML could not be processed\./);
    assert.match(text, /RICHTIG.*Wert größer als '2'/s);
    assert.match(footer, / Page /);
    const german = await document(await CodebookDocxGenerator.generateDocx(data, options));
    assert.deepEqual(await document(await CodebookDocxGenerator.generateDocx(data, options, 'fr')), german);
    assert.match(german.text, /kein valides Missing .*kein validen Missings gefunden/);
    assert.match(german.text, /vorHTML konnte nicht verarbeitet werden\.nachHTML konnte nicht verarbeitet werden\./);
  });

  test(`${name}: invalid schemes keep their error type and unit key in each language`, async () => {
    const broken = [{ ...units[0], key: 'U-42', scheme: '{' }];
    for (const language of [undefined, 'de', 'fr', 'en']) {
      const message = language === 'en' ? 'Invalid coding scheme for unit U-42.' : 'Ungültiges Kodierschema für Aufgabe U-42.';
      const check = error => error instanceof CodebookGenerationError && error.message === message;
      assert.throws(() => CodebookGenerator.getCodebookData(broken, options, [], language), check);
      await assert.rejects(CodebookGenerator.generateCodebook(broken, options, [], language), check);
    }
  });
}
