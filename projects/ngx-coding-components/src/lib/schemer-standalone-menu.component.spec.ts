import { ApplicationRef, getDebugNode, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { createCustomElement } from '@angular/elements';
import { TranslateLoader, TranslateModule, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import {
  CodingScheme,
  CodingSchemeVersionMajor,
  CodingSchemeVersionMinor
} from '@iqbspecs/coding-scheme';
import { VariableCodingData } from '@iqbspecs/coding-scheme/coding-scheme.interface';
import { VariableInfo } from 'variable-info-v1/variable-info.interface';
import { NgxCodingComponentsTranslateLoader } from './translations/ngx-coding-components.translate-loader';
import { SchemerStandaloneMenuComponent } from './schemer-standalone-menu.component';
import { FileService } from './services/file.service';

describe('SchemerStandaloneMenuComponent', () => {
  let component: SchemerStandaloneMenuComponent;

  const createVariableCoding = (id: string): VariableCodingData => ({
    id,
    sourceType: 'BASE',
    codes: []
  });

  const createVariableInfo = (id: string): VariableInfo => ({
    id,
    type: 'string',
    format: '',
    multiple: false,
    nullable: false,
    values: [],
    valuePositionLabels: []
  });

  beforeEach(() => {
    component = new SchemerStandaloneMenuComponent();
  });

  it('saveCodingScheme should serialize current scheme and delegate to FileService', () => {
    const saveSpy = spyOn(FileService, 'saveToFile');
    component.codingScheme = new CodingScheme([createVariableCoding('var-1')]);

    component.saveCodingScheme();

    const expectedPayload = {
      variableCodings: component.codingScheme?.variableCodings ?? [],
      version: `${CodingSchemeVersionMajor}.${CodingSchemeVersionMinor}`
    };

    expect(saveSpy).toHaveBeenCalledWith(
      JSON.stringify(expectedPayload, null, 2),
      'coding-scheme.json'
    );
  });

  it('saveCodingScheme should fall back to empty payload when codingScheme is null', () => {
    const saveSpy = spyOn(FileService, 'saveToFile');
    component.codingScheme = null;

    component.saveCodingScheme();

    expect(saveSpy).toHaveBeenCalledWith(
      JSON.stringify({
        variableCodings: [],
        version: `${CodingSchemeVersionMajor}.${CodingSchemeVersionMinor}`
      }, null, 2),
      'coding-scheme.json'
    );
  });

  it('loadVariables should parse JSON file and emit the new list', async () => {
    const varList = [createVariableInfo('v1'), createVariableInfo('v2')];
    spyOn(FileService, 'loadFile').and.returnValue(Promise.resolve(JSON.stringify(varList)));
    const imported = spyOn(component.varListImported, 'emit');
    const emitSpy = spyOn(component.varListChanged, 'emit');

    await component.loadVariables();

    expect(FileService.loadFile).toHaveBeenCalledWith(['.json']);
    expect(component.varList).toEqual(varList);
    expect(emitSpy).toHaveBeenCalledOnceWith(varList);
    expect(emitSpy.calls.mostRecent().args[0] === component.varList).toBeTrue();
    expect(imported).toHaveBeenCalledOnceWith(varList);
  });

  it('keeps mixed imports intact and only sends compatible lists to legacy handlers', async () => {
    const mixed = [
      createVariableInfo('legacy'),
      {
        id: 'modern', type: 'JSON' as const, format: 'CHEM_MOLECULE' as const, visualAnchor: 'element'
      }
    ];
    spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify(mixed));
    const legacy = spyOn(component.varListChanged, 'emit');
    const imported = jasmine.createSpy('imported');
    component.varListImported.subscribe(imported);

    await component.loadVariables();

    expect(imported).toHaveBeenCalledOnceWith(component.varList);
    expect(component.varList).toEqual(mixed);
    expect(legacy).not.toHaveBeenCalled();
  });

  ['chem-molecule', 'chem-element-symbols'].forEach(format => {
    it(`keeps the previous task and reports an unsupported ${format} import to a legacy host`, async () => {
      const previous = [createVariableInfo('previous')];
      component.varList = previous;
      const legacy = jasmine.createSpy('legacy');
      component.varListChanged.subscribe(legacy);
      const load = spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify([
        createVariableInfo('answer'), { ...createVariableInfo('chemistry'), type: 'json', format }
      ]));

      await component.loadVariables();
      expect(component.incompatibleImport()).toBeTrue();
      expect(component.varList).toBe(previous);
      expect(legacy).not.toHaveBeenCalled();

      load.and.resolveTo(JSON.stringify([createVariableInfo('next')]));
      await component.loadVariables();
      expect(component.incompatibleImport()).toBeFalse();
      expect(legacy).toHaveBeenCalledOnceWith([createVariableInfo('next')]);
    });
  });

  it('shows the compatibility error in the custom element until its host opts into raw imports', async () => {
    await TestBed.configureTestingModule({
      imports: [SchemerStandaloneMenuComponent, TranslateModule.forRoot({
        loader: { provide: TranslateLoader, useClass: NgxCodingComponentsTranslateLoader }
      })]
    }).compileComponents();
    await firstValueFrom(TestBed.inject(TranslateService).use('de'));
    const MenuElement = createCustomElement(SchemerStandaloneMenuComponent, { injector: TestBed.inject(Injector) });
    customElements.define('test-chemistry-import-menu', MenuElement);
    const element = new MenuElement();
    const app = TestBed.inject(ApplicationRef);
    const variables = [{
      id: 'molecule', type: 'json', format: 'chem-molecule', page: 'p'
    }];
    spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify(variables));
    const legacy = jasmine.createSpy('legacy');
    element.addEventListener('varListChanged', legacy);
    document.body.appendChild(element);
    try {
      const menu = getDebugNode(element)?.componentInstance as SchemerStandaloneMenuComponent;
      await menu.loadVariables();
      await app.whenStable();
      expect(element.querySelector('[role="alert"]')?.textContent).toContain('bisherige Aufgabe');
      expect(menu.varList).toEqual([]);

      const imported = jasmine.createSpy('imported');
      element.addEventListener('varListImported', event => imported((event as CustomEvent).detail));
      element.setAttribute('variable-import-mode', 'all');
      await menu.loadVariables();
      await app.whenStable();
      expect(element.querySelector('[role="alert"]')).toBeNull();
      expect(imported).toHaveBeenCalledOnceWith(variables);
      expect(legacy).not.toHaveBeenCalled();
    } finally {
      element.remove();
    }
  });

  it('supplies legacy defaults without altering the imported data', async () => {
    const minimal = [{ id: 'V', type: 'string' as const, values: [{ value: 1 }] }];
    spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify(minimal));
    const legacy = spyOn(component.varListChanged, 'emit');
    const imported = spyOn(component.varListImported, 'emit');

    await component.loadVariables();

    expect(legacy).toHaveBeenCalledOnceWith([{ ...createVariableInfo('V'), values: [{ value: 1, label: '' }] }]);
    expect(imported).toHaveBeenCalledOnceWith(minimal);
  });

  it('loadVariables should reject invalid JSON without emitting changes', async () => {
    spyOn(FileService, 'loadFile').and.returnValue(Promise.resolve('{invalid'));
    const emitSpy = spyOn(component.varListChanged, 'emit');

    await expectAsync(component.loadVariables()).toBeRejected();

    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('loadVariables should propagate file loading errors without emitting changes', async () => {
    spyOn(FileService, 'loadFile').and.returnValue(Promise.reject(new Error('load failed')));
    const emitSpy = spyOn(component.varListChanged, 'emit');

    await expectAsync(component.loadVariables()).toBeRejectedWithError('load failed');

    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('loadCodingScheme should handle payloads with variableCodings property', async () => {
    const variableCodings = [createVariableCoding('vc-1')];
    spyOn(FileService, 'loadFile').and.returnValue(
      Promise.resolve(
        JSON.stringify({
          version: '3.3',
          variableCodings
        })
      )
    );
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    await component.loadCodingScheme();

    expect(FileService.loadFile).toHaveBeenCalledWith(['.json']);
    expect(component.codingScheme).toBeTruthy();
    expect(component.codingScheme?.variableCodings.length).toBe(variableCodings.length);
    expect(component.codingScheme?.variableCodings).toEqual(
      jasmine.arrayContaining([jasmine.objectContaining({ id: 'vc-1' })])
    );
    expect(emitSpy).toHaveBeenCalledWith(component.codingScheme);
  });

  it('loadCodingScheme should handle legacy payloads defined as arrays', async () => {
    const legacyPayload = [createVariableCoding('legacy')];
    const expectedScheme = new CodingScheme(legacyPayload);
    spyOn(FileService, 'loadFile').and.returnValue(Promise.resolve(JSON.stringify(legacyPayload)));
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    await component.loadCodingScheme();

    expect(component.codingScheme).toBeTruthy();
    expect(component.codingScheme?.variableCodings.length).toBe(expectedScheme.variableCodings.length);
    expect(component.codingScheme?.variableCodings).toEqual(
      jasmine.arrayContaining([jasmine.objectContaining({ id: 'legacy' })])
    );
    expect(emitSpy).toHaveBeenCalledWith(component.codingScheme);
  });

  it('loadCodingScheme should emit empty scheme when payload is unsupported', async () => {
    spyOn(FileService, 'loadFile').and.returnValue(
      Promise.resolve(JSON.stringify({ version: '3.3', unsupported: true }))
    );
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    await component.loadCodingScheme();

    expect(FileService.loadFile).toHaveBeenCalledWith(['.json']);
    expect(component.codingScheme).toBeTruthy();
    expect(component.codingScheme?.variableCodings.length).toBe(0);
    expect(emitSpy).toHaveBeenCalledWith(component.codingScheme);
  });

  it('loadCodingScheme should reject invalid JSON without emitting changes', async () => {
    spyOn(FileService, 'loadFile').and.returnValue(Promise.resolve('{invalid'));
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    await expectAsync(component.loadCodingScheme()).toBeRejected();

    expect(component.codingScheme).toBeNull();
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('loadCodingScheme should propagate file loading errors without emitting changes', async () => {
    spyOn(FileService, 'loadFile').and.returnValue(Promise.reject(new Error('load failed')));
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    await expectAsync(component.loadCodingScheme()).toBeRejectedWithError('load failed');

    expect(component.codingScheme).toBeNull();
    expect(emitSpy).not.toHaveBeenCalled();
  });
});
