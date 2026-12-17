/* Browser interactions in a scenario must run sequentially. */
/* eslint-disable no-await-in-loop, no-restricted-syntax */
const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const Ajv = require('ajv');
const addFormats = require('ajv-formats');
const {
  CodingFactory, CodingSchemeFactory, normalizeVariableInfoType, normalizeVariableInfoFormat
} = require('@iqb/responses');
const veronaSchema = require('./fixtures/verona/schemer-4.0.0.json');
const variableSchema = require('./fixtures/verona/variable-info-1.3.json');
const variableInfo21Schema = require('./fixtures/verona/variable-info-2.1.json');
const metadataSchema = require('./fixtures/verona/plugin-metadata-3.1.json');
const studioStart = require('./fixtures/verona/studio-start-command.json');

const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
const validateMetadata = ajv.compile(metadataSchema);
const validateLegacy = ajv.compile(variableSchema);
// The API examples use plain serialized schemes for this AsyncAPI annotation.
ajv.addFormat('byte', true);
ajv.addSchema(variableInfo21Schema, 'https://w3id.org/iqb/spec/variable-info/2.1');
ajv.addSchema(veronaSchema, 'verona-schemer-4.0.0');
const validateMessage = Object.fromEntries(Object.entries(veronaSchema.channels).map(([type, channel]) => [
  type,
  ajv.compile({
    $ref: `verona-schemer-4.0.0#/channels/${type}/${channel.publish ? 'publish' : 'subscribe'}/message/payload`
  })
]));

function expectVeronaMessage(message) {
  const validate = validateMessage[message.type];
  expect(validate(message), JSON.stringify(validate.errors)).toBe(true);
}

const runtimeErrors = new WeakMap();
test.beforeEach(({ page }) => {
  const errors = [];
  runtimeErrors.set(page, errors);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) {
      errors.push(message.text());
    }
  });
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  const loads = await page.evaluate(() => window.loadedMappings || []);
  loads.forEach(message => {
    expectVeronaMessage(message);
    expect(Array.isArray(message.derivedVariables)).toBe(true);
    expect(message.codingSchemeType).toBeUndefined();
  });
  expect(runtimeErrors.get(page)).toEqual([]);
  const zones = await Promise.all(page.frames().map(frame => frame.evaluate(() => typeof window.Zone)));
  expect(zones.every(value => value === 'undefined')).toBe(true);
});

const makeVariable = id => ({
  id,
  alias: id,
  type: 'string',
  format: '',
  multiple: false,
  nullable: false,
  values: [],
  valuePositionLabels: []
});

const makeStart = (variables, role = 'super') => ({
  type: 'vosStartCommand',
  sessionId: 'embedded-regression',
  variables,
  codingScheme: JSON.stringify({ version: '3.4', variableCodings: [] }),
  codingSchemeType: 'iqb@3.4',
  schemerConfig: { role, directDownloadUrl: '' }
});

const makeOrphanStart = (sessionId = 'orphan-recovery', currentId = 'current') => ({
  ...makeStart([{ ...makeVariable(currentId), alias: '01', type: 'number' }]),
  sessionId,
  codingSchemeType: 'iqb@3.5',
  codingScheme: JSON.stringify({
    version: '3.5',
    variableCodings: [{
      id: 'old-radio',
      alias: '01',
      sourceType: 'BASE',
      codeModel: 'MANUAL_AND_RULES',
      manualInstruction: '<p>Original instructions</p>',
      processing: [],
      fragmenting: '',
      codes: [{
        id: 1,
        score: 2,
        type: 'FULL_CREDIT',
        manualInstruction: '<p>Keep code instruction</p>',
        ruleSets: [{ rules: [{ method: 'NUMERIC_MATCH', parameters: ['2'] }] }]
      }]
    }, {
      id: 'derived',
      alias: 'sum',
      sourceType: 'SOLVER',
      deriveSources: ['old-radio'],
      // SOLVER placeholders are serialized literally in Verona start messages.
      // eslint-disable-next-line no-template-curly-in-string
      sourceParameters: { processing: [], solverExpression: '${01} + 1' },
      codeModel: 'RULES_ONLY',
      codes: []
    }]
  })
});

const makeDerivedConflictStart = () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({
    ...CodingFactory.createCodingVariable(`old_row_${index}`),
    alias: `01${String.fromCharCode(97 + index)}`,
    codes: [{
      id: 1,
      type: 'FULL_CREDIT',
      score: index + 1,
      ruleSets: [{ rules: [{ method: 'NUMERIC_MATCH', parameters: ['1'] }] }]
    }]
  }));
  const total = {
    ...CodingFactory.createCodingVariable('derived_01'),
    alias: '01',
    sourceType: 'SUM_SCORE',
    deriveSources: rows.map(row => row.id),
    manualInstruction: '<p>Keep the CMC total instruction</p>',
    codes: [{
      id: 1,
      type: 'FULL_CREDIT',
      score: 3,
      ruleSets: [{ rules: [{ method: 'NUMERIC_MATCH', parameters: ['5'] }] }]
    }]
  };
  return {
    ...makeStart([{ ...makeVariable('new_mc'), alias: '01', type: 'integer' }]),
    codingSchemeType: 'iqb@3.5',
    codingScheme: JSON.stringify({ version: '3.5', variableCodings: [...rows, total] })
  };
};

async function loadEmbeddedSchemer(
  page,
  start = makeStart([makeVariable('response_1'), makeVariable('response_2')]),
  { variableInfo21 = false, compatibleVariableInfo = false, opaque = false } = {}
) {
  // Legacy hosts can send 1.x spellings and page. Check their original payload where
  // applicable, then validate the API 4 envelope against the equivalent 2.1 data.
  if (!variableInfo21 && !compatibleVariableInfo) {
    (start.variables || []).forEach(v => expect(validateLegacy(v), JSON.stringify(validateLegacy.errors)).toBe(true));
  }
  const normalized = (start.variables || []).map(variable => {
    const { page: legacyPage, visualAnchor, ...data } = variable;
    if (legacyPage !== undefined) expect(typeof legacyPage).toBe('string');
    if (visualAnchor !== undefined) expect(typeof visualAnchor).toBe('string');
    return {
      ...data,
      type: normalizeVariableInfoType(variable.type),
      ...(variable.format ? { format: normalizeVariableInfoFormat(variable.format) } : {})
    };
  });
  expectVeronaMessage(variableInfo21 || !start.variables ? start : { ...start, variables: normalized });
  if (process.env.SCHEMER_ARTIFACT) {
    const artifact = await fs.readFile(process.env.SCHEMER_ARTIFACT, 'utf8');
    await page.route('**/schemer-artifact.html', route => route.fulfill({
      contentType: 'text/html', body: artifact
    }));
  }
  const frameAttributes = opaque ? 'sandbox="allow-scripts"' : '';
  const src = process.env.SCHEMER_ARTIFACT ? '/schemer-artifact.html' : '/';
  const frameSource = process.env.SCHEMER_ARTIFACT ? '' : `src="${src}"`;
  await page.route('**/studio-host.html', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><body>
      <iframe title="Embedded Schemer" ${frameAttributes} ${frameSource} style="width:1100px;height:800px"></iframe>
      <script>
        ${process.env.SCHEMER_ARTIFACT ? `fetch('${src}').then(r => r.text()).then(html => {
          document.querySelector('iframe').srcdoc = html;
        });` : ''}
        window.loadedMappings = [];
        window.received = [];
        addEventListener('message', event => {
          const frame = document.querySelector('iframe');
          if (event.source !== frame.contentWindow) return;
          if (event.data.type === 'vosSchemeChangedNotification' && !('codingScheme' in event.data)) {
            window.loadedMappings.push(event.data);
            return;
          }
          window.received.push(event.data);
          if (event.data.type === 'vosReadyNotification') {
            frame.contentWindow.postMessage(${JSON.stringify(start)}, '*');
          }
        });
      </script>
    </body></html>`
  }));
  await page.goto('/studio-host.html');
  await expect.poll(() => page.evaluate(() => window.received
    .some(message => message.type === 'vosReadyNotification'))).toBe(true);
  return page.frameLocator('iframe[title="Embedded Schemer"]');
}

const makeCmcStart = type => {
  const rows = [1, 2, 3].map(index => ({
    ...CodingFactory.createCodingVariable(`old_row_${index}`),
    alias: `row_${index}`,
    manualInstruction: `Instructions for row ${index}`,
    codes: [{
      id: 1,
      type: 'FULL_CREDIT',
      score: index,
      ruleSets: [{ rules: [{ method: 'NUMERIC_MATCH', parameters: ['1'] }] }]
    }]
  }));
  return {
    ...makeStart([
      { ...makeVariable('anchor'), type: type === 'NO_VALUE' ? 'INTEGER' : 'integer' },
      { ...makeVariable('old_caption'), alias: 'cmc', type },
      ...rows.map(row => ({
        ...makeVariable(row.id), alias: row.alias, type: type === 'NO_VALUE' ? 'INTEGER' : 'integer'
      }))
    ]),
    codingSchemeType: 'iqb@3.5',
    codingScheme: JSON.stringify({
      version: '3.5',
      variableCodings: [CodingFactory.createCodingVariable('anchor'), ...rows, {
        ...CodingFactory.createCodingVariable('total'),
        sourceType: 'SUM_SCORE',
        deriveSources: rows.map(row => row.id)
      }]
    })
  };
};

test('derived CMC alias conflict: rename, cancel and reopen without reloading', async ({ page }) => {
  const current = makeDerivedConflictStart();
  const original = JSON.parse(current.codingScheme).variableCodings;
  const previous = {
    ...current,
    variables: original.slice(0, 5).map(row => ({ ...makeVariable(row.id), alias: row.alias, type: 'integer' }))
  };
  const frame = await loadEmbeddedSchemer(page, previous);
  await frame.locator('.var-list-entry').filter({ hasText: /^\s*01\s*$/ }).click();
  await frame.locator('var-coding .variable-details input').first().fill('Original CMC total');
  await expect.poll(() => page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').length)).toBeGreaterThan(0);
  const saved = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme);
  await frame.locator('body').evaluate(element => element.setAttribute('data-derived-instance', 'original'));
  await page.evaluate(message => {
    window.received = [];
    document.querySelector('iframe').contentWindow.postMessage(message, '*');
  }, { ...current, codingScheme: saved });
  await expect(frame.locator('body')).toHaveAttribute('data-derived-instance', 'original');
  const dialog = frame.getByRole('dialog');
  const alias = dialog.getByRole('textbox', { name: 'Neuer Alias für 01', exact: true });
  const apply = dialog.getByRole('button', { name: 'Änderungen übernehmen', exact: true });
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText('Der Alias kommt mehrfach vor.');
  await expect(apply).toBeDisabled();
  await alias.fill('bad.alias');
  await expect(dialog.getByRole('alert')).toContainText('nicht leer');
  await expect(apply).toBeDisabled();
  await alias.fill('01a');
  await expect(dialog.getByRole('alert')).toContainText('bereits vergeben');
  await alias.fill('old_01');
  await expect(apply).toBeEnabled();
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.received.filter(message => message.type === 'vosSchemeChangedNotification')))
    .toEqual([]);
  await frame.getByRole('button', { name: 'Konflikte prüfen', exact: true }).click();
  await expect(dialog).toHaveCount(1);
  await expect(alias).toHaveValue('01');
  await alias.fill('old_01');
  await apply.click();
  await expect(dialog).toHaveCount(0);
  const changes = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification'));
  expect(changes).toHaveLength(1);
  const persisted = JSON.parse(changes[0].codingScheme).variableCodings;
  expect(persisted.find(coding => coding.id === 'derived_01')).toEqual({
    ...JSON.parse(saved).variableCodings.find(coding => coding.id === 'derived_01'), alias: 'old_01'
  });
  expect(persisted.filter(coding => coding.id.startsWith('old_row_'))).toEqual(original.slice(0, 5));
  expect(persisted.find(coding => coding.id === 'new_mc').codes).toEqual([]);
  await expect(frame.locator('body')).toHaveAttribute('data-derived-instance', 'original');
  const reopened = await loadEmbeddedSchemer(page, { ...current, codingScheme: changes[0].codingScheme });
  await expect(reopened.getByRole('dialog')).toHaveCount(0);
  await reopened.locator('.var-list-entry').filter({ hasText: /^\s*old_01\s*$/ }).click();
  await expect(reopened.locator('single-code input[type="number"]').last()).toHaveValue('3');
});

test('derived conflict deletion needs confirmation and preserves all original source codings', async ({ page }) => {
  const start = makeDerivedConflictStart();
  const original = JSON.parse(start.codingScheme).variableCodings;
  const frame = await loadEmbeddedSchemer(page, start);
  const dialog = frame.getByRole('dialog');
  const apply = dialog.getByRole('button', { name: 'Änderungen übernehmen', exact: true });
  await dialog.getByRole('button', { name: 'Ableitung zum Löschen vormerken', exact: true }).click();
  await expect(apply).toBeDisabled();
  await dialog.getByRole('checkbox', {
    name: 'Vorgemerkte Ableitungen einschließlich ihrer Kodierung löschen'
  }).check();
  await expect(apply).toBeEnabled();
  await dialog.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await dialog.getByRole('button', { name: 'Ableitung zum Löschen vormerken', exact: true }).click();
  await expect(apply).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await apply.click();
  await expect(dialog).toHaveCount(0);
  const changes = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification'));
  expect(changes).toHaveLength(1);
  const persisted = JSON.parse(changes[0].codingScheme).variableCodings;
  expect(persisted.some(coding => coding.id === 'derived_01')).toBe(false);
  expect(persisted.filter(coding => coding.id.startsWith('old_row_'))).toEqual(original.slice(0, 5));
  expect(persisted.find(coding => coding.id === 'new_mc').codes).toEqual([]);
});

['SOLVER', 'SUM_SCORE'].forEach(sourceType => {
  test(`derived conflict repair preserves alias-based ${sourceType} sources after reopening`, async ({ page }) => {
    const start = makeDerivedConflictStart();
    const scheme = JSON.parse(start.codingScheme);
    scheme.variableCodings.push({
      ...CodingFactory.createCodingVariable('dependent'),
      alias: 'dependent',
      sourceType,
      deriveSources: ['01'],
      // SOLVER references are serialized literally in Verona messages.
      // eslint-disable-next-line no-template-curly-in-string
      sourceParameters: { processing: [], solverExpression: '${01} + 1' }
    });
    start.codingScheme = JSON.stringify(scheme);
    const frame = await loadEmbeddedSchemer(page, start);
    const dialog = frame.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Ableitung zum Löschen vormerken', exact: true }).click();
    await dialog.getByRole('checkbox').check();
    await expect(dialog.getByRole('alert')).toContainText('dependent');
    await expect(dialog.getByRole('button', { name: 'Änderungen übernehmen', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Rückgängig', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Neuer Alias für 01', exact: true }).fill('old_01');
    await dialog.getByRole('button', { name: 'Änderungen übernehmen', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const changes = await page.evaluate(() => window.received
      .filter(message => message.type === 'vosSchemeChangedNotification'));
    expect(changes).toHaveLength(1);
    const persisted = JSON.parse(changes[0].codingScheme).variableCodings;
    const expectedDependent = {
      // eslint-disable-next-line no-template-curly-in-string
      ...scheme.variableCodings.at(-1),
      deriveSources: ['derived_01'],
      sourceParameters: {
        processing: [],
        // eslint-disable-next-line no-template-curly-in-string
        solverExpression: sourceType === 'SOLVER' ? '${old_01} + 1' : '${01} + 1'
      }
    };
    expect(persisted.find(coding => coding.id === 'dependent')).toEqual(expectedDependent);
    const reopened = await loadEmbeddedSchemer(page, { ...start, codingScheme: changes[0].codingScheme });
    await expect(reopened.getByRole('dialog')).toHaveCount(0);
    await reopened.locator('.var-list-entry').filter({ hasText: /^\s*dependent\s*$/ }).click();
    await expect(reopened.getByText('Kodierung reparieren')).toHaveCount(0);
    await reopened.locator('var-coding .variable-details input').first().fill('Still uses original aggregate');
    await expect.poll(() => page.evaluate(() => window.received
      .filter(message => message.type === 'vosSchemeChangedNotification').length)).toBeGreaterThan(0);
    const saved = await page.evaluate(() => window.received
      .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme);
    const roundTrip = JSON.parse(saved).variableCodings;
    const dependent = roundTrip.find(coding => coding.id === 'dependent');
    expect(dependent).toEqual({ ...expectedDependent, label: 'Still uses original aggregate' });
    expect(CodingSchemeFactory.deriveValue(roundTrip, dependent, [
      {
        id: 'derived_01', value: 5, code: 1, score: 3, status: 'CODING_COMPLETE'
      },
      {
        id: 'new_mc', value: 100, code: 1, score: 99, status: 'CODING_COMPLETE'
      }
    ])).toEqual(expect.objectContaining({ value: sourceType === 'SOLVER' ? 6 : 3, status: 'VALUE_CHANGED' }));
  });
});

test('derived conflict repair continues with orphan recovery before emitting the scheme', async ({ page }) => {
  const start = makeDerivedConflictStart();
  const scheme = JSON.parse(start.codingScheme);
  const orphan = JSON.parse(makeOrphanStart().codingScheme).variableCodings[0];
  scheme.variableCodings.push({ ...orphan, alias: '02' });
  start.variables.push({ ...makeVariable('new_radio_02'), alias: '02' });
  start.codingScheme = JSON.stringify(scheme);
  const frame = await loadEmbeddedSchemer(page, start);
  await frame.getByRole('textbox', { name: 'Neuer Alias für 01', exact: true }).fill('old_01');
  await frame.getByRole('button', { name: 'Änderungen übernehmen', exact: true }).click();
  await expect(frame.getByRole('dialog')).toContainText('Alte Kodierung übernehmen?');
  expect(await page.evaluate(() => window.received.filter(message => message.type === 'vosSchemeChangedNotification')))
    .toEqual([]);
  await frame.getByRole('button', { name: 'Kodierung übernehmen', exact: true }).click();
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  const changes = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification'));
  expect(changes).toHaveLength(1);
  const persisted = JSON.parse(changes[0].codingScheme).variableCodings;
  expect(persisted.find(coding => coding.id === 'derived_01').alias).toBe('old_01');
  expect(persisted.find(coding => coding.id === 'new_radio_02').codes).toEqual(orphan.codes);
});

test('derived conflict edits cannot survive a host task or permission change', async ({ page }) => {
  const start = makeDerivedConflictStart();
  const frame = await loadEmbeddedSchemer(page, start);
  await frame.getByRole('textbox', { name: 'Neuer Alias für 01', exact: true }).fill('old_01');
  await page.evaluate(message => {
    window.received = [];
    document.querySelector('iframe').contentWindow.postMessage(message, '*');
  }, { ...start, schemerConfig: { ...start.schemerConfig, role: 'guest' } });
  await expect(frame.getByRole('dialog')).toHaveCount(1);
  await expect(frame.getByRole('textbox', { name: 'Neuer Alias für 01', exact: true })).toBeDisabled();
  await expect(frame.getByRole('textbox', { name: 'Neuer Alias für 01', exact: true })).toHaveValue('01');
  await expect(frame.getByRole('button', { name: 'Änderungen übernehmen', exact: true })).toBeDisabled();
  await page.evaluate(message => document.querySelector('iframe').contentWindow.postMessage(message, '*'), {
    ...makeStart([makeVariable('next_task')]), sessionId: 'next-task'
  });
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  await expect(frame.locator('.var-list-entry')).toHaveText(['next_task']);
  expect(await page.evaluate(() => window.received.filter(message => message.type === 'vosSchemeChangedNotification')))
    .toEqual([]);
});

['no-value', 'NO_VALUE'].forEach(type => {
  [false, true].forEach(cancel => {
    test(`CMC recreation without iframe reload: ${type}, cancel=${cancel}`, async ({ page }) => {
      const start = makeCmcStart(type);
      const frame = await loadEmbeddedSchemer(page, start, { variableInfo21: type === 'NO_VALUE' });
      await expect(frame.locator('.var-list-entry')).toHaveCount(5);
      await frame.locator('body').evaluate(element => element.setAttribute('data-cmc-instance', 'original'));
      await frame.locator('var-coding .variable-details input').first().fill('Persist the initialized CMC');
      await expect.poll(() => page.evaluate(() => window.received
        .filter(message => message.type === 'vosSchemeChangedNotification').length)).toBeGreaterThan(0);
      const saved = await page.evaluate(() => window.received
        .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme);
      const recreated = {
        ...start,
        codingScheme: saved,
        variables: start.variables.map(variable => ({ ...variable, id: variable.id.replace(/^old_/, 'new_') }))
      };
      await page.evaluate(message => {
        window.received = [];
        document.querySelector('iframe').contentWindow.postMessage(message, '*');
      }, recreated);
      await expect(frame.locator('body')).toHaveAttribute('data-cmc-instance', 'original');
      const dialog = frame.getByRole('dialog');
      const transfer = frame.getByRole('button', { name: 'Kodierung übernehmen', exact: true });
      const restart = frame.getByRole('button', { name: 'Neu beginnen und alte Kodierung löschen', exact: true });
      const changes = () => page.evaluate(() => window.received
        .filter(message => message.type === 'vosSchemeChangedNotification'));
      await expect(dialog).toHaveCount(1);
      await expect(dialog).toContainText('Konflikt 1 von 3');
      await expect(dialog).toContainText('Instructions for row 1');
      await transfer.click();
      await expect(dialog).toContainText('Konflikt 2 von 3');
      expect(await changes()).toEqual([]);
      await restart.click();
      await expect(dialog).toContainText('Konflikt 3 von 3');
      expect(await changes()).toEqual([]);
      if (cancel) {
        await frame.getByRole('button', { name: 'Abbrechen', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        expect(await changes()).toEqual([]);
        await frame.getByRole('button', { name: 'Konflikte prüfen', exact: true }).click();
        await expect(dialog).toContainText('Konflikt 1 von 3');
        await expect(dialog).toContainText('Instructions for row 1');
        await transfer.click();
        await restart.click();
        await expect(dialog).toContainText('Konflikt 3 von 3');
      }
      await transfer.click();
      await expect(dialog).toHaveCount(0);
      const notifications = await changes();
      expect(notifications).toHaveLength(1);
      const persisted = JSON.parse(notifications[0].codingScheme).variableCodings;
      expect(persisted.find(coding => coding.id === 'new_row_1').codes[0].score).toBe(1);
      expect(persisted.find(coding => coding.id === 'new_row_2').codes).toEqual([]);
      expect(persisted.find(coding => coding.id === 'new_row_3').codes[0].score).toBe(3);
      expect(persisted.find(coding => coding.id === 'new_caption').sourceType).toBe('BASE_NO_VALUE');
      expect(persisted.find(coding => coding.id === 'total').deriveSources)
        .toEqual(['new_row_1', 'old_row_2', 'new_row_3']);
      expect(persisted.map(coding => coding.id)).not.toContain('old_caption');
      await page.evaluate(message => {
        document.querySelector('iframe').contentWindow.postMessage(message, '*');
      }, { ...recreated, codingScheme: notifications[0].codingScheme });
      await expect(frame.getByRole('dialog')).toHaveCount(0);
      await expect(frame.locator('body')).toHaveAttribute('data-cmc-instance', 'original');
      await frame.locator('.var-list-entry').filter({ hasText: 'total' }).click();
      await expect(frame.locator('.missing-source-notice')).toContainText('old_row_2');
      const reopened = await loadEmbeddedSchemer(page, {
        ...recreated, codingScheme: notifications[0].codingScheme
      }, { variableInfo21: type === 'NO_VALUE' });
      await expect(reopened.getByRole('dialog')).toHaveCount(0);
      await reopened.locator('.var-list-entry').filter({ hasText: 'total' }).click();
      await expect(reopened.locator('.missing-source-notice')).toContainText('old_row_2');
    });
  });
});

test('Studio CMC fixture has identical mixed recovery with a reused iframe and a fresh load', async ({ page }) => {
  const current = process.env.STUDIO_CMC_START_FILE
    ? JSON.parse(await fs.readFile(process.env.STUDIO_CMC_START_FILE, 'utf8'))
    : makeCmcStart('no-value');
  const original = JSON.parse(current.codingScheme).variableCodings;
  const total = original.find(coding => coding.sourceType === 'SUM_SCORE');
  const oldRows = total.deriveSources.map(id => original.find(coding => coding.id === id));
  expect(oldRows).toHaveLength(3);
  if (!process.env.STUDIO_CMC_START_FILE) {
    current.variables = current.variables.map(variable => ({
      ...variable, id: variable.id.replace(/^old_/, 'new_')
    }));
  }
  const newRows = oldRows.map(old => current.variables.find(variable => variable.alias === old.alias));
  expect(newRows.every(variable => variable)).toBe(true);
  const hostBefore = JSON.stringify(current.variables);
  const previous = {
    ...current,
    variables: current.variables.map(variable => ({
      ...variable,
      id: oldRows.find(row => row.alias === variable.alias)?.id
        || (normalizeVariableInfoType(variable.type) === 'NO_VALUE' ? `previous_${variable.id}` : variable.id)
    }))
  };
  const frame = await loadEmbeddedSchemer(page, previous, { compatibleVariableInfo: true });
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  await frame.locator('.var-list-entry').filter({ hasText: total.alias }).click();
  await frame.locator('var-coding .variable-details input').first().fill('Local CMC initialization');
  await expect.poll(() => page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').length)).toBeGreaterThan(0);
  const saved = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme);
  const recreated = { ...current, codingScheme: saved };
  await frame.locator('body').evaluate(element => element.setAttribute('data-cmc-instance', 'original'));
  await page.evaluate(message => {
    window.received = [];
    document.querySelector('iframe').contentWindow.postMessage(message, '*');
  }, recreated);

  const decide = async currentFrame => {
    const dialog = currentFrame.getByRole('dialog');
    await expect(dialog).toHaveCount(1);
    for (const [index, row] of newRows.entries()) {
      await expect(dialog).toContainText(`Konflikt ${index + 1} von 3`);
      await expect(dialog).toContainText(row.alias);
      const name = index === 1 ? 'Neu beginnen und alte Kodierung löschen' : 'Kodierung übernehmen';
      await currentFrame.getByRole('button', { name, exact: true }).click();
      if (index < 2) {
        expect(await page.evaluate(() => window.received
          .filter(message => message.type === 'vosSchemeChangedNotification'))).toEqual([]);
      }
    }
    await expect(dialog).toHaveCount(0);
    const changes = await page.evaluate(() => window.received
      .filter(message => message.type === 'vosSchemeChangedNotification'));
    expect(changes).toHaveLength(1);
    return JSON.parse(changes[0].codingScheme).variableCodings;
  };
  const warm = await decide(frame);
  await expect(frame.locator('body')).toHaveAttribute('data-cmc-instance', 'original');
  const expectedSources = [newRows[0].id, oldRows[1].id, newRows[2].id];
  expect(warm.find(coding => coding.id === total.id).deriveSources).toEqual(expectedSources);
  expect(warm.find(coding => coding.id === newRows[0].id).codes).toEqual(oldRows[0].codes);
  expect(warm.find(coding => coding.id === newRows[1].id).codes).toEqual([]);
  expect(warm.find(coding => coding.id === newRows[2].id).codes).toEqual(oldRows[2].codes);
  current.variables.filter(variable => normalizeVariableInfoType(variable.type) === 'NO_VALUE').forEach(variable => {
    expect(warm.find(coding => coding.id === variable.id).sourceType).toBe('BASE_NO_VALUE');
  });
  const cold = await loadEmbeddedSchemer(page, recreated, { compatibleVariableInfo: true });
  expect(await decide(cold)).toEqual(warm);
  expect(JSON.stringify(current.variables)).toBe(hostBefore);
});

['no-value', 'NO_VALUE'].forEach(type => {
  const protectedCase = `protected ${type} text requires an explicit decision and cancels atomically`;
  test(protectedCase, async ({ page }) => {
    const start = makeOrphanStart();
    start.variables.unshift({ ...makeVariable('new_text'), alias: 'text_1', type });
    if (type === 'NO_VALUE') start.variables[1].type = 'NUMBER';
    const scheme = JSON.parse(start.codingScheme);
    scheme.variableCodings.unshift({
      ...CodingFactory.createBaseCodingVariable('old_text', 'BASE_NO_VALUE'),
      alias: 'text_1',
      manualInstruction: '<p>Keep the old text instructions until explicitly discarded</p>'
    });
    start.codingScheme = JSON.stringify(scheme);
    const frame = await loadEmbeddedSchemer(page, start, { variableInfo21: type === 'NO_VALUE' });
    const dialog = frame.getByRole('dialog');
    const restart = frame.getByRole('button', { name: 'Neu beginnen und alte Kodierung löschen', exact: true });
    const transfer = frame.getByRole('button', { name: 'Kodierung übernehmen', exact: true });
    await expect(dialog).toContainText('Konflikt 1 von 2');
    await expect(dialog).toContainText('Keep the old text instructions');
    await expect(transfer).toBeDisabled();
    await restart.click();
    await expect(dialog).toContainText('Konflikt 2 von 2');
    expect(await page.evaluate(() => window.received
      .filter(message => message.type === 'vosSchemeChangedNotification'))).toEqual([]);
    await frame.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await frame.getByRole('button', { name: 'Konflikte prüfen', exact: true }).click();
    await expect(dialog).toContainText('Konflikt 1 von 2');
    await expect(dialog).toContainText('Keep the old text instructions');
    await expect(transfer).toBeDisabled();
    await restart.click();
    await transfer.click();
    await expect(dialog).toHaveCount(0);
    const changes = await page.evaluate(() => window.received
      .filter(message => message.type === 'vosSchemeChangedNotification'));
    expect(changes).toHaveLength(1);
    const persisted = JSON.parse(changes[0].codingScheme).variableCodings;
    expect(persisted.find(coding => coding.id === 'new_text')).toEqual(expect.objectContaining({
      sourceType: 'BASE_NO_VALUE', codes: [], manualInstruction: ''
    }));
    expect(persisted.find(coding => coding.id === 'current').codes).toEqual(scheme.variableCodings[1].codes);
    expect(persisted.map(coding => coding.id)).not.toContain('old_text');
  });

  ['TRANSFER', 'START_EMPTY', 'CANCEL'].forEach(decision => {
    test(`MC text/radio recreation with ${type}: ${decision} survives Verona save and reopen`, async ({ page }) => {
      const start = makeOrphanStart();
      start.codingScheme = start.codingScheme.replaceAll('old-radio', 'old_radio');
      const responseType = type === 'NO_VALUE' ? 'INTEGER' : 'integer';
      start.variables = [
        { ...makeVariable('old_text'), alias: 'text_1', type },
        { ...makeVariable('old_radio'), alias: '01', type: responseType }
      ];
      // First initialize the real app: its Verona start handler creates the text schema entry.
      const frame = await loadEmbeddedSchemer(page, start, { variableInfo21: type === 'NO_VALUE' });
      await expect(frame.getByRole('dialog')).toHaveCount(0);
      await frame.locator('.var-list-entry').filter({ hasText: '01' }).click();
      await frame.locator('var-coding .variable-details input').first().fill('Original MC coding');
      await expect.poll(() => page.evaluate(() => window.received
        .filter(message => message.type === 'vosSchemeChangedNotification').at(-1)?.codingScheme)).toBeTruthy();
      const saved = await page.evaluate(() => window.received
        .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme);
      const oldCodings = JSON.parse(saved).variableCodings;
      expect(oldCodings.find(coding => coding.id === 'old_text')).toEqual(expect.objectContaining({
        sourceType: 'BASE_NO_VALUE', codeModel: 'RULES_ONLY', alias: 'text_1', codes: []
      }));
      const recreated = {
        ...start,
        codingScheme: saved,
        variables: start.variables.map(variable => ({
          ...variable, id: variable.id === 'old_text' ? 'new_text' : 'new_radio'
        }))
      };
      const recovery = await loadEmbeddedSchemer(page, recreated, { variableInfo21: type === 'NO_VALUE' });
      const dialog = recovery.getByRole('dialog');
      await expect(dialog).toContainText('Konflikt 1 von 1');
      await expect(dialog).toContainText('Original instructions');
      await expect(dialog).not.toContainText('old_text');
      const transfer = recovery.getByRole('button', { name: 'Kodierung übernehmen', exact: true });
      if (decision === 'CANCEL') {
        await recovery.getByRole('button', { name: 'Abbrechen', exact: true }).click();
        expect(await page.evaluate(() => window.received
          .filter(message => message.type === 'vosSchemeChangedNotification'))).toEqual([]);
        await recovery.getByRole('button', { name: 'Konflikte prüfen', exact: true }).click();
        await expect(dialog).toContainText('Original instructions');
      }
      const effectiveDecision = decision === 'CANCEL' ? 'TRANSFER' : decision;
      if (effectiveDecision === 'TRANSFER') await transfer.click();
      else await recovery.getByRole('button', { name: 'Neu beginnen und alte Kodierung löschen', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const changes = await page.evaluate(() => window.received
        .filter(message => message.type === 'vosSchemeChangedNotification'));
      expect(changes).toHaveLength(1);
      const persisted = JSON.parse(changes[0].codingScheme).variableCodings;
      expect(persisted.map(coding => coding.id).sort()).toEqual(['derived', 'new_radio', 'new_text']);
      expect(persisted.find(coding => coding.id === 'new_text')).toEqual(expect.objectContaining({
        sourceType: 'BASE_NO_VALUE', codeModel: 'RULES_ONLY', alias: 'text_1', codes: []
      }));
      expect(persisted.find(coding => coding.id === 'new_radio')).toEqual(expect.objectContaining({
        sourceType: 'BASE',
        alias: '01',
        codes: effectiveDecision === 'TRANSFER' ? oldCodings.find(coding => coding.id === 'old_radio').codes : []
      }));
      const reopened = await loadEmbeddedSchemer(page, {
        ...recreated, codingScheme: changes[0].codingScheme
      }, { variableInfo21: type === 'NO_VALUE' });
      await expect(reopened.getByRole('dialog')).toHaveCount(0);
      await expect(reopened.locator('.var-list-entry')).toHaveText(['01', 'sum']);
      await reopened.locator('.var-list-entry').filter({ hasText: 'sum' }).click();
      await expect(reopened.locator('.missing-source-notice')).toHaveCount(effectiveDecision === 'TRANSFER' ? 0 : 1);
      expect(recreated.variables).toEqual([
        { ...makeVariable('new_text'), alias: 'text_1', type },
        { ...makeVariable('new_radio'), alias: '01', type: responseType }
      ]);
    });
  });
});

[false, true].forEach(current => {
  const version = current ? '2.1 minimal' : '1.x';
  test(`VariableInfo ${version} preserves states and generates usable codings`, async ({ page }) => {
    const input = [
      { id: 'state', type: 'NO_VALUE' },
      { id: 'answer', type: 'STRING' },
      { id: 'count', type: 'INTEGER' },
      { id: 'geo', type: 'NUMBER', format: 'GGB_VARIABLE' },
      { id: 'table', type: 'JSON', format: 'MATH_TABLE' },
      { id: 'element', type: 'STRING', format: 'CHEM_ELEMENT_SYMBOLS' },
      { id: 'molecule', type: 'JSON', format: 'CHEM_MOLECULE' }
    ];
    const variables = current ? input : input.map(variable => ({
      ...makeVariable(variable.id),
      type: variable.type.toLowerCase().replace(/_/g, '-'),
      format: (variable.format || '').toLowerCase().replace(/_/g, '-')
    }));
    const start = makeStart(variables);
    // The lowercase chemistry spellings are compatibility extensions outside the 1.3 schema.
    if (!current) {
      variables.filter(v => !v.format.startsWith('chem-')).forEach(v => expect(validateLegacy(v)).toBe(true));
    }
    const frame = await loadEmbeddedSchemer(page, current ? start : makeStart([]), { variableInfo21: current });
    if (!current) {
      await page.evaluate(message => {
        document.querySelector('iframe').contentWindow.postMessage(message, '*');
      }, start);
    }
    await expect(frame.locator('.var-list-entry')).toHaveText([
      'answer', 'count', 'element', 'geo', 'molecule', 'table'
    ]);
    const scenarios = [
      { id: 'answer', expected: 'correct', response: 'correct' },
      { id: 'count', expected: '2', response: 2 },
      { id: 'geo', expected: '2', response: 'A = 2' },
      { id: 'table', expected: '3', response: JSON.stringify([{ rowType: 'result', cells: [{ value: '3' }] }]) },
      { id: 'element', expected: 'H', response: 'H' }
    ];
    for (const scenario of scenarios) {
      await frame.locator('.var-list-entry').getByText(scenario.id, { exact: true }).click();
      await frame.getByRole('button', {
        description: 'Variableninformation / Kodierung generieren', exact: true
      }).click();
      const dialog = frame.getByRole('dialog');
      await expect(dialog).not.toContainText('unbekannt');
      if (['answer', 'element'].includes(scenario.id)) {
        await dialog.locator('textarea').fill(scenario.expected);
      } else {
        await dialog.getByRole('textbox').first().fill(scenario.expected);
      }
      await dialog.getByRole('button', { name: 'Generiere Kodierung', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => page.evaluate(id => {
        const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
        return changed && JSON.parse(changed.codingScheme).variableCodings
          .find(variable => variable.id === id)?.codes?.length;
      }, scenario.id)).toBeGreaterThan(0);
      const scheme = await page.evaluate(() => JSON.parse(window.received
        .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme));
      expect(scheme.variableCodings.find(variable => variable.id === 'state').sourceType).toBe('BASE_NO_VALUE');
      const coding = scheme.variableCodings.find(variable => variable.id === scenario.id);
      expect(CodingFactory.code({ id: scenario.id, value: scenario.response, status: 'VALUE_CHANGED' }, coding).code)
        .toBe(coding.codes.find(code => code.type === 'FULL_CREDIT').id);
    }
    await frame.locator('.var-list-entry').getByText('molecule', { exact: true }).click();
    await frame.getByRole('button', {
      description: 'Variableninformation / Kodierung generieren', exact: true
    }).click();
    await expect(frame.getByRole('dialog')).toContainText('Molekül mit Bild (JSON)');
    await expect(frame.getByRole('dialog')).not.toContainText('unbekannt');
    await frame.getByRole('dialog').getByRole('button', { name: 'Schließen', exact: true }).click();
  });
});

test('Verona 4.0 metadata and edited schemes follow the published message contract', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page, studioStart);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  const ready = await page.evaluate(() => window.received.find(message => message.type === 'vosReadyNotification'));
  expectVeronaMessage(ready);
  const metadata = JSON.parse(ready.metadata);
  if (process.env.SCHEMER_ARTIFACT) {
    expect(validateMetadata(metadata), JSON.stringify(validateMetadata.errors)).toBe(true);
    expect(metadata.type).toBe('SCHEMER');
  }
  const wrapper = await fs.readFile('projects/schemer/src/html_wrapper/index.html', 'utf8');
  const advertised = JSON.parse(wrapper.match(/<script[^>]*id="meta_data"[^>]*>([\s\S]*?)<\/script>/)[1]);
  expect(advertised.specVersion).toBe('4.0');
  expect(advertised.metadataVersion).toBe('3.1');
  if (process.env.SCHEMER_ARTIFACT) expect(metadata).toEqual({ ...advertised, version: metadata.version });

  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('Verona contract edit');
  await label.press('Tab');
  await expect.poll(() => page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1)?.codingScheme))
    .toContain('Verona contract edit');
  const changed = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1));
  expectVeronaMessage(changed);
  expect(changed.sessionId).toBe('embedded-regression');
  expect(changed.derivedVariables).toEqual([]);
  expect(changed.sharedParameters).toBeUndefined();
  expect(changed.dependenciesToCode).toBeUndefined();
  expect(changed.codingSchemeType).toBe('iqb@3.6');
  expect(JSON.parse(changed.codingScheme).version).toBe('3.6');
});

test('packed srcdoc exchanges API 4 messages from an opaque origin', async ({ page }) => {
  test.skip(!process.env.SCHEMER_ARTIFACT, 'Requires the standalone HTML');
  const start = { ...studioStart, variables: [{ id: 'answer', type: 'STRING' }] };
  const frame = await loadEmbeddedSchemer(page, start, { variableInfo21: true, opaque: true });
  await expect(frame.locator('.var-list-entry')).toHaveCount(1);
  expect(await frame.locator('body').evaluate(() => window.origin)).toBe('null');
  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('Opaque host edit');
  await label.press('Tab');
  await expect.poll(() => page.evaluate(() => window.received
    .findLast(m => m.type === 'vosSchemeChangedNotification')?.codingScheme)).toContain('Opaque host edit');
  const changed = await page.evaluate(() => window.received.at(-1));
  expectVeronaMessage(changed);
  expect(changed.sessionId).toBe(start.sessionId);
});

test('a minimal Verona start can be followed by a Studio update', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page, { type: 'vosStartCommand', sessionId: 'minimal-host' });
  await expect(frame.getByText('Es sind keine Basis-Variablen definiert.', { exact: false })).toBeVisible();
  const update = { ...makeStart([makeVariable('later_variable')]), sessionId: 'minimal-host' };
  await page.evaluate(message => document.querySelector('iframe').contentWindow.postMessage(message, '*'), update);
  await expect(frame.locator('.var-list-entry')).toHaveText(['later_variable']);
  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('Loaded after minimal start');
  await label.press('Tab');
  await expect.poll(() => page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1)?.codingScheme))
    .toContain('Loaded after minimal start');
  const changed = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1));
  expectVeronaMessage(changed);
  expect(changed.sessionId).toBe('minimal-host');
});

test('invalid start sessions cannot replace a loaded Studio scheme', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await page.evaluate(message => {
    const target = document.querySelector('iframe').contentWindow;
    target.postMessage({ ...message, sessionId: '' }, '*');
    target.postMessage({ ...message, sessionId: null }, '*');
    const withoutSession = { ...message };
    delete withoutSession.sessionId;
    target.postMessage(withoutSession, '*');
  }, makeStart([makeVariable('invalid_replacement')]));
  await frame.locator('app-root').evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  await expect(frame.locator('.var-list-entry')).toHaveText(['response_1', 'response_2']);
});

test('host updates replace mappings without saving on source removal or empty starts', async ({ page }) => {
  const variables = [makeVariable('a'), makeVariable('b'), { ...makeVariable('state'), type: 'no-value' }];
  const sum = (id, ...deriveSources) => ({
    ...CodingFactory.createCodingVariable(id), sourceType: 'SUM_SCORE', deriveSources
  });
  const start = {
    ...makeStart(variables),
    codingSchemeType: 'iqb@3.5',
    codingScheme: JSON.stringify({
      version: '3.5',
      variableCodings: [
        CodingFactory.createCodingVariable('a'), CodingFactory.createCodingVariable('b'),
        { ...CodingFactory.createCodingVariable('state'), sourceType: 'BASE_NO_VALUE' },
        sum('part', 'b', 'a'), sum('total', 'part', 'b', 'state'), sum('stateOnly', 'state'),
        sum('missing', 'a', 'gone'), sum('child', 'missing'), sum('x', 'y', 'z'), sum('y', 'x'), sum('z', 'y')
      ]
    })
  };
  await loadEmbeddedSchemer(page, start);
  const stateOnly = { id: 'stateOnly', basedOn: [] };
  const complete = [{ id: 'part', basedOn: ['b', 'a'] }, { id: 'total', basedOn: ['b', 'a'] }, stateOnly];
  const steps = [
    [start, complete],
    [{ ...start, variables: variables.slice(1) }, [stateOnly]],
    [start, complete],
    [{ ...start, codingScheme: JSON.stringify({ version: '3.5', variableCodings: [] }) }, []],
    [start, complete],
    [{ type: 'vosStartCommand', sessionId: 'next' }, []]
  ];
  for (const [index, [command, expected]] of steps.entries()) {
    if (index) {
      await page.evaluate(m => document.querySelector('iframe').contentWindow.postMessage(m, '*'), command);
    }
    await expect.poll(() => page.evaluate(() => window.loadedMappings.length)).toBe(index + 1);
    const message = await page.evaluate(() => window.loadedMappings.at(-1));
    expectVeronaMessage(message);
    expect(message.sessionId).toBe(command.sessionId);
    expect(message.derivedVariables).toEqual(expected);
    expect(message.codingSchemeType).toBeUndefined();
  }
  expect(await page.evaluate(() => window.received.filter(m => m.type === 'vosSchemeChangedNotification'))).toEqual([]);
});

async function editLabelAndReopen(page, frame, start, expected) {
  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('Label only');
  await label.press('Tab');
  await expect.poll(() => page.evaluate(() => window.received.at(-1)?.codingScheme)).toContain('Label only');
  const { codingScheme, codingSchemeType, derivedVariables } = await page.evaluate(() => window.received.at(-1));
  expect(derivedVariables).toEqual(expected);
  await loadEmbeddedSchemer(page, { ...start, codingScheme, codingSchemeType });
  await expect.poll(() => page.evaluate(() => window.loadedMappings.at(-1)?.derivedVariables)).toEqual(expected);
  return JSON.parse(codingScheme).variableCodings;
}

test('activating a state updates its dependent mapping immediately and on later edits', async ({ page }) => {
  const start = makeStart([makeVariable('other'), { ...makeVariable('a'), type: 'no-value' }]);
  start.codingScheme = JSON.stringify({
    version: '3.4',
    variableCodings: [
      CodingFactory.createBaseCodingVariable('a', 'BASE_NO_VALUE'),
      { ...CodingFactory.createCodingVariable('d'), sourceType: 'COPY_VALUE', deriveSources: ['a'] }
    ]
  });
  const frame = await loadEmbeddedSchemer(page, start);
  const mapping = [{ id: 'd', basedOn: ['a'] }];
  await expect.poll(() => page.evaluate(() => window.loadedMappings.at(-1)?.derivedVariables))
    .toEqual([{ id: 'd', basedOn: [] }]);
  await frame.locator('mat-icon').filter({ hasText: 'menu' }).first().click();
  await frame.getByText('Aktiviere Basisvariable ohne Wert').click();
  await frame.locator('mat-list-option').click();
  await frame.getByRole('button', { name: 'Aktivieren', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.received.at(-1)?.derivedVariables)).toEqual(mapping);
  const saved = await editLabelAndReopen(page, frame, start, mapping);
  expect(saved.find(c => c.id === 'a').sourceType).toBe('BASE');
});

for (const [scenario, alias, expected] of [
  ['swapped host aliases', 'right', [{ id: 'd', basedOn: ['a'] }]],
  ['ambiguous stored aliases', 'left', []]
]) {
  test(`${scenario} preserve source identity through label edits and reopening`, async ({ page }) => {
    const start = makeStart([{ ...makeVariable('a'), alias: 'right' }, { ...makeVariable('b'), alias: 'left' }]);
    start.codingScheme = JSON.stringify({
      version: '3.4',
      variableCodings: [
        { ...CodingFactory.createCodingVariable('a'), alias: 'left' },
        { ...CodingFactory.createCodingVariable('b'), alias },
        { ...CodingFactory.createCodingVariable('d'), sourceType: 'COPY_VALUE', deriveSources: ['left'] }
      ]
    });
    const frame = await loadEmbeddedSchemer(page, start);
    await expect.poll(() => page.evaluate(() => window.loadedMappings.at(-1)?.derivedVariables)).toEqual(expected);
    const saved = await editLabelAndReopen(page, frame, start, expected);
    expect(saved.find(c => c.id === 'd').deriveSources).toEqual([expected.length ? 'a' : 'left']);
  });
}

test('swapped host aliases preserve SOLVER operands through a label edit and reopening', async ({ page }) => {
  const start = makeStart([{ ...makeVariable('a'), alias: 'right' }, { ...makeVariable('b'), alias: 'left' }]);
  start.codingScheme = JSON.stringify({
    version: '3.4',
    variableCodings: [
      { ...CodingFactory.createCodingVariable('a'), alias: 'left' },
      { ...CodingFactory.createCodingVariable('b'), alias: 'right' },
      {
        ...CodingFactory.createCodingVariable('difference'),
        sourceType: 'SOLVER',
        deriveSources: ['a', 'b'],
        // eslint-disable-next-line no-template-curly-in-string
        sourceParameters: { processing: [], solverExpression: '${left} - ${right}' }
      }
    ]
  });
  const frame = await loadEmbeddedSchemer(page, start);
  const mapping = [{ id: 'difference', basedOn: ['a', 'b'] }];
  await expect.poll(() => page.evaluate(() => window.loadedMappings.at(-1)?.derivedVariables)).toEqual(mapping);
  expect(await page.evaluate(() => window.received.some(m => m.codingScheme))).toBe(false);
  const saved = await editLabelAndReopen(page, frame, start, mapping);
  const difference = saved.find(c => c.id === 'difference');
  expect(CodingSchemeFactory.deriveValue(saved, difference, [
    { id: 'a', value: 10, status: 'VALUE_CHANGED' },
    { id: 'b', value: 2, status: 'VALUE_CHANGED' }
  ])).toMatchObject({ value: 8, status: 'VALUE_CHANGED' });
  // eslint-disable-next-line no-template-curly-in-string
  await expect(frame.locator('var-coding')).toContainText('${right} - ${left}');
});

test('malformed imported sources do not block editing or pollute independent mappings', async ({ page }) => {
  const start = makeStart([makeVariable('a')]);
  const copy = (id, deriveSources) => ({
    ...CodingFactory.createCodingVariable(id), sourceType: 'COPY_VALUE', deriveSources
  });
  start.codingScheme = JSON.stringify({
    version: '3.5',
    variableCodings: [
      CodingFactory.createCodingVariable('a'), copy('bad', {}), copy('child', ['bad']), copy('ok', ['a'])
    ]
  });
  const frame = await loadEmbeddedSchemer(page, start);
  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('Still editable');
  await label.press('Tab');
  await expect.poll(() => page.evaluate(() => window.received
    .findLast(m => m.codingScheme?.includes('Still editable'))?.derivedVariables))
    .toEqual([{ id: 'ok', basedOn: ['a'] }]);
  const saved = await page.evaluate(() => window.received.findLast(m => m.codingScheme)?.codingScheme);
  expect(JSON.parse(saved).variableCodings.find(c => c.id === 'bad').deriveSources).toEqual({});
});

test('a rejected host update cannot send edits from the visible unit under a different session', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page, studioStart);
  const label = frame.locator('var-coding .variable-details input').first();
  await expect(label).toBeVisible();
  await page.evaluate(() => {
    const host = document.querySelector('iframe').contentWindow;
    host.postMessage({ type: 'vosStartCommand', sessionId: 'B', variables: [null] }, '*');
    host.postMessage({ type: 'vosStartCommand', sessionId: 'C', codingScheme: '{' }, '*');
  });
  await label.fill('Still editing the original unit');
  await label.press('Tab');
  await expect.poll(() => page.evaluate(() => window.received
    .filter(m => m.codingScheme?.includes('Still editing the original unit')).map(m => m.sessionId)))
    .toContain(studioStart.sessionId);
  expect(await page.evaluate(() => window.loadedMappings.map(m => m.sessionId))).toEqual([studioStart.sessionId]);
  expect(await page.evaluate(() => window.received.some(m => ['B', 'C'].includes(m.sessionId)))).toBe(false);
});

test('a sibling frame cannot replace host data or the active session', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveText(['response_1', 'response_2']);
  await frame.locator('app-root').evaluate(() => {
    window.foreignStartReceived = false;
    window.addEventListener('message', event => {
      if (event.data?.sessionId === 'foreign-session') window.foreignStartReceived = true;
    });
  });
  await page.evaluate(message => {
    const sibling = document.createElement('iframe');
    sibling.title = 'Untrusted sibling';
    sibling.srcdoc = `<script>parent.frames[0].postMessage(${JSON.stringify(message)}, '*');</script>`;
    document.body.appendChild(sibling);
  }, { ...makeStart([makeVariable('foreign_variable')], 'guest'), sessionId: 'foreign-session' });
  await expect.poll(() => frame.locator('app-root').evaluate(() => window.foreignStartReceived)).toBe(true);
  await frame.locator('app-root').evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  await expect(frame.locator('.var-list-entry')).toHaveText(['response_1', 'response_2']);
  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('Host session preserved');
  await label.press('Tab');
  await expect.poll(() => page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1)?.codingScheme))
    .toContain('Host session preserved');
  const changed = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1));
  expect(changed.sessionId).toBe('embedded-regression');
});

test('embedded Schemer displays host variables without a user interaction', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const frame = await loadEmbeddedSchemer(page);

  await expect(frame.locator('.var-list-entry')).toHaveText(['response_1', 'response_2']);
  await expect(frame.getByText('Es sind keine Basis-Variablen definiert.', { exact: false })).toHaveCount(0);
  await expect(frame.locator('var-coding')).toBeVisible();
  expect(errors).toEqual([]);
});

test('embedded Schemer renders a later host update and its read-only role', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);

  const update = makeStart([makeVariable('replacement')], 'guest');
  await page.evaluate(message => {
    document.querySelector('iframe').contentWindow.postMessage(message, '*');
  }, update);

  await expect(frame.locator('.var-list-entry')).toHaveText(['replacement']);
  await expect(frame.locator('.var-list-buttons button').first()).toBeDisabled();
  await expect(frame.locator('var-coding .variable-details input').first()).toBeDisabled();

  const withoutRole = makeStart([makeVariable('refresh_without_role')]);
  delete withoutRole.schemerConfig;
  await page.evaluate(message => {
    document.querySelector('iframe').contentWindow.postMessage(message, '*');
  }, withoutRole);
  await expect(frame.locator('.var-list-entry')).toHaveText(['refresh_without_role']);
  await expect(frame.locator('var-coding .variable-details input').first()).toBeDisabled();

  await page.evaluate(message => {
    document.querySelector('iframe').contentWindow.postMessage(message, '*');
  }, makeStart([makeVariable('replacement')], 'super'));
  await expect(frame.locator('.var-list-buttons button').first()).toBeEnabled();
  await expect(frame.locator('var-coding .variable-details input').first()).toBeEnabled();

  await page.evaluate(message => {
    document.querySelector('iframe').contentWindow.postMessage(message, '*');
  }, makeStart([]));
  await expect(frame.locator('.var-list-entry')).toHaveCount(0);
  await expect(frame.getByText('Es sind keine Basis-Variablen definiert.', { exact: false })).toBeVisible();
});

test('embedded Schemer reports edited coding data back to the host session', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);

  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('Edited response label');
  await label.press('Tab');

  await expect.poll(() => page.evaluate(() => {
    const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
    if (!changed) return null;
    const coding = JSON.parse(changed.codingScheme).variableCodings.find(variable => variable.id === 'response_1');
    return { sessionId: changed.sessionId, label: coding?.label };
  })).toEqual({ sessionId: 'embedded-regression', label: 'Edited response label' });
});

test('embedded Schemer hands off the latest input before a host save without waiting for blur', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('.add-code-actions button').first().click();
  await expect.poll(() => page.evaluate(() => window.received.some(message => (
    message.type === 'vosSchemeChangedNotification'
    && JSON.parse(message.codingScheme).variableCodings[0].codes.length === 1
  )))).toBe(true);
  await page.evaluate(() => {
    const save = document.createElement('button');
    save.id = 'host-save';
    save.textContent = 'Host save';
    save.addEventListener('click', () => {
      window.savedScheme = window.received
        .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme;
    });
    document.body.prepend(save);
  });
  await frame.locator('var-coding .variable-details input').first().fill('Latest input before host save');
  await page.locator('#host-save').click();
  const saved = await page.evaluate(() => window.savedScheme);
  expect(JSON.parse(saved).variableCodings[0].label).toBe('Latest input before host save');
  const reopened = await loadEmbeddedSchemer(page, {
    ...makeStart([makeVariable('response_1'), makeVariable('response_2')]), codingScheme: saved
  });
  await expect(reopened.locator('var-coding .variable-details input').first())
    .toHaveValue('Latest input before host save');
});

test('embedded Schemer confirms removal of array references before switching to a scalar', async ({ page }) => {
  const variables = [{ ...makeVariable('multi'), multiple: true }, makeVariable('scalar')];
  const variableCodings = [
    ...variables.map(v => CodingFactory.createCodingVariable(v.id)),
    { ...CodingFactory.createCodingVariable('copy'), sourceType: 'COPY_VALUE', deriveSources: ['multi'] }
  ];
  const start = {
    ...makeStart(variables),
    codingSchemeType: 'iqb@3.6',
    codingScheme: JSON.stringify({ version: '3.6', variableCodings })
  };
  const frame = await loadEmbeddedSchemer(page, start);
  const saved = () => page.evaluate(() => JSON.parse(window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1)?.codingScheme || '{}').variableCodings);
  const copy = async () => (await saved())?.find(coding => coding.id === 'copy');
  const selector = 'code-rules .rule-set-index button';
  await frame.locator('.var-list-entry').getByText('copy', { exact: true }).click();
  await frame.getByRole('button', { description: 'Richtig-Code', exact: true }).click();
  const field = frame.locator('code-rule-list textarea, code-rule-list input').first();
  await field.fill('X');
  await field.blur();
  await expect.poll(async () => (await copy())?.codes[0]?.ruleSets[0].rules[0].parameters[0]).toBe('X');
  expect((await copy()).codes[0].ruleSets[0].valueArrayPos).toBe('ANY');

  for (const confirm of [false, true]) {
    await expect(frame.locator(selector)).toHaveText('A A');
    await frame.getByRole('button', { name: /Basis-\/Ableitungsparameter/ }).click();
    await frame.getByRole('combobox', { name: 'Quell-Variablen' }).click();
    for (const id of ['multi', 'scalar']) await frame.getByRole('option', { name: id, exact: true }).click();
    await page.keyboard.press('Escape');
    await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
    const dialog = frame.getByRole('dialog', { name: 'Arraybezüge entfernen?' });
    await dialog.getByRole('button', { name: confirm ? 'Entfernen und speichern' : 'Abbrechen' }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await copy()).deriveSources).toEqual([confirm ? 'scalar' : 'multi']);
  }

  await expect(frame.locator(selector)).toHaveCount(0);
  const ruleSet = (await copy()).codes[0].ruleSets[0];
  expect(ruleSet).not.toHaveProperty('valueArrayPos');
  expect(ruleSet.rules[0]).toMatchObject({ method: 'MATCH', parameters: ['X'] });
  const persisted = await saved();
  expect(CodingSchemeFactory.validate(variables, persisted)
    .filter(problem => problem.type === 'RULESET_VALUE_ARRAY_POS_INVALID')).toEqual([]);
  const reopened = await loadEmbeddedSchemer(page, {
    ...start, codingScheme: JSON.stringify({ version: '3.6', variableCodings: persisted })
  });
  await reopened.locator('.var-list-entry').getByText('copy', { exact: true }).click();
  await expect(reopened.locator('code-rule-list textarea, code-rule-list input').first()).toHaveValue('X');
  await expect(reopened.locator(selector)).toHaveCount(0);
});

test('embedded Schemer distinguishes legacy, ANY and ANY_OPEN after reopening', async ({ page }) => {
  const variable = { ...makeVariable('marking'), multiple: true };
  const coding = {
    ...CodingFactory.createCodingVariable(variable.id),
    codes: [{
      id: 41,
      type: 'NO_CREDIT',
      score: 0,
      ruleSets: [
        { rules: [{ method: 'MATCH', parameters: ['A'] }] },
        { valueArrayPos: 'ANY_OPEN', rules: [{ method: 'MATCH', parameters: ['B'] }] }
      ]
    }]
  };
  const start = {
    ...makeStart([variable]),
    codingSchemeType: 'iqb@3.5',
    codingScheme: JSON.stringify({ version: '3.5', variableCodings: [coding] })
  };
  const frame = await loadEmbeddedSchemer(page, start);
  const buttons = frame.locator('code-rules .rule-set-index button');
  await expect(buttons).toHaveText(['A Bisher', 'A O']);
  await buttons.first().click();
  const dialog = frame.getByRole('dialog');
  await dialog.getByText('Alle vorhandenen Werte müssen passen', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(buttons).toHaveText(['A A', 'A O']);
  const message = await page.waitForFunction(() => window.received
    .find(item => item.type === 'vosSchemeChangedNotification'));
  const { codingScheme } = await message.jsonValue();
  const sets = JSON.parse(codingScheme).variableCodings[0].codes[0].ruleSets;
  expect(sets.map(set => set.valueArrayPos)).toEqual(['ANY', 'ANY_OPEN']);
  const reopened = await loadEmbeddedSchemer(page, { ...start, codingScheme });
  await expect(reopened.locator('code-rules .rule-set-index button')).toHaveText(['A A', 'A O']);
});

[
  {
    scope: 'rules within a rule set',
    selector: 'code-rule-list mat-button-toggle-group',
    operator: code => code.ruleSets[0].ruleOperatorAnd
  },
  {
    scope: 'rule sets within a code',
    selector: '.rule-sets-toolbar mat-button-toggle-group',
    operator: code => code.ruleSetOperatorAnd
  }
].forEach(({ scope, selector, operator }) => {
  test(`embedded Schemer saves the operator for ${scope} and retains it on reopen`, async ({ page }) => {
    const base = { ...makeVariable('source'), type: 'integer' };
    const start = {
      ...makeStart([base]),
      codingSchemeType: 'iqb@3.5',
      codingScheme: JSON.stringify({
        version: '3.5',
        variableCodings: [CodingFactory.createCodingVariable(base.id), {
          ...CodingFactory.createCodingVariable('derived'),
          sourceType: 'SUM_SCORE',
          deriveSources: [base.id],
          codes: [{
            id: 1,
            type: 'FULL_CREDIT',
            score: 1,
            ruleSetOperatorAnd: false,
            ruleSets: [{
              ruleOperatorAnd: false,
              rules: [
                { method: 'NUMERIC_MIN', parameters: ['2'] },
                { method: 'NUMERIC_MAX', parameters: ['4'] }
              ]
            }, {
              rules: [{ method: 'NUMERIC_MATCH', parameters: ['6'] }]
            }]
          }]
        }]
      })
    };
    let frame = await loadEmbeddedSchemer(page, start);
    const selectDerived = currentFrame => currentFrame.locator('.var-list-entry')
      .getByText('derived', { exact: true }).click();
    const toggle = and => frame.locator(selector).getByRole('radio', { name: and ? 'UND' : 'ODER', exact: true });
    await selectDerived(frame);

    for (const and of [true, false]) {
      await expect(toggle(!and)).toBeChecked();
      await toggle(and).click();
      await expect(toggle(and)).toBeChecked();

      // Save the first schema sent by the switch, before another edit can send a newer one.
      const notification = await page.waitForFunction(() => window.received
        .find(message => message.type === 'vosSchemeChangedNotification'));
      const message = await notification.jsonValue();
      expectVeronaMessage(message);
      expect(message.derivedVariables).toEqual([{ id: 'derived', basedOn: [base.id] }]);
      const saved = JSON.parse(message.codingScheme);
      expect(operator(saved.variableCodings.find(variable => variable.id === 'derived').codes[0])).toBe(and);

      frame = await loadEmbeddedSchemer(page, { ...start, codingScheme: message.codingScheme });
      await selectDerived(frame);
      await expect(toggle(and)).toBeChecked();
    }
  });
});

test('orphan recovery is discarded when the host switches to another conflicting task', async ({ page }) => {
  const start = makeOrphanStart();
  const scheme = JSON.parse(start.codingScheme);
  scheme.variableCodings.push({ ...scheme.variableCodings[0], id: 'older-radio' });
  start.codingScheme = JSON.stringify(scheme);
  const frame = await loadEmbeddedSchemer(page, start);
  await expect(frame.getByRole('dialog')).toContainText('Alte Kodierung übernehmen?');
  await frame.locator('.coding-summary').filter({ hasText: 'Alte technische ID: old-radio' })
    .getByRole('button', { name: 'Alte Kodierung zum Löschen vormerken', exact: true }).click();
  await page.evaluate(
    message => document.querySelector('iframe').contentWindow.postMessage(message, '*'),
    makeOrphanStart('second-orphan-task', 'second-current')
  );
  await expect(frame.getByRole('dialog')).toHaveText([/second-current/]);
  expect(await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification'))).toEqual([]);
  await frame.getByRole('button', { name: 'Kodierung übernehmen', exact: true }).click();
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  const changes = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification'));
  expect(changes).toHaveLength(1);
  expect(changes[0].sessionId).toBe('second-orphan-task');
  expect(JSON.parse(changes[0].codingScheme).variableCodings).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'second-current', manualInstruction: '<p>Original instructions</p>' }),
    expect.objectContaining({ id: 'derived', deriveSources: ['second-current'] })
  ]));
  expect(JSON.parse(changes[0].codingScheme).variableCodings).toHaveLength(2);
});

test('orphan recovery cannot write after the host revokes access', async ({ page }) => {
  const start = makeOrphanStart();
  const frame = await loadEmbeddedSchemer(page, start);
  await expect(frame.getByRole('dialog')).toContainText('Alte Kodierung übernehmen?');
  await page.evaluate(message => document.querySelector('iframe').contentWindow.postMessage(message, '*'), {
    ...start, schemerConfig: { role: 'guest' }
  });
  await expect(frame.getByRole('dialog')).toHaveText([/Du hast nur Leserechte/]);
  await expect(frame.getByRole('button', { name: 'Kodierung übernehmen', exact: true })).toBeDisabled();
  await expect(frame.getByRole('button', { name: 'Neu beginnen und alte Kodierung löschen', exact: true }))
    .toBeDisabled();
  await frame.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification'))).toEqual([]);
});

test('recovered coding and immediate edits survive the host save and reopen', async ({ page }) => {
  const start = makeOrphanStart();
  const frame = await loadEmbeddedSchemer(page, start);
  await frame.getByRole('button', { name: 'Kodierung übernehmen', exact: true }).click();
  await frame.locator('.var-list-entry').filter({ hasText: '01' }).click();
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.id = 'host-save';
    button.textContent = 'Host save';
    button.addEventListener('click', () => {
      window.savedScheme = window.received
        .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme;
    });
    document.body.prepend(button);
  });
  await frame.locator('var-coding .variable-details input').first().fill('Recovered and edited');
  await page.locator('#host-save').click();
  const saved = await page.evaluate(() => window.savedScheme);
  expect(JSON.parse(saved).variableCodings).toEqual(expect.arrayContaining([
    expect.objectContaining({
      id: 'current',
      label: 'Recovered and edited',
      codes: [
        expect.objectContaining({ score: 2, manualInstruction: '<p>Keep code instruction</p>' })
      ]
    }),
    expect.objectContaining({ id: 'derived', deriveSources: ['current'] })
  ]));
  expect(JSON.parse(saved).variableCodings).toHaveLength(2);
  const reopened = await loadEmbeddedSchemer(page, { ...start, codingScheme: saved });
  await expect(reopened.getByRole('dialog')).toHaveCount(0);
  await reopened.locator('.var-list-entry').filter({ hasText: '01' }).click();
  await expect(reopened.locator('var-coding .variable-details input').first()).toHaveValue('Recovered and edited');
});

[
  { decision: 'TRANSFER', button: 'Kodierung übernehmen' },
  { decision: 'START_EMPTY', button: 'Neu beginnen und alte Kodierung löschen' }
].forEach(({ decision, button }) => {
  test(
    `orphan recovery preserves shadowed SOLVER sources across Verona save and reopen with ${decision}`,
    async ({ page }) => {
      const start = makeOrphanStart();
      start.variables = [
        { ...makeVariable('current'), alias: 'response', type: 'number' },
        { ...makeVariable('response'), alias: 'Other', type: 'number' },
        { ...makeVariable('caption'), alias: 'Caption', type: 'no-value' }
      ];
      const scheme = JSON.parse(start.codingScheme);
      scheme.variableCodings[0].alias = 'Response';
      const calculation = scheme.variableCodings[1];
      calculation.deriveSources = ['old-radio', 'response'];
      // The two literal references identify different sources before recovery.
      // eslint-disable-next-line no-template-curly-in-string
      calculation.sourceParameters.solverExpression = '${Response} + 10 * ${response}';
      scheme.variableCodings.push({
        id: 'response', alias: 'Other', sourceType: 'BASE', codeModel: 'RULES_ONLY', codes: []
      }, {
        ...calculation,
        id: 'unrelated',
        alias: 'Unrelated',
        deriveSources: ['response'],
        // eslint-disable-next-line no-template-curly-in-string
        sourceParameters: { processing: [], solverExpression: '${response} + 1' }
      });
      start.codingScheme = JSON.stringify(scheme);
      const frame = await loadEmbeddedSchemer(page, start);
      await frame.getByRole('button', { name: button, exact: true }).click();
      await expect(frame.getByRole('dialog')).toHaveCount(0);
      const saved = await page.evaluate(() => window.received
        .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme);
      const persisted = JSON.parse(saved);
      expect(persisted.variableCodings.find(coding => coding.id === 'caption').sourceType).toBe('BASE_NO_VALUE');
      const unrelated = persisted.variableCodings.find(coding => coding.id === 'unrelated');
      // eslint-disable-next-line no-template-curly-in-string
      expect(unrelated.sourceParameters.solverExpression).toBe('${Other} + 1');
      expect(CodingSchemeFactory.deriveValue(persisted.variableCodings, unrelated, [
        { id: 'response', value: 5, status: 'VALUE_CHANGED' }
      ])).toMatchObject({ value: 6, status: 'VALUE_CHANGED' });
      const recovered = persisted.variableCodings.find(coding => coding.id === 'derived');
      if (decision === 'TRANSFER') {
        expect(CodingSchemeFactory.deriveValue(persisted.variableCodings, recovered, [
          { id: 'current', value: 2, status: 'VALUE_CHANGED' },
          { id: 'response', value: 5, status: 'VALUE_CHANGED' }
        ])).toMatchObject({ value: 52, status: 'VALUE_CHANGED' });
      } else {
        expect(recovered.deriveSources).toEqual(['old-radio', 'response']);
      }

      const reopened = await loadEmbeddedSchemer(page, { ...start, codingScheme: saved });
      await expect(reopened.getByRole('dialog')).toHaveCount(0);
      await reopened.locator('.var-list-entry').filter({ hasText: 'Unrelated' }).click();
      await expect(reopened.locator('.missing-source-notice')).toHaveCount(0);
      await reopened.locator('var-coding .variable-details button').first().click();
      const sourceDialog = reopened.getByRole('dialog');
      const sourceName = sourceDialog.getByRole('textbox', { name: 'Name', exact: true });
      // Wait for Material's delayed initial focus before typing into another field.
      await expect(sourceName).toBeFocused();
      const sourceValue = sourceDialog.getByRole('textbox', { name: 'Other', exact: true });
      await sourceValue.fill('5');
      await expect(sourceValue).toHaveValue('5');
      await expect(sourceName).toHaveValue('Unrelated');
      await sourceDialog.getByRole('button', { name: 'Testen', exact: true }).click();
      await expect(sourceDialog.locator('.solver-test-result-ok')).toContainText('6');
    }
  );
});

test('orphan recovery saves a converging aggregate source only once and keeps it after reopen', async ({ page }) => {
  const start = makeOrphanStart();
  const scheme = JSON.parse(start.codingScheme);
  Object.assign(scheme.variableCodings[1], {
    sourceType: 'SUM_SCORE', deriveSources: ['old-radio', 'current'], sourceParameters: { processing: [] }
  });
  start.codingScheme = JSON.stringify(scheme);
  const frame = await loadEmbeddedSchemer(page, start);
  await frame.getByRole('button', { name: 'Kodierung übernehmen', exact: true }).click();
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  const saved = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme);
  const persisted = JSON.parse(saved);
  const calculation = persisted.variableCodings.find(coding => coding.id === 'derived');
  expect(calculation.deriveSources).toEqual(['current']);
  expect(CodingSchemeFactory.deriveValue(persisted.variableCodings, calculation, [
    {
      id: 'current', value: 2, code: 1, score: 2, status: 'CODING_COMPLETE'
    }
  ])).toMatchObject({ value: 2, status: 'VALUE_CHANGED' });
  const reopened = await loadEmbeddedSchemer(page, { ...start, codingScheme: saved });
  await expect(reopened.getByRole('dialog')).toHaveCount(0);
  await reopened.locator('.var-list-entry').filter({ hasText: 'sum' }).click();
  await expect(reopened.locator('.missing-source-notice')).toHaveCount(0);
});

test('starting empty preserves dependants and saves the manually repaired source', async ({ page }) => {
  const start = makeOrphanStart();
  const original = JSON.parse(start.codingScheme);
  // eslint-disable-next-line no-template-curly-in-string
  original.variableCodings[1].sourceParameters.solverExpression = '${old-radio} + 1';
  start.codingScheme = JSON.stringify(original);
  const frame = await loadEmbeddedSchemer(page, start);
  await frame.getByRole('button', { name: 'Neu beginnen und alte Kodierung löschen', exact: true }).click();
  await frame.locator('.var-list-entry').filter({ hasText: 'sum' }).click();
  await expect(frame.locator('.missing-source-notice')).toContainText('old-radio');
  await expect(frame.locator('.missing-source-notice')).toContainText('Formelausdruck');
  expect(await page.evaluate(() => window.received.at(-1).derivedVariables)).toEqual([]);
  const reset = await page.evaluate(() => JSON.parse(window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme));
  expect(reset.variableCodings).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'current', codes: [], manualInstruction: '' }),
    expect.objectContaining({ id: 'derived', deriveSources: ['old-radio'] })
  ]));
  expect(reset.variableCodings).toHaveLength(2);
  await frame.locator('var-coding .variable-details button').first().click();
  await frame.getByRole('combobox').first().click();
  await frame.getByRole('option', { name: '01', exact: true }).click();
  await page.keyboard.press('Escape');
  // eslint-disable-next-line no-template-curly-in-string
  await frame.locator('.solver-expression-field input').fill('${01} + 1');
  await frame.getByRole('textbox', { name: '01', exact: true }).fill('2');
  await frame.getByRole('button', { name: 'Testen', exact: true }).click();
  await expect(frame.locator('.solver-test-result-ok')).toContainText('3');
  await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(frame.locator('.missing-source-notice')).toHaveCount(0);
  const saved = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme);
  expect(await page.evaluate(() => window.received.at(-1).derivedVariables))
    .toEqual([{ id: 'derived', basedOn: ['current'] }]);
  expect(JSON.parse(saved).variableCodings.find(coding => coding.id === 'derived').deriveSources).toEqual(['current']);
  const persisted = JSON.parse(saved).variableCodings;
  expect(CodingSchemeFactory.deriveValue(persisted, persisted.find(coding => coding.id === 'derived'), [
    { id: 'current', value: 2, status: 'VALUE_CHANGED' }
  ])).toMatchObject({ value: 3, status: 'VALUE_CHANGED' });
  const reopened = await loadEmbeddedSchemer(page, { ...start, codingScheme: saved });
  await reopened.locator('.var-list-entry').filter({ hasText: 'sum' }).click();
  await expect(reopened.locator('.missing-source-notice')).toHaveCount(0);
});

test('multiple old codings support manual cleanup, cancellation and explicit transfer', async ({ page }) => {
  const start = makeOrphanStart();
  const scheme = JSON.parse(start.codingScheme);
  scheme.variableCodings.push({
    ...scheme.variableCodings[0], id: 'older-radio', manualInstruction: '<p>Selected older instructions</p>'
  });
  start.codingScheme = JSON.stringify(scheme);
  const frame = await loadEmbeddedSchemer(page, start);
  const transfer = frame.getByRole('button', { name: 'Kodierung übernehmen', exact: true });
  const old = frame.locator('.coding-summary').filter({ hasText: 'Alte technische ID: old-radio' });
  await expect(transfer).toBeDisabled();
  await expect(frame.locator('details, pre')).toHaveCount(0);
  await old.getByRole('button', { name: 'Alte Kodierung zum Löschen vormerken', exact: true }).click();
  await expect(transfer).toBeEnabled();
  await old.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await expect(transfer).toBeDisabled();
  await old.getByRole('button', { name: 'Alte Kodierung zum Löschen vormerken', exact: true }).click();
  await frame.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  expect(await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification'))).toEqual([]);
  await frame.getByRole('button', { name: 'Konflikte prüfen', exact: true }).click();
  await expect(transfer).toBeDisabled();
  await page.locator('iframe').evaluate(element => element.setAttribute('style', 'width:375px;height:600px'));
  await expect.poll(async () => (await frame.getByRole('dialog').boundingBox())?.width ?? Infinity)
    .toBeLessThanOrEqual(375);
  await old.getByRole('button', { name: 'Alte Kodierung zum Löschen vormerken', exact: true }).click();
  await transfer.click();
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  const changes = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification'));
  expect(changes).toHaveLength(1);
  const saved = changes[0].codingScheme;
  expect(JSON.parse(saved).variableCodings).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'current', manualInstruction: '<p>Selected older instructions</p>' }),
    expect.objectContaining({ id: 'derived', deriveSources: ['old-radio'] })
  ]));
  expect(JSON.parse(saved).variableCodings).toHaveLength(2);
  const reopened = await loadEmbeddedSchemer(page, { ...start, codingScheme: saved });
  await expect(reopened.getByRole('dialog')).toHaveCount(0);
  await reopened.locator('.var-list-entry').filter({ hasText: 'sum' }).click();
  await expect(reopened.locator('.missing-source-notice')).toContainText('old-radio');
});

test('embedded Schemer cancels an instruction dialog when the host changes task', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('var-coding .manual-instruction button').first().click();
  await frame.locator('.ProseMirror').fill('Instruction for previous task only');
  await page.evaluate(message => document.querySelector('iframe').contentWindow.postMessage(message, '*'), {
    ...makeStart([makeVariable('next_task')]), sessionId: 'next-task'
  });
  await expect(frame.locator('.var-list-entry')).toHaveText(['next_task']);
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  await expect(frame.locator('var-coding .instructions')).not.toContainText('Instruction for previous task only');
  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('Next task remains editable');
  await expect.poll(() => page.evaluate(() => {
    const message = window.received.filter(m => m.type === 'vosSchemeChangedNotification').at(-1);
    return message && { sessionId: message.sessionId, codings: JSON.parse(message.codingScheme).variableCodings };
  })).toMatchObject({
    sessionId: 'next-task',
    codings: [{ id: 'next_task', label: 'Next task remains editable', manualInstruction: '' }]
  });
});

test('embedded Schemer cancels deactivation when the host changes task', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('.coding-actions button').filter({
    has: frame.locator('mat-icon').getByText('cancel', { exact: true })
  }).click();
  await expect(frame.getByRole('dialog')).toBeVisible();
  await page.evaluate(message => document.querySelector('iframe').contentWindow.postMessage(message, '*'), {
    ...makeStart([makeVariable('next_1'), makeVariable('next_2')]), sessionId: 'next-task'
  });
  await expect(frame.locator('.var-list-entry')).toHaveText(['next_1', 'next_2']);
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  await frame.locator('var-coding .variable-details input').first().fill('Still active');
  await expect.poll(() => page.evaluate(() => {
    const message = window.received.filter(m => m.type === 'vosSchemeChangedNotification').at(-1);
    return message ? JSON.parse(message.codingScheme).variableCodings.map(coding => coding.sourceType) : [];
  })).toEqual(['BASE', 'BASE']);
});

test('embedded Schemer closes nested formula dialogs when their task is replaced', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('var-coding .manual-instruction button').first().click();
  await frame.locator('aspect-rich-text-editor button').filter({
    has: frame.locator('mat-icon').getByText('functions', { exact: true })
  }).click();
  await expect(frame.getByRole('dialog')).toHaveCount(2);
  await page.evaluate(message => document.querySelector('iframe').contentWindow.postMessage(message, '*'), {
    ...makeStart([makeVariable('next_task')]), sessionId: 'next-task'
  });
  await expect(frame.locator('.var-list-entry')).toHaveText(['next_task']);
  await expect(frame.getByRole('dialog')).toHaveCount(0);
});

test('embedded Schemer rejects pending dialog edits after the host revokes write access', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('var-coding .manual-instruction button').first().click();
  await frame.locator('.ProseMirror').fill('Must not be applied after read-only transition');
  await page.evaluate(
    message => document.querySelector('iframe').contentWindow.postMessage(message, '*'),
    makeStart([makeVariable('response_1'), makeVariable('response_2')], 'guest')
  );
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  await expect(frame.locator('var-coding .variable-details input').first()).toBeDisabled();
  await expect(frame.locator('var-coding .instructions')).not.toContainText('Must not be applied');
});

test('embedded Schemer restores copied codes after reopening without interrupting rendering', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('.add-code-actions button').first().click();
  await expect(frame.locator('single-code')).toHaveCount(1);
  await frame.locator('single-code .copy-code').click();

  // Studio replaces the iframe when reopening the module; sessionStorage survives that navigation.
  await page.reload();
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await expect(frame.locator('codes-title h2')).toHaveText('Codes');
  const paste = frame.locator('codes-title button').filter({
    has: frame.locator('mat-icon').getByText('content_paste', { exact: true })
  });
  await expect(paste).toBeEnabled();
  await paste.click();
  await expect(frame.locator('single-code')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => {
    const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
    return changed ? JSON.parse(changed.codingScheme).variableCodings[0].codes[0]?.type : null;
  })).toBe('FULL_CREDIT');

  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('Edited after clipboard restoration');
  await label.press('Tab');
  await expect.poll(() => page.evaluate(() => {
    const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
    return changed ? JSON.parse(changed.codingScheme).variableCodings[0].label : null;
  })).toBe('Edited after clipboard restoration');
});

test('embedded Schemer preserves value and no-value variables from a Studio unit', async ({ page }) => {
  const variables = process.env.STUDIO_VARIABLES_FILE
    ? JSON.parse(await fs.readFile(process.env.STUDIO_VARIABLES_FILE, 'utf8'))
    : ['first', 'second'].flatMap(suffix => [
      { ...makeVariable(`text_${suffix}`), type: 'no-value' },
      {
        ...makeVariable(`radio_${suffix}`),
        type: 'integer',
        valuesComplete: true,
        values: [1, 2, 3, 4].map(value => ({ value, label: `Option ${value}` }))
      }
    ]);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const frame = await loadEmbeddedSchemer(page, makeStart(variables));
  const values = variables.filter(variable => variable.type !== 'no-value');
  await expect(frame.locator('.var-list-entry')).toHaveText(
    values.map(variable => variable.alias || variable.id).sort()
  );

  await frame.locator('var-coding .variable-details input').first().fill('Studio migration regression');
  await frame.locator('var-coding .variable-details input').first().press('Tab');
  await expect.poll(() => page.evaluate(() => {
    const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
    return changed ? JSON.parse(changed.codingScheme).variableCodings.map(variable => ({
      id: variable.id, alias: variable.alias, sourceType: variable.sourceType
    })).sort((a, b) => a.id.localeCompare(b.id)) : [];
  })).toEqual(variables.map(variable => ({
    id: variable.id,
    alias: variable.alias || variable.id,
    sourceType: variable.type === 'no-value' ? 'BASE_NO_VALUE' : 'BASE'
  })).sort((a, b) => a.id.localeCompare(b.id)));
  expect(errors).toEqual([]);
});

test('embedded Schemer destroys rich text editors after save, cancel and Escape', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);

  for (const action of ['Speichern', 'Abbrechen', 'Escape']) {
    await frame.locator('var-coding .manual-instruction button').first().click();
    const content = frame.locator('.ProseMirror');
    const editor = await content.evaluateHandle(element => element.editor);
    await content.fill(`Instruction closed with ${action}`);

    if (action === 'Escape') {
      await frame.getByRole('dialog').press('Escape');
    } else {
      await frame.getByRole('button', { name: action, exact: true }).click();
    }

    await expect(frame.getByRole('dialog')).toHaveCount(0);
    expect(await editor.evaluate(instance => instance.isDestroyed), action).toBe(true);
    await editor.dispose();
  }
});

test('Schemer filters imported variable and code instructions while preserving rich text', async ({ page }) => {
  const variable = makeVariable('response_1');
  const helpUrl = 'https://example.test/schemer-handbuch';
  const instruction = label => `<p onclick=""><strong>${label}</strong> [[iqb-math:x%5E2]]</p>`
    + `<a href="${helpUrl}" target="_blank" rel="opener noreferrer" title="Handbuch öffnen">Handbuch</a>`;
  const start = {
    ...makeStart([variable]),
    codingSchemeType: 'iqb@3.5',
    codingScheme: JSON.stringify({
      version: '3.5',
      variableCodings: [{
        ...CodingFactory.createCodingVariable(variable.id),
        codeModel: 'MANUAL_AND_RULES',
        manualInstruction: instruction('Variable'),
        codes: [{
          id: 1, type: 'FULL_CREDIT', score: 1, manualInstruction: instruction('Code'), ruleSets: []
        }]
      }]
    })
  };
  const frame = await loadEmbeddedSchemer(page, start);
  const variableView = frame.locator('var-coding .manual-instruction');
  const codeView = frame.locator('code-instruction mat-card-content');
  await expect(variableView.locator('strong')).toHaveText('Variable');
  await expect(codeView.locator('strong')).toHaveText('Code');
  const expectInstruction = async view => {
    await expect(view.locator('math msup')).toHaveCount(1);
    await expect(view.locator('[onclick]')).toHaveCount(0);
    const link = view.getByRole('link', { name: 'Handbuch' });
    await expect(link).toHaveAttribute('href', helpUrl);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('title', 'Handbuch öffnen');
    expect(await link.evaluate(el => [...el.relList].sort())).toEqual(['noopener', 'noreferrer']);
  };
  const editor = frame.locator('.ProseMirror');
  for (const [view, editButton] of [
    [variableView, variableView.getByRole('button').first()],
    [codeView, frame.locator('code-instruction').getByRole('button').first()]
  ]) {
    await expectInstruction(view);
    await editButton.click();
    await editor.locator('strong').dblclick();
    await editor.pressSequentially('Bearbeitet');
    await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(view.locator('strong')).toHaveText('Bearbeitet');
    await expectInstruction(view);
  }
  await page.context().route(helpUrl, route => route.fulfill({ contentType: 'text/html', body: 'Handbuch' }));
  const stored = await page.evaluate(() => window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme);
  const reopenedPage = await page.context().newPage();
  const reopened = await loadEmbeddedSchemer(reopenedPage, { ...start, codingScheme: stored });
  for (const selector of ['var-coding .manual-instruction', 'code-instruction mat-card-content']) {
    const view = reopened.locator(selector);
    await expect(view.locator('strong')).toHaveText('Bearbeitet');
    await expectInstruction(view);
    const [helpPage] = await Promise.all([
      page.context().waitForEvent('page'),
      view.getByRole('link', { name: 'Handbuch' }).click()
    ]);
    await expect(helpPage).toHaveURL(helpUrl);
    expect(await helpPage.evaluate(() => window.opener === null)).toBe(true);
    await helpPage.close();
  }
});

test('instruction editor keeps the caret between characters while typing', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await frame.locator('var-coding .manual-instruction button').first().click();
  const editor = frame.locator('.ProseMirror');
  const afterRender = () => editor.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));

  await editor.fill('ABCDE');
  await afterRender();
  await editor.evaluate(element => {
    element.editor.commands.setTextSelection(2);
  });
  await expect.poll(() => editor.evaluate(el => el.editor.state.selection.from)).toBe(2);
  await editor.press('x');
  await afterRender();
  expect(await editor.evaluate(el => el.editor.state.selection.from)).toBe(3);
  await editor.press('y');
  await afterRender();
  expect(await editor.textContent()).toBe('AxyBCDE');
  expect(await editor.evaluate(el => el.editor.state.selection.from)).toBe(4);
  await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(frame.locator('var-coding .instructions')).toHaveText('AxyBCDE');
});

test('instruction editor preserves spaces when copying paragraphs and numbered lists', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await frame.locator('var-coding .manual-instruction button').first().click();
  const editor = frame.locator('.ProseMirror');
  for (const html of ['<p>A  B</p>', '<ol start="3"><li><p>A  B</p></li></ol>']) {
    await editor.evaluate((element, source) => {
      const instance = element.editor;
      instance.commands.setContent(source, { parseOptions: { preserveWhitespace: 'full' } });
      instance.commands.selectAll();
      const clipboardData = new DataTransfer();
      const options = { clipboardData, bubbles: true, cancelable: true };
      element.dispatchEvent(new ClipboardEvent('copy', options));
      instance.commands.clearContent();
      element.dispatchEvent(new ClipboardEvent('paste', options));
    }, html);
    expect(await editor.locator('p').textContent()).toBe('A  B');
  }
  await expect(editor.locator('ol')).toHaveAttribute('start', '3');
  await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
  expect(await frame.locator('var-coding .instructions li p').textContent()).toBe('A  B');
});

test('a partial list item keeps its indent, numbering and spaces on paste and reopen', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  const edit = frame.locator('var-coding .manual-instruction button').first();
  await edit.click();
  const editor = frame.locator('.ProseMirror');
  await editor.evaluate(element => {
    const instance = element.editor;
    instance.commands.setContent('<ol start="4" type="I"><li><p>Vor A  B Ende</p></li><li>Zweiter</li></ol>');
    instance.state.doc.descendants((node, pos) => {
      if (node.isText && node.text.startsWith('Vor ')) {
        instance.commands.setTextSelection({ from: pos + 4, to: pos + 8 });
      }
    });
  });
  const indent = frame.locator('button').filter({ has: frame.getByText('format_indent_increase', { exact: true }) });
  await indent.click();
  await indent.click();
  await expect(editor.locator('li').first()).toHaveCSS('padding-left', '40px');
  await editor.evaluate(element => {
    const instance = element.editor;
    const options = { clipboardData: new DataTransfer(), bubbles: true, cancelable: true };
    element.dispatchEvent(new ClipboardEvent('copy', options));
    instance.commands.clearContent();
    element.dispatchEvent(new ClipboardEvent('paste', options));
  });

  const checkList = async root => {
    const list = root.locator('ol');
    await expect(list).toHaveAttribute('start', '4');
    expect(await list.evaluate(el => getComputedStyle(el).listStyleType)).toBe('upper-roman');
    await expect(list.locator('li')).toHaveCount(1);
    await expect(list.locator('li')).toHaveCSS('padding-left', '40px');
    expect(await list.locator('li').textContent()).toBe('A  B');
  };
  await checkList(editor);
  await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
  await checkList(frame.locator('var-coding .instructions'));
  await edit.click();
  await checkList(editor);
});

for (const [marker, size] of [['armenian', 'large'], ['georgian', 'x-large'], ['hebrew', 'small']]) {
  test(
    `a partial copy preserves imported ${marker} numbering and ${size} in variable and code instructions`,
    async ({ page }) => {
      const variable = makeVariable('response_1');
      const manualInstruction = `<ol start="4" style="list-style-type: ${marker}; font-size: ${size}">`
        + '<li><p>Vor A  B Ende</p></li><li>Zweiter</li></ol>';
      const frame = await loadEmbeddedSchemer(page, {
        ...makeStart([variable]),
        codingSchemeType: 'iqb@3.5',
        codingScheme: JSON.stringify({
          version: '3.5',
          variableCodings: [{
            ...CodingFactory.createCodingVariable(variable.id),
            codeModel: 'MANUAL_AND_RULES',
            manualInstruction,
            codes: [{
              id: 1, type: 'FULL_CREDIT', score: 1, ruleSets: [], manualInstruction
            }]
          }]
        })
      });
      const editor = frame.locator('.ProseMirror');
      const formatting = root => root.locator('ol').evaluate(list => ({
        marker: getComputedStyle(list).listStyleType,
        size: list.style.fontSize,
        renderedSize: getComputedStyle(list).fontSize
      }));
      for (const [view, edit] of [
        [frame.locator('var-coding .instructions'), frame.locator('var-coding .manual-instruction button').first()],
        [frame.locator('code-instruction mat-card-content'), frame.locator('code-instruction button').first()]
      ]) {
        const imported = await formatting(view);
        expect(imported).toMatchObject({ marker, size });
        await edit.click();
        expect(await formatting(editor)).toEqual(imported);
        await editor.evaluate(element => {
          const instance = element.editor;
          instance.state.doc.descendants((node, pos) => {
            if (node.isText && node.text.startsWith('Vor ')) {
              instance.commands.setTextSelection({ from: pos + 4, to: pos + 8 });
            }
          });
          const options = { clipboardData: new DataTransfer(), bubbles: true, cancelable: true };
          element.dispatchEvent(new ClipboardEvent('copy', options));
          instance.commands.clearContent();
          element.dispatchEvent(new ClipboardEvent('paste', options));
        });

        const checkCopy = async root => {
          const list = root.locator('ol');
          const items = list.locator(':scope > li');
          await expect(list).toHaveAttribute('start', '4');
          await expect(items).toHaveCount(1);
          await expect.poll(() => items.textContent()).toBe('A  B');
          expect(await formatting(root)).toEqual(imported);
        };
        await checkCopy(editor);
        await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
        await expect(frame.getByRole('dialog')).toHaveCount(0);
        await checkCopy(view);
        await edit.click();
        await checkCopy(editor);
        await frame.getByRole('button', { name: 'Abbrechen', exact: true }).click();
        await expect(frame.getByRole('dialog')).toHaveCount(0);
      }
    }
  );
}

test('embedded Schemer preserves pasted list numbering and styles after save and reopen', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('var-coding .manual-instruction button').first().click();
  const editor = frame.locator('.ProseMirror');
  await editor.focus();
  await editor.evaluate(element => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', '<ol start="3" type="a"><li>Third'
      + '<ol start="4" type="I"><li>Nested</li></ol></li><li>Fourth</li></ol>');
    clipboardData.setData('text/plain', 'Third\nNested\nFourth');
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(editor.locator('ol').first()).toHaveAttribute('start', '3');
  await expect(editor.locator('ol').nth(1)).toHaveAttribute('start', '4');
  await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(frame.getByRole('dialog')).toHaveCount(0);

  const storedLists = await page.evaluate(() => {
    const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
    const html = JSON.parse(changed.codingScheme).variableCodings[0].manualInstruction;
    return Array.from(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('ol'))
      .map(list => ({ start: list.start, style: list.style.listStyleType }));
  });
  expect(storedLists).toEqual([{ start: 3, style: 'lower-latin' }, { start: 4, style: 'upper-roman' }]);

  await frame.locator('var-coding .manual-instruction button').first().click();
  await expect(editor.locator('ol').first()).toHaveAttribute('start', '3');
  await expect(editor.locator('ol').nth(1)).toHaveAttribute('start', '4');
  expect(await editor.locator('ol').evaluateAll(lists => lists.map(list => list.style.listStyleType)))
    .toEqual(['lower-latin', 'upper-roman']);
  await frame.getByRole('button', { name: 'Abbrechen', exact: true }).click();
});

test('embedded Schemer saves rich text and an asynchronous image and discards cancelled edits', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('var-coding .manual-instruction button').first().click();
  const editor = frame.locator('.ProseMirror');
  await editor.fill('Instruction before image');
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=';
  const chooser = page.waitForEvent('filechooser');
  await frame.locator('aspect-rich-text-editor button').filter({
    has: frame.locator('mat-icon').getByText('image', { exact: true })
  }).click();
  await (await chooser).setFiles({
    name: 'pixel.png',
    mimeType: 'image/png',
    buffer: Buffer.from(pixel, 'base64')
  });
  await expect(editor.locator('img[src^="data:image/png;base64,"]')).toHaveCount(1);
  await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(frame.locator('var-coding .instructions img')).toHaveCount(1);
  await frame.locator('var-coding .manual-instruction button').first().click();
  await expect(editor.locator('img[src^="data:image/png;base64,"]')).toHaveCount(1);
  await editor.locator('p').first().click();
  await editor.press('Home');
  await frame.locator('aspect-rich-text-editor button').filter({
    has: frame.locator('mat-icon').getByText('functions', { exact: true })
  }).click();
  const formulaDialog = frame.getByRole('dialog').last();
  await formulaDialog.locator('math-field').pressSequentially('x+1');
  await expect(formulaDialog.locator('.preview .katex')).toBeVisible();
  await formulaDialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(editor.locator('.iqb-math-formula')).toHaveCount(1);
  await expect(editor.locator('img[src^="data:image/png;base64,"]')).toHaveCount(1);
  await frame.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(frame.locator('var-coding .instructions')).toContainText('Instruction before image');
  await expect(frame.locator('var-coding .instructions img')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => {
    const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
    return changed ? JSON.parse(changed.codingScheme).variableCodings[0].manualInstruction : '';
  })).toContain('data:image/png;base64,');

  await frame.locator('var-coding .manual-instruction button').first().click();
  await editor.fill('Discard this change');
  await frame.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(frame.locator('var-coding .instructions')).toContainText('Instruction before image');
  await expect(frame.locator('var-coding .instructions')).not.toContainText('Discard this change');
});

test('embedded Schemer safely dismisses a derived-variable dialog with Escape', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /ERROR|TypeError|ReferenceError/.test(message.text())) {
      errors.push(message.text());
    }
  });
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('.var-list-buttons button').first().click();
  await expect(frame.getByRole('dialog')).toBeVisible();
  await frame.getByRole('dialog').press('Escape');
  await expect(frame.getByRole('dialog')).toHaveCount(0);
  await expect(frame.locator('.var-list-entry')).toHaveText(['response_1', 'response_2']);
  await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  expect(errors).toEqual([]);
});

test('embedded Schemer keeps a base variable when its deactivation is dismissed', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('.coding-actions button').filter({
    has: frame.locator('mat-icon').getByText('cancel', { exact: true })
  }).click();
  await expect(frame.getByRole('dialog')).toBeVisible();
  await frame.getByRole('dialog').press('Escape');
  await expect(frame.getByRole('dialog')).toHaveCount(0);

  const label = frame.locator('var-coding .variable-details input').first();
  await label.fill('After cancelled deactivation');
  await label.press('Tab');
  await expect.poll(() => page.evaluate(() => {
    const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
    return changed ? JSON.parse(changed.codingScheme).variableCodings.map(variable => ({
      id: variable.id, sourceType: variable.sourceType
    })).sort((a, b) => a.id.localeCompare(b.id)) : [];
  })).toEqual([
    { id: 'response_1', sourceType: 'BASE' },
    { id: 'response_2', sourceType: 'BASE' }
  ]);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
});

test('embedded Schemer saves source selections in the migrated Material dialog', async ({ page }) => {
  const frame = await loadEmbeddedSchemer(page);
  await expect(frame.locator('.var-list-entry')).toHaveCount(2);
  await frame.locator('.var-list-buttons button').first().click();
  const dialog = frame.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill('DerivedSum');
  await dialog.getByRole('combobox', { name: 'Quell-Variablen' }).click();
  await frame.getByRole('option', { name: 'response_1', exact: true }).click();
  await frame.getByRole('option', { name: 'response_2', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('combobox', { name: 'Quell-Variablen' })).toContainText('(2)');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(frame.locator('.var-list-entry').filter({ hasText: 'DerivedSum' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
    if (!changed) return null;
    const coding = JSON.parse(changed.codingScheme).variableCodings.find(variable => variable.alias === 'DerivedSum');
    return coding ? { sourceType: coding.sourceType, sources: coding.deriveSources } : null;
  })).toEqual({ sourceType: 'SUM_SCORE', sources: ['response_1', 'response_2'] });
});

test('embedded Schemer offers and saves partial concatenations for intended incomplete codes', async ({ page }) => {
  const variables = ['02a', '02b'].map(makeVariable);
  const bases = variables.map(({ id }) => ({
    ...CodingFactory.createCodingVariable(id),
    codes: [{ id: 0, type: 'INTENDED_INCOMPLETE' }]
  }));
  const derived = {
    ...CodingFactory.createCodingVariable('02'),
    sourceType: 'CONCAT_CODE',
    deriveSources: variables.map(v => v.id),
    codes: [{ id: 0, type: 'RESIDUAL', manualInstruction: 'Check both answers together' }]
  };
  const frame = await loadEmbeddedSchemer(page, {
    ...makeStart(variables),
    codingSchemeType: 'iqb@3.6',
    codingScheme: JSON.stringify({ version: '3.6', variableCodings: [...bases, derived] })
  });
  await frame.locator('.var-list-entry').getByText('02', { exact: true }).click();
  await frame.getByRole('button', { name: /Basis-\/Ableitungsparameter/ }).click();
  const dialog = frame.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: /^Angezeigte Quellantworten/ }).check();
  await dialog.getByRole('checkbox', { name: /^Leere ungültige Quellantworten/ }).check();
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await frame.getByRole('button', { description: 'Variableninformation / Kodierung generieren' }).click();
  await expect(dialog.getByRole('option')).toHaveText(["'0_0'", "'0_x'", "'x_0'"]);
  const saved = await page.evaluate(() => JSON.parse(window.received
    .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme));
  for (const other of [{ status: 'DISPLAYED', value: null }, { status: 'VALUE_CHANGED', value: '' }]) {
    const outputs = CodingSchemeFactory.code([
      { id: '02a', status: 'VALUE_CHANGED', value: 'CC' }, { id: '02b', ...other }
    ], saved.variableCodings);
    expect(outputs.find(r => r.id === '02')).toMatchObject({ value: '0_x', status: 'CODING_INCOMPLETE' });
  }

  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await frame.locator('.var-list-entry').getByText('02a', { exact: true }).click();
  await frame.getByRole('button', { description: 'Schalte Wert ungültig', exact: true }).click();
  await frame.locator('.var-list-entry').getByText('02', { exact: true }).click();
  await frame.getByRole('button', { description: 'Variableninformation / Kodierung generieren' }).click();
  await expect(dialog.getByRole('option')).toHaveText(["'x_0'"]);
});

async function checkPartialConcatenations(page, viaCopy) {
  const variables = ['02a', '02b'].map(makeVariable);
  const bases = variables.map(({ id }, index) => ({
    ...CodingFactory.createCodingVariable(id),
    codes: [{ id: index === 0 ? 0 : 11, type: 'INTENDED_INCOMPLETE' }]
  }));
  if (viaCopy) {
    bases.push({
      ...CodingFactory.createCodingVariable('copy'),
      sourceType: 'COPY_VALUE',
      deriveSources: ['02b'],
      codes: [{ id: 11, type: 'INTENDED_INCOMPLETE' }]
    });
  }
  const derived = {
    ...CodingFactory.createCodingVariable('02'),
    sourceType: 'CONCAT_CODE',
    deriveSources: ['02a', viaCopy ? 'copy' : '02b'],
    sourceParameters: { processing: ['TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL'] },
    codes: [{ id: 0, type: 'RESIDUAL', manualInstruction: 'Check both answers together' }]
  };
  const frame = await loadEmbeddedSchemer(page, {
    ...makeStart(variables),
    codingSchemeType: 'iqb@3.6',
    codingScheme: JSON.stringify({ version: '3.6', variableCodings: [...bases, derived] })
  });
  const selectVariable = id => frame.locator('.var-list-entry').getByText(id, { exact: true }).click();
  const dialog = frame.getByRole('dialog');
  for (const asChanged of [true, false]) {
    await selectVariable('02b');
    await frame.getByRole('button', { name: /Basis-\/Ableitungsparameter/ }).click();
    await dialog.getByRole('checkbox', { name: 'Angezeigt = Wert geändert' }).setChecked(asChanged);
    await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await selectVariable('02');
    await frame.getByRole('button', { description: 'Variableninformation / Kodierung generieren' }).click();
    await expect(dialog.getByRole('option')).toHaveText(asChanged
      ? ["'0_11'", "'x_11'"] : ["'0_11'", "'0_x'", "'x_11'"]);
    const saved = await page.evaluate(() => JSON.parse(window.received
      .filter(message => message.type === 'vosSchemeChangedNotification').at(-1).codingScheme));
    const outputs = CodingSchemeFactory.code([
      { id: '02a', status: 'VALUE_CHANGED', value: 'CC' }, { id: '02b', status: 'DISPLAYED', value: null }
    ], saved.variableCodings);
    expect(outputs.find(r => r.id === '02')?.value).toBe(asChanged ? '0_11' : '0_x');
    await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
}

test('embedded Schemer updates partial concatenations after a base status change', async ({ page }) => {
  await checkPartialConcatenations(page, false);
});

test('embedded Schemer updates partial concatenations through COPY_VALUE', async ({ page }) => {
  await checkPartialConcatenations(page, true);
});

test('embedded Schemer keeps manual processing options after a temporary method change', async ({ page }) => {
  const variables = [makeVariable('response_1'), makeVariable('response_2')];
  const processing = ['TAKE_DISPLAYED_AS_VALUE_CHANGED', 'TAKE_NOT_REACHED_AS_VALUE_CHANGED'];
  const frame = await loadEmbeddedSchemer(page, {
    ...makeStart(variables),
    codingSchemeType: 'iqb@3.5',
    codingScheme: JSON.stringify({
      version: '3.5',
      variableCodings: [{
        ...CodingFactory.createCodingVariable('manual-derived'),
        alias: 'ManualDerived',
        sourceType: 'MANUAL',
        deriveSources: variables.map(variable => variable.id),
        sourceParameters: { processing }
      }]
    })
  });
  await frame.locator('.var-list-entry').getByText('ManualDerived', { exact: true }).click();
  await frame.getByRole('button', { name: /Basis-\/Ableitungsparameter/ }).click();
  const dialog = frame.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill('ManualReviewed');
  const method = dialog.getByRole('combobox', { name: 'Ableitungsmethode' });
  await method.click();
  await frame.getByRole('option', { name: 'Bewertung summieren', exact: true }).click();
  await expect(frame.getByRole('listbox', { includeHidden: true })).toHaveCount(0);
  await method.click();
  await frame.getByRole('option', { name: 'Manuell', exact: true }).click();
  await expect(dialog.getByRole('checkbox', { name: 'Angezeigt = Wert geändert' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Nicht erreicht = Wert geändert' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();

  await expect.poll(() => page.evaluate(() => {
    const changed = window.received.filter(message => message.type === 'vosSchemeChangedNotification').at(-1);
    if (!changed) return null;
    return JSON.parse(changed.codingScheme).variableCodings.find(variable => variable.alias === 'ManualReviewed');
  })).toMatchObject({ sourceType: 'MANUAL', sourceParameters: { processing } });
});

// SOLVER references deliberately use literal ${...} tokens.
/* eslint-disable no-template-curly-in-string */
[
  { expression: 'sum([${response_1},1,2])', value: '3', result: '6' },
  { expression: 'abs(complex(${response_1},4))', value: '3', result: '5' },
  { expression: 'number(unit(${response_1},"cm"),"mm")', value: '3', result: '30' },
  { expression: 'number(bignumber("0.1")+bignumber("0.2"))', value: '3', result: '0.3' },
  { expression: 'ceil(${response_1})', value: '0.000000000000001', result: '0' },
  { expression: '${response_1}==0 ? 1:0', value: '0.000000000000001', result: '1' }
].forEach(({ expression, value, result }) => {
  test(`embedded Schemer preserves full SOLVER semantics: ${expression}`, async ({ page }) => {
    const frame = await loadEmbeddedSchemer(page);
    await expect(frame.locator('.var-list-entry')).toHaveCount(2);
    await frame.locator('.var-list-buttons button').first().click();
    const dialog = frame.getByRole('dialog');
    await dialog.getByLabel('Name', { exact: true }).fill('SolverCheck');
    await dialog.getByRole('combobox', { name: 'Quell-Variablen' }).click();
    await frame.getByRole('option', { name: 'response_1', exact: true }).click();
    await page.keyboard.press('Escape');
    await dialog.getByRole('combobox', { name: 'Ableitungsmethode' }).click();
    await frame.getByRole('option', { name: 'Mathematischer Ausdruck (Solver)', exact: true }).click();
    await dialog.getByLabel('Ausdruck für Solver', { exact: true }).fill(expression);
    await dialog.locator('.solver-test-values').getByLabel('response_1', { exact: true }).fill(value);
    await dialog.getByRole('button', { name: 'Testen', exact: true }).click();
    await expect(dialog.locator('.solver-test-result-ok')).toHaveText(`Ergebnis: ${result}`);
  });
});
/* eslint-enable no-template-curly-in-string */
