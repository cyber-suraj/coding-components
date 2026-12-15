import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performCompilation } from '@angular/compiler-cli';
import ts from 'typescript';

const expectTypeChecks = (source, consumer, resolution) => {
  const program = ts.createProgram([source], {
    noEmit: true,
    strict: true,
    skipLibCheck: false,
    target: ts.ScriptTarget.ES2022,
    module: resolution === 'NodeNext' ? ts.ModuleKind.NodeNext : ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind[resolution]
  });
  const errors = ts.getPreEmitDiagnostics(program)
    .filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error);
  assert.equal(errors.length, 0, ts.formatDiagnosticsWithColorAndContext(errors, {
    getCanonicalFileName: file => file,
    getCurrentDirectory: () => consumer,
    getNewLine: () => '\n'
  }));
};

const npm = (args, cwd) => {
  const result = spawnSync('npm', args, { cwd, encoding: 'utf8', timeout: 120000 });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
};

for (const resolution of ['Bundler', 'NodeNext']) {
  test(`public codebook types support ${resolution} consumers`, async () => {
    const consumer = await mkdtemp(join(tmpdir(), 'codebook-type-consumer-'));
    try {
      const scope = join(consumer, 'node_modules', '@iqb');
      await mkdir(scope, { recursive: true });
      await symlink(resolve('dist/ngx-coding-components'), join(scope, 'ngx-coding-components'), 'dir');
      await mkdir(join(consumer, 'node_modules', '@iqbspecs'));
      await symlink(resolve('node_modules/@iqbspecs/variable-info'),
        join(consumer, 'node_modules/@iqbspecs/variable-info'), 'dir');
      await symlink(resolve('node_modules/variable-info-v1'), join(consumer, 'node_modules/variable-info-v1'), 'dir');
      const source = join(consumer, 'consumer.mts');
      await writeFile(source, `
        import { CodebookGenerator, CodebookDocxGenerator } from '@iqb/ngx-coding-components/codebook-generator';
        import type { CodeBookContentSetting, UnitPropertiesForCodebook }
          from '@iqb/ngx-coding-components/codebook-models';
        import type { VariableInfo as Current } from '@iqbspecs/variable-info/variable-info.interface.js';
        import type { VariableInfo as Legacy } from 'variable-info-v1/variable-info.interface.js';
        declare const current: Current;
        declare const legacy: Legacy;
        const units: UnitPropertiesForCodebook<Legacy | Current | { id: string; type: 'NO_VALUE' }>[] = [{ id: 1, key: 'U', name: 'Typed consumer',
          variables: [legacy, current, { id: 'minimal', type: 'NO_VALUE' }] }];
        const options: CodeBookContentSetting = { exportFormat: 'json', missingsProfile: '',
          hasOnlyManualCoding: false, hasClosedVars: false, hasOnlyVarsWithCodes: true,
          hasDerivedVars: true, hasGeneralInstructions: true, codeLabelToUpper: false,
          showScore: true, hideItemVarRelation: false };
        const output: Promise<Blob> = CodebookGenerator.generateCodebook(units, options, []);
        declare const language: string;
        const data = CodebookGenerator.getCodebookData(units, options, [], language);
        const word: Promise<Blob> = CodebookDocxGenerator.generateDocx(data, options, language);
        const english: Promise<Blob> = CodebookGenerator.generateCodebook(units, options, [], 'en');
        void [output, word, english];
      `);
      expectTypeChecks(source, consumer, resolution);
    } finally {
      await rm(consumer, { recursive: true, force: true });
    }
  });
}

test('packed public Angular entry points support strict Bundler consumers', async () => {
  const consumer = await mkdtemp(join(tmpdir(), 'packed-ui-type-consumer-'));
  try {
    const library = JSON.parse(await readFile('dist/ngx-coding-components/package.json', 'utf8'));
    const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
    const [tarball] = JSON.parse(npm(['pack', '--ignore-scripts', '--json', '--pack-destination', consumer],
      resolve('dist/ngx-coding-components')));
    // Use the host versions tested by this checkout, including one consistent Angular major.
    const peers = Object.fromEntries(Object.keys(library.peerDependencies).map(name => (
      [name, lock.packages[`node_modules/${name}`].version]
    )));
    await writeFile(join(consumer, 'package.json'), JSON.stringify({
      name: 'packed-ui-type-consumer', private: true, type: 'module',
      dependencies: { ...peers, [library.name]: `file:${join(consumer, tarball.filename)}` }
    }));
    npm(['install', '--ignore-scripts', '--no-audit', '--no-fund'], consumer);
    const source = join(consumer, 'consumer.mts');
    await writeFile(source, `
      import { SchemerComponent } from '@iqb/ngx-coding-components';
      import { CodebookExportComponent } from '@iqb/ngx-coding-components/codebook-export';
      import { CodebookGenerator } from '@iqb/ngx-coding-components/codebook-generator';
      import type { UnitSelectionItem } from '@iqb/ngx-coding-components/codebook-models';
      import * as translations from '@iqb/ngx-coding-components/translations';
      import type { MatTableDataSource } from '@angular/material/table';
      import type { VariableInfo } from '@iqbspecs/variable-info/variable-info.interface.js';
      const editor = null! as SchemerComponent;
      const rows: VariableInfo[] = editor.varList;
      const exportForm = null! as CodebookExportComponent;
      const dataSource: MatTableDataSource<UnitSelectionItem> = exportForm.dataSource;
      void [SchemerComponent, CodebookGenerator, translations, dataSource, rows];
    `);
    const codebookSource = join(consumer, 'codebook.mts');
    await writeFile(codebookSource, `
      import type { UnitPropertiesForCodebook } from '@iqb/ngx-coding-components/codebook-models';
      import { CodebookExportComponent } from '@iqb/ngx-coding-components/codebook-export';
      import { CodebookGenerator } from '@iqb/ngx-coding-components/codebook-generator';
      import type { VariableInfo } from '@iqbspecs/variable-info/variable-info.interface.js';
      declare const fromHost: VariableInfo;
      declare const existing: UnitPropertiesForCodebook;
      const lengths: number[] | undefined = existing.variables?.map(variable => variable.values.length);
      const full: UnitPropertiesForCodebook = { id: 2, key: 'V', name: 'V', variables: [fromHost] };
      const unit: UnitPropertiesForCodebook<VariableInfo | { id: string; type: 'STRING' }> = { id: 1, key: 'U', name: 'U',
        variables: [fromHost, { id: 'minimal', type: 'STRING' }] };
      void [lengths, full, unit, CodebookGenerator, CodebookExportComponent];
    `);
    for (const version of [peers['@iqbspecs/variable-info'], '1.3.0']) {
      if (version !== peers['@iqbspecs/variable-info']) {
        npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', `@iqbspecs/variable-info@${version}`], consumer);
      }
      expectTypeChecks(source, consumer, 'Bundler');
      for (const resolution of ['Bundler', 'NodeNext']) expectTypeChecks(codebookSource, consumer, resolution);
    }

    // The consumer now has the 1.3.0 peer installed. Angular checks the actual
    // output payload against each handler when compiling the host template.
    const host = join(consumer, 'menu-host.ts');
    await writeFile(host, `
      import { Component, ViewChild } from '@angular/core';
      import { SchemerComponent, SchemerStandaloneMenuComponent } from '@iqb/ngx-coding-components';
      import type { VariableInfo } from '@iqbspecs/variable-info/variable-info.interface.js';
      import type { VariableInfoInput } from '@iqb/responses/variable-info';
      @Component({
        selector: 'test-host', standalone: true, imports: [SchemerComponent, SchemerStandaloneMenuComponent],
        template: '<iqb-schemer #typed [varList]="rows" /><iqb-schemer #raw [varList]="mixed" />' +
          '{{count(typed.varList)}}{{countMixed(raw.varList)}}' +
          '<schemer-standalone-menu (varListChanged)="setNewVarlist($event)" (varListImported)="onImport($event)" />'
      })
      export class MenuHost {
        rows: VariableInfo[] = [];
        mixed: VariableInfoInput[] = [{ id: 'modern', type: 'STRING' }, { id: 'legacy', type: 'string' }];
        @ViewChild(SchemerComponent) editor!: SchemerComponent;
        read(): VariableInfo[] { return this.editor.varList; }
        count(list: VariableInfo[]): number { return list.length; }
        countMixed(list: VariableInfoInput[]): number { return list.length; }
        readMixed(editor: SchemerComponent<VariableInfoInput>): VariableInfoInput[] { return editor.varList; }
        setNewVarlist(list: VariableInfo[] | null): void {}
        onImport(list: VariableInfoInput[] | null): void {}
      }
    `);
    const { diagnostics } = performCompilation({
      rootNames: [host],
      options: {
        noEmit: true, strict: true, strictTemplates: true, experimentalDecorators: true,
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler
      }
    });
    const errors = diagnostics.filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error);
    assert.deepEqual(errors.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')), []);
  } finally {
    await rm(consumer, { recursive: true, force: true });
  }
});
