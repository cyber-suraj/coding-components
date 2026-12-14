/* eslint-disable max-classes-per-file */
import { CodingSchemeFactory, CodingSchemeProblem } from '@iqb/responses';
import { CodingFactory } from '@iqb/responses/coding-factory';
import { VariableCodingData } from '@iqbspecs/coding-scheme/coding-scheme.interface';
import type { VariableInfoInput } from '@iqb/responses/variable-info';
import { VariableInfo } from 'variable-info-v1/variable-info.interface';
import { firstValueFrom, of, Subject } from 'rxjs';
import { MessageDialogComponent } from '../dialogs/message-dialog.component';
import { FileService } from '../services/file.service';
import { VarCodingComponent } from '../var-coding/var-coding.component';
import { SchemerComponent } from './schemer.component';
import { SchemerFacadeService } from '../services/schemer-facade.service';
import { SchemerService } from '../services/schemer.service';
import { isEmptyVariableCoding } from '../services/base-coding-cleanup';
import { ResolveOrphanCodingsDialogComponent } from '../dialogs/resolve-orphan-codings-dialog.component';

class FakeTranslateService {
  // eslint-disable-next-line class-methods-use-this
  instant(key: string): string {
    return key;
  }
}

class FakeMatDialog {
  afterClosedValue: unknown = false;

  open = jasmine.createSpy('open').and.callFake(() => ({
    afterClosed: () => of(this.afterClosedValue)
  }));
}

describe('SchemerComponent orphan recovery integration', () => {
  it('emits and reopens a recovery without changing the identity of SOLVER sources', () => {
    const service = new SchemerService();
    const closed = new Subject<unknown>();
    const dialog = {
      open: jasmine.createSpy('open').and.returnValue({
        close: jasmine.createSpy('close'), afterClosed: () => closed.asObservable()
      })
    };
    const facade = new SchemerFacadeService(service, dialog as never);
    const component = new SchemerComponent<VariableInfoInput>(
      new FakeTranslateService() as never,
      service,
      facade,
      dialog as never,
      dialog as never,
      dialog as never,
      dialog as never,
      dialog as never,
      dialog as never,
      jasmine.createSpyObj('ChangeDetectorRef', ['markForCheck'])
    );
    const variable = (id: string, alias: string): VariableInfo => ({
      id,
      alias,
      type: 'number',
      format: '',
      multiple: false,
      nullable: false,
      values: [],
      valuePositionLabels: []
    });
    const original: VariableCodingData[] = [
      { ...CodingFactory.createCodingVariable('old'), alias: 'Response', manualInstruction: 'Keep this' },
      { ...CodingFactory.createCodingVariable('response'), alias: 'Other' },
      {
        ...CodingFactory.createCodingVariable('derived'),
        alias: 'Result',
        sourceType: 'SOLVER',
        deriveSources: ['old', 'response'],
        sourceParameters: {
          processing: [],
          // eslint-disable-next-line no-template-curly-in-string
          solverExpression: '${Response} + 10 * ${response}'
        }
      }
    ];
    component.varList = [variable('current', 'response'), variable('response', 'Other')];
    component.codingScheme = { variableCodings: original } as never;
    expect(component.hasIdentifierConflict).toBeTrue();
    expect(dialog.open.calls.mostRecent().args[0]).toBe(ResolveOrphanCodingsDialogComponent);
    expect(service.codingScheme!.variableCodings.some(c => c.id === 'current')).toBeFalse();
    const emitted = spyOn(component.codingSchemeChanged, 'emit');
    closed.next({ decisions: ['TRANSFER'], discardedIds: [] });
    closed.complete();
    expect(component.hasIdentifierConflict).toBeFalse();
    expect(emitted).toHaveBeenCalledOnceWith(service.codingScheme);
    expect(component.problems.filter(problem => problem.breaking)).toEqual([]);
    const persisted = JSON.parse(JSON.stringify(emitted.calls.mostRecent().args[0]));
    component.codingScheme = persisted;
    expect(component.hasIdentifierConflict).toBeFalse();
    expect(dialog.open).toHaveBeenCalledTimes(1);
    const calculation = persisted.variableCodings.find((coding: VariableCodingData) => coding.id === 'derived');
    expect(CodingSchemeFactory.deriveValue(persisted.variableCodings, calculation, [
      { id: 'current', value: 2, status: 'VALUE_CHANGED' },
      { id: 'response', value: 5, status: 'VALUE_CHANGED' }
    ])).toEqual(jasmine.objectContaining({ value: 52, status: 'VALUE_CHANGED' }));
    component.ngOnDestroy();
  });
});

describe('SchemerComponent', () => {
  let component: SchemerComponent<VariableInfoInput>;

  let translate: FakeTranslateService;
  let schemerService: {
    codingScheme: { variableCodings: VariableCodingData[] } | null;
    varList: VariableInfo[];
    allVariableIds: string[];
    userRole: 'RO' | 'RW_MINIMAL' | 'RW_MAXIMAL';
    setCodingScheme: (v: unknown) => void;
    setVarList: (v: unknown) => void;
    setUserRole: (v: unknown) => void;
    isProtectedBaseVariable: (varCoding: VariableCodingData | null | undefined) => boolean;
  };

  let schemerFacade: {
    identifierConflictChanges$: Subject<boolean>;
    tryResolveIdentifierConflicts: jasmine.Spy;
    resetIdentifierConflictResolutionState: jasmine.Spy;
  };

  let dialog: FakeMatDialog;
  let messageDialog: FakeMatDialog;
  let selectVariableDialog: FakeMatDialog;
  let inputDialog: FakeMatDialog;
  let editSourceParametersDialog: FakeMatDialog;

  beforeEach(() => {
    translate = new FakeTranslateService();
    dialog = new FakeMatDialog();
    messageDialog = new FakeMatDialog();
    selectVariableDialog = new FakeMatDialog();
    inputDialog = new FakeMatDialog();
    editSourceParametersDialog = new FakeMatDialog();

    schemerService = {
      codingScheme: null,
      varList: [],
      allVariableIds: [],
      userRole: 'RW_MAXIMAL',
      setCodingScheme: (v: unknown) => {
        schemerService.codingScheme = v as unknown as never;
      },
      setVarList: (v: unknown) => {
        schemerService.varList = (v as unknown as VariableInfo[]) || [];
      },
      setUserRole: (v: unknown) => {
        schemerService.userRole = v as unknown as never;
      },
      isProtectedBaseVariable: (varCoding: VariableCodingData | null | undefined) => (
        !!varCoding &&
        varCoding.sourceType === 'BASE' &&
        schemerService.varList.some(v => v.id === varCoding.id && v.type !== 'no-value')
      )
    };

    schemerFacade = {
      identifierConflictChanges$: new Subject<boolean>(),
      tryResolveIdentifierConflicts: jasmine.createSpy('tryResolveIdentifierConflicts').and.returnValue(false),
      resetIdentifierConflictResolutionState: jasmine.createSpy('resetIdentifierConflictResolutionState')
    };

    component = new SchemerComponent<VariableInfoInput>(
      translate as unknown as never,
      schemerService as unknown as never,
      schemerFacade as unknown as never,
      messageDialog as unknown as never,
      dialog as unknown as never,
      dialog as unknown as never,
      selectVariableDialog as unknown as never,
      editSourceParametersDialog as unknown as never,
      inputDialog as unknown as never,
      jasmine.createSpyObj('ChangeDetectorRef', ['markForCheck'])
    );
  });

  it('updateVariableLists should return early if schemerFacade wants to resolve duplicates', () => {
    schemerFacade.tryResolveIdentifierConflicts.and.returnValue(true);

    schemerService.setVarList([
      {
        id: 'v1', type: 'string', format: '', multiple: false, nullable: false, values: [], valuePositionLabels: []
      } as unknown as VariableInfo
    ]);
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);

    const validateSpy = spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    component.updateVariableLists();

    expect(validateSpy).not.toHaveBeenCalled();
    expect(component.hasIdentifierConflict).toBeTrue();
    expect(component.basicVariables).toEqual([]);
    expect(component.selectedCoding$.getValue()).toBeNull();
  });

  it('refreshes the editor and emits a scheme only for a committed recovery', () => {
    schemerService.setVarList([{
      id: 'current',
      alias: 'response',
      type: 'string',
      format: '',
      multiple: false,
      nullable: false,
      values: [],
      valuePositionLabels: []
    } as VariableInfo]);
    schemerService.setCodingScheme({
      variableCodings: [
        { ...CodingFactory.createCodingVariable('current'), alias: 'response' },
        {
          ...CodingFactory.createCodingVariable('derived'),
          alias: 'sum',
          sourceType: 'SUM_SCORE',
          deriveSources: ['removed']
        }
      ]
    });
    const emit = spyOn(component.codingSchemeChanged, 'emit');
    schemerFacade.identifierConflictChanges$.next(false);
    expect(emit).not.toHaveBeenCalled();
    schemerFacade.identifierConflictChanges$.next(true);
    expect(component.hasIdentifierConflict).toBeFalse();
    expect(component.derivedVariables.map(coding => coding.id)).toEqual(['derived']);
    expect(component.codingStatus['derived']).toBe('ERROR');
    expect(emit).toHaveBeenCalledOnceWith(schemerService.codingScheme as never);
    component.ngOnDestroy();
    schemerFacade.identifierConflictChanges$.next(true);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('updateVariableLists should not mutate codingScheme while an identifier conflict is active', () => {
    schemerFacade.tryResolveIdentifierConflicts.and.returnValue(true);

    const orphanEmptyBase: VariableCodingData = {
      id: 'orphan',
      alias: 'orphan',
      sourceType: 'BASE',
      label: 'orphan',
      codeModel: 'MANUAL_AND_RULES',
      manualInstruction: '',
      codes: [],
      processing: []
    } as unknown as VariableCodingData;
    const existingBase: VariableCodingData = {
      id: 'existing',
      alias: 'existing',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    schemerService.setVarList([
      {
        id: 'existing',
        alias: 'existing',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo,
      {
        id: 'missing',
        alias: 'missing',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo
    ]);
    schemerService.setCodingScheme({
      variableCodings: [orphanEmptyBase, existingBase]
    } as unknown as never);

    const createSpy = spyOn(CodingFactory, 'createCodingVariable');

    component.updateVariableLists();

    const ids = (schemerService.codingScheme?.variableCodings || []).map(v => v.id);
    expect(ids).toEqual(['orphan', 'existing']);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('updateVariableLists should select the first derived variable initially', () => {
    const basic = {
      id: 'basic',
      alias: 'Basic',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;
    const derived = {
      id: 'derived',
      alias: 'Derived',
      sourceType: 'DERIVE',
      codes: []
    } as unknown as VariableCodingData;
    schemerService.setCodingScheme({
      variableCodings: [basic, derived]
    } as unknown as never);

    component.updateVariableLists();

    expect(component.selectedCoding$.getValue()).toBe(derived);
  });

  it('updateVariableLists should restore the selection by id after a scheme update', () => {
    const previousSelection = {
      id: 'derived',
      alias: 'Previous',
      sourceType: 'DERIVE',
      codes: []
    } as unknown as VariableCodingData;
    component.selectedCoding$.next(previousSelection);

    const replacement = {
      id: 'derived',
      alias: 'Replacement',
      sourceType: 'DERIVE',
      codes: []
    } as unknown as VariableCodingData;
    component.codingScheme = {
      variableCodings: [
        {
          id: 'basic',
          alias: 'Basic',
          sourceType: 'BASE',
          codes: []
        } as unknown as VariableCodingData,
        replacement
      ]
    } as unknown as never;

    expect(component.selectedCoding$.getValue()).toBe(replacement);
  });

  it('varList updates should preserve the selected variable', () => {
    const selected = {
      id: 'basic',
      alias: 'Basic',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;
    schemerService.setCodingScheme({
      variableCodings: [
        selected,
        {
          id: 'derived',
          alias: 'Derived',
          sourceType: 'DERIVE',
          codes: []
        } as unknown as VariableCodingData
      ]
    } as unknown as never);
    component.selectedCoding$.next(selected);

    component.varList = [{
      id: 'basic',
      alias: 'Updated Basic',
      type: 'string',
      format: '',
      multiple: false,
      nullable: false,
      values: [],
      valuePositionLabels: []
    } as unknown as VariableInfo];

    expect(component.selectedCoding$.getValue()).toBe(selected);
  });

  it('updateVariableLists should fall back when the selected variable was removed', () => {
    component.selectedCoding$.next({
      id: 'removed',
      alias: 'Removed',
      sourceType: 'DERIVE',
      codes: []
    } as unknown as VariableCodingData);
    const fallback = {
      id: 'remaining',
      alias: 'Remaining',
      sourceType: 'DERIVE',
      codes: []
    } as unknown as VariableCodingData;
    schemerService.setCodingScheme({
      variableCodings: [
        {
          id: 'basic',
          alias: 'Basic',
          sourceType: 'BASE',
          codes: []
        } as unknown as VariableCodingData,
        fallback
      ]
    } as unknown as never);

    component.updateVariableLists();

    expect(component.selectedCoding$.getValue()).toBe(fallback);
  });

  it('updateVariableLists should select null when no variables are available', () => {
    component.selectedCoding$.next({
      id: 'removed',
      alias: 'Removed',
      sourceType: 'DERIVE',
      codes: []
    } as unknown as VariableCodingData);
    schemerService.setCodingScheme({
      variableCodings: []
    } as unknown as never);

    component.updateVariableLists();

    expect(component.selectedCoding$.getValue()).toBeNull();
  });

  it('varCodingElement setter should subscribe when var-coding appears after conflict recovery', async () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit').and.callThrough();
    const changes$ = new Subject<VariableCodingData | null>();

    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);
    schemerFacade.tryResolveIdentifierConflicts.and.returnValue(false);

    component.varCodingElement = {
      varCodingChanged: changes$.asObservable()
    } as unknown as VarCodingComponent;

    const changed = firstValueFrom(component.codingSchemeChanged);
    changes$.next(null);
    await changed;

    expect(schemerFacade.tryResolveIdentifierConflicts).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalledWith(schemerService.codingScheme);
    changes$.complete();
  });

  it('ngOnDestroy should reset duplicate resolution state', () => {
    component.ngOnDestroy();

    expect(schemerFacade.resetIdentifierConflictResolutionState)
      .toHaveBeenCalled();
  });

  it('updateVariableLists should remove orphan empty BASE variables not in varList', () => {
    const orphanEmptyBase: VariableCodingData = {
      id: 'orphan',
      alias: 'orphan',
      sourceType: 'BASE',
      label: 'orphan',
      codeModel: 'MANUAL_AND_RULES',
      manualInstruction: '',
      codes: [],
      processing: []
    } as unknown as VariableCodingData;

    const keepBase: VariableCodingData = {
      id: 'keep',
      alias: 'keep',
      sourceType: 'BASE',
      label: 'keep',
      codeModel: 'MANUAL_AND_RULES',
      manualInstruction: '',
      codes: [{
        id: 1, type: 'FULL_CREDIT', label: '', score: 1
      }]
    } as unknown as VariableCodingData;

    schemerService.setVarList([
      {
        id: 'keep',
        alias: 'Keep',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo
    ]);
    schemerService.setCodingScheme({ variableCodings: [orphanEmptyBase, keepBase] } as unknown as never);

    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    component.updateVariableLists();

    const ids = (schemerService.codingScheme?.variableCodings || []).map(v => v.id);
    expect(ids).toContain('keep');
    expect(ids).not.toContain('orphan');
  });

  it('updateVariableLists should preserve ambiguous orphan BASE ids for explicit repair', () => {
    const populatedOrphan: VariableCodingData = {
      id: 'orphan',
      alias: 'orphan',
      sourceType: 'BASE',
      label: 'orphan',
      codeModel: 'MANUAL_AND_RULES',
      manualInstruction: '',
      codes: [{
        id: 1, type: 'FULL_CREDIT', label: '', score: 1
      }],
      processing: []
    } as unknown as VariableCodingData;
    const emptyOrphan: VariableCodingData = {
      id: 'orphan',
      alias: 'orphan',
      sourceType: 'BASE',
      label: 'orphan',
      codeModel: 'MANUAL_AND_RULES',
      manualInstruction: '',
      codes: [],
      processing: []
    } as unknown as VariableCodingData;
    const representedBase: VariableCodingData = {
      id: 'represented',
      alias: 'represented',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    schemerService.setVarList([{
      id: 'represented',
      alias: 'represented',
      type: 'string',
      format: '',
      multiple: false,
      nullable: false,
      values: [],
      valuePositionLabels: []
    } as unknown as VariableInfo]);
    schemerService.setCodingScheme({
      variableCodings: [populatedOrphan, emptyOrphan, representedBase]
    } as unknown as never);
    spyOn(CodingSchemeFactory, 'validate')
      .and.returnValue([] as unknown as CodingSchemeProblem[]);

    component.updateVariableLists();

    expect(schemerService.codingScheme?.variableCodings)
      .toContain(populatedOrphan);
    expect(schemerService.codingScheme?.variableCodings)
      .toContain(emptyOrphan);
  });

  it('updateVariableLists should add missing BASE variables for varList entries and sync aliases', () => {
    schemerService.setVarList([
      {
        id: 'a',
        alias: 'AA',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: [],
        valuesComplete: true,
        page: ''
      } as unknown as VariableInfo,
      {
        id: 'b',
        alias: '',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: [],
        valuesComplete: true,
        page: ''
      } as unknown as VariableInfo
    ]);
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);

    const createSpy = spyOn(CodingFactory, 'createCodingVariable').and.callFake((id: string) => ({
      id,
      sourceType: 'BASE',
      alias: ''
    }) as unknown as VariableCodingData);

    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    component.updateVariableLists();

    expect(createSpy).toHaveBeenCalledWith('a');
    expect(createSpy).toHaveBeenCalledWith('b');

    const scheme = schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] };
    const a = scheme.variableCodings.find(v => v.id === 'a') as VariableCodingData;
    const b = scheme.variableCodings.find(v => v.id === 'b') as VariableCodingData;

    expect(a.alias).toBe('AA');
    expect(b.alias).toBe('b');
  });

  it('updateVariableLists should allow a derived variable to shadow its base source id as alias', () => {
    const code = {
      id: 1,
      type: 'FULL_CREDIT',
      label: 'x',
      score: 1,
      ruleSets: []
    };

    schemerService.setVarList([
      {
        id: 'BASE_ID',
        alias: 'INPUT',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo
    ]);
    schemerService.setCodingScheme({
      variableCodings: [
        {
          id: 'BASE_ID',
          alias: 'INPUT',
          sourceType: 'BASE',
          codes: [code]
        } as unknown as VariableCodingData,
        {
          id: 'DERIVED_ID',
          alias: 'BASE_ID',
          sourceType: 'COPY_VALUE',
          deriveSources: ['BASE_ID'],
          codes: [code]
        } as unknown as VariableCodingData
      ]
    } as unknown as never);

    component.updateVariableLists();

    expect(component.problems).toEqual([]);
    expect(component.codingStatus['BASE_ID']).toBe('OK');
    expect(component.codingStatus['DERIVED_ID']).toBe('OK');
  });

  it('updateVariableLists should allow unique aliases matching other ids', () => {
    const code = {
      id: 1,
      type: 'FULL_CREDIT',
      label: 'x',
      score: 1,
      ruleSets: []
    };

    schemerService.setVarList([
      {
        id: 'BASE_ID',
        alias: 'INPUT',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo,
      {
        id: 'OTHER_ID',
        alias: 'OTHER',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo
    ]);
    schemerService.setCodingScheme({
      variableCodings: [
        {
          id: 'BASE_ID',
          alias: 'INPUT',
          sourceType: 'BASE',
          codes: [code]
        } as unknown as VariableCodingData,
        {
          id: 'OTHER_ID',
          alias: 'OTHER',
          sourceType: 'BASE',
          codes: [code]
        } as unknown as VariableCodingData,
        {
          id: 'DERIVED_ID',
          alias: 'BASE_ID',
          sourceType: 'COPY_VALUE',
          deriveSources: ['OTHER_ID'],
          codes: [code]
        } as unknown as VariableCodingData
      ]
    } as unknown as never);

    component.updateVariableLists();

    expect(component.problems).toEqual([]);
    expect(component.codingStatus['BASE_ID']).toBe('OK');
    expect(component.codingStatus['DERIVED_ID']).toBe('OK');
  });

  it('updateVariableLists should compute codingStatus ERROR/WARNING based on validate() problems', () => {
    const schemeVars: VariableCodingData[] = [
      {
        id: 'v1', alias: 'A', sourceType: 'BASE', codes: []
      } as unknown as VariableCodingData,
      {
        id: 'v2', alias: 'B', sourceType: 'BASE', codes: []
      } as unknown as VariableCodingData
    ];

    schemerService.setVarList([
      {
        id: 'v1',
        alias: 'A',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo,
      {
        id: 'v2',
        alias: 'B',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo
    ]);
    schemerService.setCodingScheme({ variableCodings: schemeVars } as unknown as never);

    const problems: CodingSchemeProblem[] = [
      { variableId: 'A', breaking: true } as unknown as CodingSchemeProblem,
      { variableId: 'B', breaking: false } as unknown as CodingSchemeProblem
    ];

    spyOn(CodingSchemeFactory, 'validate').and.returnValue(problems);

    component.updateVariableLists();

    expect(component.codingStatus['v1']).toBe('ERROR');
    expect(component.codingStatus['v2']).toBe('WARNING');
  });

  it('updateVariableLists should handle validate() throwing and set problems to []', () => {
    schemerService.setVarList([
      {
        id: 'v1',
        alias: 'A',
        type: 'string',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo
    ]);
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'v1', alias: 'A', sourceType: 'BASE', codes: []
      } as unknown as VariableCodingData]
    } as unknown as never);

    spyOn(CodingSchemeFactory, 'validate').and.throwError('boom');

    component.updateVariableLists();

    expect(component.problems).toEqual([]);
    expect(component.codingStatus['v1']).toBe('OK');
  });

  it('renameVarScheme should open error dialog when selected variable is BASE', () => {
    component.selectedCoding$.next({ id: 'v1', alias: 'A', sourceType: 'BASE' } as unknown as VariableCodingData);

    component.renameVarScheme();

    expect(messageDialog.open).toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
  });

  it('renameVarScheme should open error dialog when no variable is selected', () => {
    component.selectedCoding$.next(null);

    component.renameVarScheme();

    expect(messageDialog.open).toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
    expect(inputDialog.open).not.toHaveBeenCalled();
  });

  it('renameVarScheme should set alias and emit scheme change when dialog returns value and check passes', () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'd1', alias: 'Old', sourceType: 'DERIVE', codes: []
      } as unknown as VariableCodingData]
    } as unknown as never);

    const selected = (schemerService.codingScheme as unknown as
      { variableCodings: VariableCodingData[] }).variableCodings[0];
    component.selectedCoding$.next(selected);

    inputDialog.afterClosedValue = 'NewAlias';
    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    component.renameVarScheme();

    expect(selected.alias).toBe('NewAlias');
    expect(emitSpy).toHaveBeenCalled();
  });

  it('renameVarScheme should do nothing when dialog is cancelled', () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'd1', alias: 'Old', sourceType: 'DERIVE', codes: []
      } as unknown as VariableCodingData]
    } as unknown as never);

    const selected = (schemerService.codingScheme as unknown as
      { variableCodings: VariableCodingData[] }).variableCodings[0];
    component.selectedCoding$.next(selected);

    inputDialog.afterClosedValue = false;
    const updateSpy = spyOn(component, 'updateVariableLists');

    component.renameVarScheme();

    expect(selected.alias).toBe('Old');
    expect(updateSpy).not.toHaveBeenCalled();
    expect(emitSpy).not.toHaveBeenCalled();
    expect(messageDialog.open).not.toHaveBeenCalled();
  });

  it('renameVarScheme should show error when alias duplicate', () => {
    schemerService.setCodingScheme({
      variableCodings: [
        {
          id: 'd1', alias: 'Old', sourceType: 'DERIVE', codes: []
        } as unknown as VariableCodingData,
        {
          id: 'd2', alias: 'DupAlias', sourceType: 'DERIVE', codes: []
        } as unknown as VariableCodingData
      ]
    } as unknown as never);

    const selected = (schemerService.codingScheme as unknown as
      { variableCodings: VariableCodingData[] }).variableCodings[0];
    component.selectedCoding$.next(selected);

    inputDialog.afterClosedValue = 'DupAlias';

    component.renameVarScheme();

    expect(selected.alias).toBe('Old');
    expect(messageDialog.open).toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
    expect(messageDialog.open.calls.mostRecent().args[1].data.content)
      .toBe('data-error.variable-id.double');
  });

  it('renameVarScheme should explain invalid alias characters', () => {
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'd1', alias: 'Old', sourceType: 'DERIVE', codes: []
      } as unknown as VariableCodingData]
    } as unknown as never);

    const selected = (schemerService.codingScheme as unknown as
      { variableCodings: VariableCodingData[] }).variableCodings[0];
    component.selectedCoding$.next(selected);
    inputDialog.afterClosedValue = 'invalid.alias';

    component.renameVarScheme();

    expect(selected.alias).toBe('Old');
    expect(messageDialog.open.calls.mostRecent().args[0])
      .toBe(MessageDialogComponent);
    expect(messageDialog.open.calls.mostRecent().args[1].data.content)
      .toBe('data-error.variable-id.character');
  });

  it('renameVarScheme should reject changes without a coding scheme', () => {
    const selected = {
      id: 'd1', alias: 'Old', sourceType: 'DERIVE', codes: []
    } as unknown as VariableCodingData;
    component.selectedCoding$.next(selected);
    schemerService.setCodingScheme(null);
    inputDialog.afterClosedValue = 'NewAlias';
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    component.renameVarScheme();

    expect(selected.alias).toBe('Old');
    expect(messageDialog.open).toHaveBeenCalled();
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('exportVariable should show info dialog when no scheme', async () => {
    schemerService.setCodingScheme(null);
    await component.exportVariable();
    expect(messageDialog.open).toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
  });

  it('exportVariable should show info dialog when scheme has no variables', async () => {
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);
    await component.exportVariable();
    expect(messageDialog.open).toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
  });

  it('exportVariable should not save when selection dialog returns empty', async () => {
    spyOn(FileService, 'saveToFile');
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'v1', alias: 'A', sourceType: 'BASE', codes: []
      } as unknown as VariableCodingData]
    } as unknown as never);

    selectVariableDialog.afterClosedValue = [];
    await component.exportVariable();
    expect(FileService.saveToFile).not.toHaveBeenCalled();
  });

  it('exportVariable should not save when selection dialog returns a non-array value', async () => {
    spyOn(FileService, 'saveToFile');
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'v1', alias: 'A', sourceType: 'BASE', codes: []
      } as unknown as VariableCodingData]
    } as unknown as never);

    selectVariableDialog.afterClosedValue = 'A';
    await component.exportVariable();
    expect(FileService.saveToFile).not.toHaveBeenCalled();
  });

  it('exportVariable should not save when selected alias is unknown', async () => {
    spyOn(FileService, 'saveToFile');
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'v1', alias: 'A', sourceType: 'BASE', codes: []
      } as unknown as VariableCodingData]
    } as unknown as never);

    selectVariableDialog.afterClosedValue = ['Unknown'];
    await component.exportVariable();
    expect(FileService.saveToFile).not.toHaveBeenCalled();
  });

  it('exportVariable should save selected variable when chosen', async () => {
    const saveSpy = spyOn(FileService, 'saveToFile');
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'v1', alias: 'A', sourceType: 'BASE', codes: []
      } as unknown as VariableCodingData]
    } as unknown as never);

    selectVariableDialog.afterClosedValue = ['A'];
    await component.exportVariable();

    expect(saveSpy).toHaveBeenCalled();
    const [fileContent, filename] = saveSpy.calls.mostRecent().args;
    const payload = JSON.parse(fileContent);
    expect(payload).toEqual({
      type: 'iqb-variable-export',
      version: 1,
      variableId: 'v1',
      variableCoding: {
        id: 'v1',
        alias: 'A',
        sourceType: 'BASE',
        codes: []
      }
    });
    expect(filename).toBe('v1.variable.json');
  });

  it('importVariable should return early for RO', async () => {
    schemerService.userRole = 'RO';
    const loadSpy = spyOn(FileService, 'loadFile');
    await component.importVariable();
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('ignores a file import that finishes after the host replaces the scheme', async () => {
    schemerService.setCodingScheme({ variableCodings: [] });
    let resolveFile!: (value: string) => void;
    spyOn(FileService, 'loadFile').and.returnValue(new Promise(resolve => { resolveFile = resolve; }));
    const emit = spyOn(component.codingSchemeChanged, 'emit');
    const pending = component.importVariable();
    const replacement = { variableCodings: [CodingFactory.createCodingVariable('next_task')] };
    schemerService.setCodingScheme(replacement);
    resolveFile(JSON.stringify({
      type: 'iqb-variable-export',
      version: 1,
      variableCoding: CodingFactory.createCodingVariable('previous_task_import')
    }));
    await pending;
    expect(replacement.variableCodings.map(coding => coding.id)).toEqual(['next_task']);
    expect(emit).not.toHaveBeenCalled();
  });

  it('importVariable should show error when no scheme', async () => {
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme(null);
    await component.importVariable();
    expect(messageDialog.open).toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
  });

  it('importVariable should show error on invalid file format', async () => {
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);
    spyOn(FileService, 'loadFile').and.resolveTo('{"foo":1}');

    await component.importVariable();
    expect(messageDialog.open).toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
  });

  it('importVariable should show error when imported variable id is missing', async () => {
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);
    spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify({
      type: 'iqb-variable-export',
      version: 1,
      variableCoding: { alias: 'NO_ID', sourceType: 'BASE', codes: [] }
    }));

    await component.importVariable();

    expect(messageDialog.open).toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
  });

  it('importVariable should reject invalid derived identifiers without mutation', async () => {
    const existing = {
      id: 'keep', alias: 'Keep', sourceType: 'COPY_VALUE', codes: []
    } as unknown as VariableCodingData;
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({ variableCodings: [existing] });
    spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify({
      type: 'iqb-variable-export',
      version: 1,
      variableCoding: {
        id: 'new-derived',
        alias: '01.Text',
        sourceType: 'COPY_VALUE',
        codes: []
      }
    }));
    const updateSpy = spyOn(component, 'updateVariableLists');
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    await component.importVariable();

    expect(schemerService.codingScheme?.variableCodings).toEqual([existing]);
    expect(updateSpy).not.toHaveBeenCalled();
    expect(emitSpy).not.toHaveBeenCalled();
    const [, config] = messageDialog.open.calls.mostRecent().args;
    expect(config.data.content).toBe('schemer.import.invalid-identifiers');
  });

  it('importVariable should reject an invalid overwrite without mutation', async () => {
    const existing = {
      id: 'derived', alias: 'Valid', sourceType: 'COPY_VALUE', codes: []
    } as unknown as VariableCodingData;
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({ variableCodings: [existing] });
    spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify({
      type: 'iqb-variable-export',
      version: 1,
      variableCoding: {
        id: 'derived',
        alias: '',
        sourceType: 'COPY_VALUE',
        codes: []
      }
    }));
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    await component.importVariable();

    expect(schemerService.codingScheme?.variableCodings).toEqual([existing]);
    expect(emitSpy).not.toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0])
      .toBe(MessageDialogComponent);
  });

  it('importVariable should reject public identifier collisions', async () => {
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setVarList([{ id: 'public-id' } as VariableInfo]);
    schemerService.setCodingScheme({ variableCodings: [] });
    spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify({
      type: 'iqb-variable-export',
      version: 1,
      variableCoding: {
        id: 'derived',
        alias: 'PUBLIC-ID',
        sourceType: 'COPY_VALUE',
        codes: []
      }
    }));
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    await component.importVariable();

    expect(schemerService.codingScheme?.variableCodings).toEqual([]);
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('importVariable should show unknown error text for non-Error rejections', async () => {
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);
    const nonErrorRejection = 'boom' as unknown as Error;
    spyOn(FileService, 'loadFile').and.returnValue(Promise.reject(nonErrorRejection));

    await component.importVariable();

    const [, config] = messageDialog.open.calls.mostRecent().args;
    expect(config.data.content).toBe('schemer.import.error.unknown');
  });

  it('importVariable should overwrite existing var only when confirmed', async () => {
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'v1', alias: 'A', sourceType: 'BASE', codes: []
      } as unknown as VariableCodingData]
    } as unknown as never);

    const payload = {
      type: 'iqb-variable-export',
      version: 1,
      variableCoding: {
        id: 'v1', alias: 'A2', sourceType: 'BASE', codes: []
      }
    };
    spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify(payload));

    // cancel overwrite
    messageDialog.afterClosedValue = false;
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    await component.importVariable();
    expect((schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] })
      .variableCodings[0].alias).toBe('A');
    expect(emitSpy).not.toHaveBeenCalled();

    // confirm replacement
    messageDialog.afterClosedValue = true;
    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);
    await component.importVariable();
    expect((schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] })
      .variableCodings[0].alias).toBe('A2');
    expect(emitSpy).toHaveBeenCalled();
  });

  it('addVarScheme should show error when alias duplicate', () => {
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'existing', alias: 'DUP', sourceType: 'COPY_VALUE'
      } as VariableCodingData]
    });

    editSourceParametersDialog.afterClosedValue = {
      selfAlias: 'DUP',
      sourceType: 'SUM_SCORE',
      sourceParameters: { processing: [], solverExpression: '' },
      deriveSources: []
    };

    component.addVarScheme();
    expect(messageDialog.open).toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
  });

  it('addVarScheme should add new var scheme when ok', () => {
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);
    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    editSourceParametersDialog.afterClosedValue = {
      selfAlias: 'NEW',
      sourceType: 'SUM_SCORE',
      sourceParameters: { processing: [], solverExpression: '' },
      deriveSources: []
    };

    component.addVarScheme();

    const scheme = schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] };
    expect(scheme.variableCodings.some(v => v.alias === 'NEW')).toBeTrue();
  });

  it('addVarScheme should remove an empty alias collision before emitting', () => {
    const orphanEmptyBase: VariableCodingData = {
      id: 'orphan',
      alias: 'NEW',
      sourceType: 'BASE',
      label: 'orphan',
      codeModel: 'MANUAL_AND_RULES',
      manualInstruction: '',
      codes: [],
      processing: []
    } as unknown as VariableCodingData;
    const representedBase: VariableCodingData = {
      id: 'represented',
      alias: 'represented',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setVarList([{
      id: 'represented',
      alias: 'represented',
      type: 'string',
      format: '',
      multiple: false,
      nullable: false,
      values: [],
      valuePositionLabels: []
    } as unknown as VariableInfo]);
    schemerService.setCodingScheme({
      variableCodings: [orphanEmptyBase, representedBase]
    } as unknown as never);
    spyOn(Date.prototype, 'getTime').and.returnValue(123);
    spyOn(CodingSchemeFactory, 'validate')
      .and.returnValue([] as unknown as CodingSchemeProblem[]);
    let emittedCodings: Pick<VariableCodingData, 'id' | 'alias'>[] = [];
    component.codingSchemeChanged.subscribe(scheme => {
      emittedCodings = scheme?.variableCodings.map(({ id, alias }) => ({
        id,
        alias
      })) || [];
    });
    editSourceParametersDialog.afterClosedValue = {
      selfAlias: 'NEW',
      sourceType: 'SUM_SCORE',
      sourceParameters: { processing: [], solverExpression: '' },
      deriveSources: []
    };

    component.addVarScheme();

    expect(emittedCodings.map(({ id }) => id)).not.toContain('orphan');
    expect(emittedCodings).toContain({ id: 'd_123', alias: 'NEW' });
    expect(emittedCodings.filter(({ alias }) => alias === 'NEW').length)
      .toBe(1);
  });

  it('addVarScheme should reject a generated id collision without mutation', () => {
    const existing = {
      id: 'D_123', alias: 'EXISTING', sourceType: 'COPY_VALUE', codes: []
    } as unknown as VariableCodingData;
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({ variableCodings: [existing] });
    spyOn(Date.prototype, 'getTime').and.returnValue(123);
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    const updateSpy = spyOn(component, 'updateVariableLists');

    editSourceParametersDialog.afterClosedValue = {
      selfAlias: 'NEW',
      sourceType: 'SUM_SCORE',
      sourceParameters: { processing: [], solverExpression: '' },
      deriveSources: []
    };

    component.addVarScheme();

    expect(schemerService.codingScheme?.variableCodings).toEqual([existing]);
    expect(emitSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(messageDialog.open.calls.mostRecent().args[0])
      .toBe(MessageDialogComponent);
  });

  it('isEmptyVariableCoding should return false when label differs from id', () => {
    const coding = { id: 'x', label: 'Label', sourceType: 'BASE' } as unknown as VariableCodingData;
    expect(isEmptyVariableCoding(coding)).toBeFalse();
  });

  it('isEmptyVariableCoding should return false when processing/fragmenting/codes are present', () => {
    expect(isEmptyVariableCoding({
      id: 'x',
      label: 'x',
      sourceType: 'BASE',
      processing: ['SORT_ARRAY']
    } as unknown as VariableCodingData)).toBeFalse();

    expect(isEmptyVariableCoding({
      id: 'x',
      label: 'x',
      sourceType: 'BASE',
      fragmenting: 'f'
    } as unknown as VariableCodingData)).toBeFalse();

    expect(isEmptyVariableCoding({
      id: 'x',
      label: 'x',
      sourceType: 'BASE',
      codes: [{
        id: 1, type: 'FULL_CREDIT', label: '', score: 1
      }]
    } as unknown as VariableCodingData)).toBeFalse();
  });

  it('isEmptyVariableCoding should return false when manualInstruction is non-empty', () => {
    expect(isEmptyVariableCoding({
      id: 'x',
      label: 'x',
      sourceType: 'BASE',
      codeModel: 'MANUAL_AND_RULES',
      manualInstruction: 'something'
    } as unknown as VariableCodingData)).toBeFalse();
  });

  it('isEmptyVariableCoding should return false for an unsupported codeModel', () => {
    expect(isEmptyVariableCoding({
      id: 'x',
      label: 'x',
      sourceType: 'BASE',
      codeModel: 'AUTO'
    } as unknown as VariableCodingData)).toBeFalse();
  });

  it('isEmptyVariableCoding should return true for minimal empty coding', () => {
    expect(isEmptyVariableCoding({
      id: 'x',
      label: 'x',
      sourceType: 'BASE',
      codeModel: 'MANUAL_AND_RULES',
      manualInstruction: '',
      codes: [],
      processing: []
    } as unknown as VariableCodingData)).toBeTrue();
  });

  it('importVariable should add new variable when id does not exist', async () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    const updateSpy = spyOn(component, 'updateVariableLists');

    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);
    const payload = {
      type: 'iqb-variable-export',
      version: 1,
      variableCoding: {
        id: 'new1', alias: 'NEW1', sourceType: 'BASE', codes: []
      }
    };
    spyOn(FileService, 'loadFile').and.resolveTo(JSON.stringify(payload));
    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    await component.importVariable();

    const scheme = schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] };
    expect(scheme.variableCodings.some(v => v.id === 'new1')).toBeTrue();
    expect(updateSpy).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalled();
  });

  it('addVarScheme should do nothing if role is RO or scheme is missing', () => {
    schemerService.userRole = 'RO';
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);
    component.addVarScheme();
    expect(editSourceParametersDialog.open).not.toHaveBeenCalled();

    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme(null);
    component.addVarScheme();
    expect(editSourceParametersDialog.open).not.toHaveBeenCalled();
  });

  [undefined, null].forEach(result => {
    it(`addVarScheme ignores dismissed dialog result ${result}`, () => {
      schemerService.userRole = 'RW_MAXIMAL';
      schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);
      const emit = spyOn(component.codingSchemeChanged, 'emit');
      editSourceParametersDialog.afterClosedValue = result;
      component.addVarScheme();
      expect(schemerService.codingScheme?.variableCodings).toEqual([]);
      expect(emit).not.toHaveBeenCalled();
    });

    it(`renameVarScheme keeps the alias on dismissed dialog result ${result}`, () => {
      const coding = CodingFactory.createCodingVariable('derived');
      coding.sourceType = 'COPY_VALUE';
      coding.alias = 'KeepAlias';
      schemerService.setCodingScheme({ variableCodings: [coding] } as unknown as never);
      component.selectedCoding$.next(coding);
      inputDialog.afterClosedValue = result;
      const emit = spyOn(component.codingSchemeChanged, 'emit');
      component.renameVarScheme();
      expect(coding.alias).toBe('KeepAlias');
      expect(emit).not.toHaveBeenCalled();
      expect(messageDialog.open).not.toHaveBeenCalled();
    });
  });

  it('addVarScheme should do nothing when dialog result is false', () => {
    schemerService.userRole = 'RW_MAXIMAL';
    schemerService.setCodingScheme({ variableCodings: [] } as unknown as never);

    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    const updateSpy = spyOn(component, 'updateVariableLists');

    editSourceParametersDialog.afterClosedValue = false;
    component.addVarScheme();

    expect(emitSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('deleteVarScheme should remove selected variables and emit', () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    const updateSpy = spyOn(component, 'updateVariableLists').and.callThrough();

    schemerService.setCodingScheme({
      variableCodings: [
        {
          id: 'v1', alias: 'A', sourceType: 'BASE', codes: []
        } as unknown as VariableCodingData,
        {
          id: 'd1', alias: 'D', sourceType: 'DERIVE', codes: []
        } as unknown as VariableCodingData
      ]
    } as unknown as never);

    component.codingStatus = { v1: 'OK', d1: 'OK' };
    component.selectedCoding$
      .next((schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] }).variableCodings[1]);

    selectVariableDialog.afterClosedValue = ['D'];
    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    component.deleteVarScheme();

    const scheme = schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] };
    expect(scheme.variableCodings.some(v => v.id === 'd1')).toBeFalse();
    expect(component.selectedCoding$.getValue()?.id).toBe('v1');
    expect(updateSpy).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalled();
  });

  it('deleteVarScheme should not offer or remove protected external BASE variables', () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    const updateSpy = spyOn(component, 'updateVariableLists');

    schemerService.setVarList([
      {
        id: 'v1',
        alias: 'A',
        type: 'integer',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo
    ]);
    schemerService.setCodingScheme({
      variableCodings: [
        {
          id: 'v1', alias: 'A', sourceType: 'BASE', codes: []
        } as unknown as VariableCodingData,
        {
          id: 'd1', alias: 'D', sourceType: 'DERIVE', codes: []
        } as unknown as VariableCodingData
      ]
    } as unknown as never);

    selectVariableDialog.afterClosedValue = ['A'];

    component.deleteVarScheme();

    const dialogData = selectVariableDialog.open.calls.mostRecent().args[1]
      .data as { variables: VariableCodingData[] };
    expect(dialogData.variables.map(v => v.alias)).toEqual(['D']);

    const scheme = schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] };
    expect(scheme.variableCodings.some(v => v.id === 'v1')).toBeTrue();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('copyVarScheme should clone selected coding into target variable and emit', () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    const updateSpy = spyOn(component, 'updateVariableLists');

    const selected: VariableCodingData = {
      id: 's1',
      alias: 'S',
      sourceType: 'DERIVE',
      codes: [{
        id: 1, type: 'FULL_CREDIT', label: 'x', score: 1
      }]
    } as unknown as VariableCodingData;

    const target: VariableCodingData = {
      id: 't1',
      alias: 'T',
      sourceType: 'DERIVE',
      codes: []
    } as unknown as VariableCodingData;

    schemerService.setCodingScheme({ variableCodings: [selected, target] } as unknown as never);
    component.selectedCoding$.next(selected);

    selectVariableDialog.afterClosedValue = ['T'];
    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    component.copyVarScheme();

    const scheme = schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] };
    const updatedTarget = scheme.variableCodings.find(v => v.id === 't1') as unknown as { codes: unknown[] };
    expect(updatedTarget.codes.length).toBe(1);
    expect(updateSpy).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalled();
  });

  ['no-value', 'NO_VALUE'].forEach(type => {
    it(`does not add ${type} as an active base variable on a host update`, () => {
      const variables = JSON.parse(JSON.stringify([{ id: 'state', type }, { id: 'answer', type: 'INTEGER' }]));
      schemerService.setCodingScheme({ variableCodings: [] });
      schemerService.setVarList(variables);
      component.updateVariableLists();
      expect(schemerService.codingScheme?.variableCodings.map(coding => coding.id)).toEqual(['answer']);
      expect(schemerService.varList).toBe(variables);
      expect(schemerService.varList[0].type as string).toBe(type);
    });

    it(`activates ${type} using its original spelling and preserves extension fields`, () => {
      schemerService.setCodingScheme({
        variableCodings: [{
          id: 'state', alias: 'State', sourceType: 'BASE_NO_VALUE', codes: []
        }]
      });
      const original = {
        id: 'state', type, page: 'p1', visualAnchor: 'anchor', custom: { keep: true }
      };
      const variable: VariableInfo = JSON.parse(JSON.stringify(original));
      schemerService.setVarList([variable]);
      selectVariableDialog.afterClosedValue = ['State'];
      component.activateBaseNoValueVars();
      expect(schemerService.codingScheme?.variableCodings[0].sourceType).toBe('BASE');
      expect(variable.type as string).toBe(type === 'NO_VALUE' ? 'STRING' : 'string');
      expect(variable).toEqual(jasmine.objectContaining({
        page: original.page,
        visualAnchor: original.visualAnchor,
        custom: original.custom,
        multiple: true,
        nullable: true,
        values: [],
        valuePositionLabels: []
      }));
      expect(component.problems.filter(problem => problem.breaking)).toEqual([]);
    });
  });

  it('activates a frozen host entry and a missing variable together before emitting', () => {
    const state = Object.freeze({ id: 'state', type: 'NO_VALUE' as const, visualAnchor: 'anchor' });
    const hostVariables = Object.freeze([state]);
    schemerService.setVarList(hostVariables);
    schemerService.setCodingScheme({
      variableCodings: [
        { id: 'state', alias: 'State', sourceType: 'BASE_NO_VALUE' },
        { id: 'missing', sourceType: 'BASE_NO_VALUE' }
      ]
    });
    const emitted = jasmine.createSpy('emitted');
    component.codingSchemeChanged.subscribe(scheme => {
      emitted(scheme?.variableCodings.map(coding => coding.sourceType), component.varList.map(v => v.type));
    });

    selectVariableDialog.afterClosedValue = ['State', 'missing'];
    component.activateBaseNoValueVars();

    expect(emitted).toHaveBeenCalledOnceWith(['BASE', 'BASE'], ['STRING', 'STRING']);
    expect(component.varList[0]).toEqual(jasmine.objectContaining({ alias: 'State', visualAnchor: 'anchor' }));
    expect(hostVariables).toEqual([{ id: 'state', type: 'NO_VALUE', visualAnchor: 'anchor' }]);
    expect(component.problems.filter(problem => problem.breaking)).toEqual([]);
  });

  it('activates a frozen entry in a mutable list without replacing the host entry', () => {
    const state = Object.freeze({ id: 'state', type: 'NO_VALUE' as const });
    const hostVariables = [state];
    schemerService.setVarList(hostVariables);
    schemerService.setCodingScheme({ variableCodings: [{ id: 'state', sourceType: 'BASE_NO_VALUE' }] });
    const emitted = spyOn(component.codingSchemeChanged, 'emit');

    selectVariableDialog.afterClosedValue = ['state'];
    component.activateBaseNoValueVars();

    expect(component.varList[0].type).toBe('STRING');
    expect(hostVariables[0]).toBe(state);
    expect(state.type).toBe('NO_VALUE');
    expect(emitted).toHaveBeenCalledTimes(1);
  });

  it('keeps activation after rebinding a host record with read-only metadata', () => {
    const state = { id: 'state', type: 'NO_VALUE' as const };
    Object.defineProperty(state, 'visualAnchor', { value: 'anchor', enumerable: true });
    Object.defineProperty(state, 'id', { writable: false });
    component.varList = [state];
    schemerService.setCodingScheme({ variableCodings: [{ id: 'state', sourceType: 'BASE_NO_VALUE' }] });
    selectVariableDialog.afterClosedValue = ['state'];

    component.activateBaseNoValueVars();
    component.varList = [state];

    expect(component.varList[0]).toBe(state);
    expect(component.varList[0]).toEqual(jasmine.objectContaining({ type: 'STRING', visualAnchor: 'anchor' }));
    expect(schemerService.codingScheme?.variableCodings[0].sourceType).toBe('BASE');
  });

  it('uses the surrounding list spelling when activation needs a synthetic variable', () => {
    schemerService.setCodingScheme({
      variableCodings: [{ id: 'state', sourceType: 'BASE_NO_VALUE', codes: [] }]
    });
    schemerService.setVarList(JSON.parse(JSON.stringify([{ id: 'answer', type: 'STRING' }])));
    selectVariableDialog.afterClosedValue = ['state'];
    component.activateBaseNoValueVars();
    expect(schemerService.varList.find(variable => variable.id === 'state')?.type as string).toBe('STRING');
  });

  it('activateBaseNoValueVars should switch selected BASE_NO_VALUE vars to BASE and emit', () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    const updateSpy = spyOn(component, 'updateVariableLists').and.callThrough();

    schemerService.setCodingScheme({
      variableCodings: [
        {
          id: 'n1', alias: 'N1', sourceType: 'BASE_NO_VALUE', codes: []
        } as unknown as VariableCodingData
      ]
    } as unknown as never);
    schemerService.setVarList([]);

    selectVariableDialog.afterClosedValue = ['N1'];
    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    component.activateBaseNoValueVars();

    const scheme = schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] };
    expect(scheme.variableCodings.find(v => v.id === 'n1')?.sourceType).toBe('BASE');
    expect(schemerService.varList.some(v => v.id === 'n1')).toBeTrue();
    expect(component.selectedCoding$.getValue()?.id).toBe('n1');
    expect(updateSpy).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalled();
  });

  it('activateBaseNoValueVars should not duplicate an existing varList entry', () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');
    const updateSpy = spyOn(component, 'updateVariableLists');

    schemerService.setCodingScheme({
      variableCodings: [
        {
          id: 'radio_1', alias: '01', sourceType: 'BASE_NO_VALUE', codes: []
        } as unknown as VariableCodingData
      ]
    } as unknown as never);
    schemerService.setVarList([
      {
        id: 'radio_1',
        alias: '01',
        type: 'integer',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo
    ]);

    selectVariableDialog.afterClosedValue = ['01'];
    spyOn(CodingSchemeFactory, 'validate').and.returnValue([] as unknown as CodingSchemeProblem[]);

    component.activateBaseNoValueVars();

    const scheme = schemerService.codingScheme as unknown as { variableCodings: VariableCodingData[] };
    expect(scheme.variableCodings.find(v => v.id === 'radio_1')?.sourceType).toBe('BASE');
    expect(schemerService.varList.filter(v => v.id === 'radio_1').length).toBe(1);
    expect(updateSpy).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalled();
  });

  it('activateBaseNoValueVars should convert an existing no-value varList entry', () => {
    const emitSpy = spyOn(component.codingSchemeChanged, 'emit');

    schemerService.setCodingScheme({
      variableCodings: [
        {
          id: 'radio_1', alias: '01', sourceType: 'BASE_NO_VALUE', codes: []
        } as unknown as VariableCodingData
      ]
    } as unknown as never);
    schemerService.setVarList([
      {
        id: 'radio_1',
        alias: '01',
        type: 'no-value',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: []
      } as unknown as VariableInfo
    ]);

    selectVariableDialog.afterClosedValue = ['01'];

    component.activateBaseNoValueVars();

    const scheme = schemerService.codingScheme as unknown as {
      variableCodings: VariableCodingData[];
    };
    const variableInfo = schemerService.varList.find(v => v.id === 'radio_1');
    expect(scheme.variableCodings.find(v => v.id === 'radio_1')?.sourceType)
      .toBe('BASE');
    expect(variableInfo?.type).toBe('string');
    expect(variableInfo?.multiple).toBeTrue();
    expect(variableInfo?.nullable).toBeTrue();
    expect(schemerService.varList.filter(v => v.id === 'radio_1').length)
      .toBe(1);
    expect(component.problems.some(p => p.type === 'INVALID_SOURCE')).toBeFalse();
    expect(emitSpy).toHaveBeenCalled();
  });

  it('should keep an activated no-value variable valid after reload', () => {
    const originalVariableInfo = {
      id: 'marking-panel_1',
      alias: '_08_reached',
      type: 'no-value',
      format: '',
      multiple: false,
      nullable: false,
      values: [],
      valuePositionLabels: []
    } as unknown as VariableInfo;

    schemerService.setCodingScheme({
      variableCodings: [{
        id: 'marking-panel_1',
        alias: '_08_reached',
        sourceType: 'BASE_NO_VALUE',
        sourceParameters: {
          processing: ['TAKE_DISPLAYED_AS_VALUE_CHANGED']
        },
        codes: [{
          id: 0,
          type: 'INTENDED_INCOMPLETE',
          score: 0,
          label: '',
          manualInstruction: '',
          ruleSetOperatorAnd: false,
          ruleSets: []
        }]
      } as unknown as VariableCodingData]
    } as unknown as never);
    schemerService.setVarList([{ ...originalVariableInfo }]);
    selectVariableDialog.afterClosedValue = ['_08_reached'];

    component.activateBaseNoValueVars();

    const persistedScheme = JSON.parse(JSON.stringify(
      schemerService.codingScheme
    ));
    schemerService.setCodingScheme(persistedScheme);
    schemerService.setVarList([{ ...originalVariableInfo }]);
    component.updateVariableLists();

    expect(
      schemerService.codingScheme?.variableCodings[0].sourceType
    ).toBe('BASE');
    expect(component.problems.some(p => p.type === 'INVALID_SOURCE')).toBeFalse();
  });

  it('showCodingScheme should do nothing when codingScheme is null', () => {
    schemerService.setCodingScheme(null);
    component.showCodingScheme();
    expect(dialog.open).not.toHaveBeenCalled();
  });
});
