import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';

import { TranslateFakeLoader, TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';

import { VariableCodingData } from '@iqbspecs/coding-scheme/coding-scheme.interface';
import { CodingFactory } from '@iqb/responses/coding-factory';

import { VarCodingComponent } from './var-coding.component';
import { SchemerService } from '../services/schemer.service';
import { DEFAULT_RESIDUAL_MANUAL_INSTRUCTION } from '../services/schemer-code-ops';
import { MessageDialogComponent } from '../dialogs/message-dialog.component';
import { MATH_TABLE_GENERAL_MANUAL_INSTRUCTION } from './dialogs/math-table-coding-generator';

describe('VarCodingComponent', () => {
  let component: VarCodingComponent;
  let fixture: ComponentFixture<VarCodingComponent>;
  let dialogOpenSpy: jasmine.Spy;
  let schemerService: SchemerService;
  let addCodeSpy: jasmine.Spy;
  let canPasteSpy: jasmine.Spy;
  let getPasteWarningsSpy: jasmine.Spy;
  let getCodingProblemsSpy: jasmine.Spy;
  let pasteSpy: jasmine.Spy;
  let sortCodesSpy: jasmine.Spy;
  let getAliasSpy: jasmine.Spy;
  let setCodingToTextModeSpy: jasmine.Spy;
  let isProtectedBaseVariableSpy: jasmine.Spy;

  it('describes CONCAT_CODE partials with x in the saved parameter summary', () => {
    component.varCoding = { id: 'derived', sourceType: 'CONCAT_CODE', codes: [] };
    expect(component.processingLabelKey('TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL'))
      .toBe('derive-processing.TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL_CONCAT_CODE');
    component.varCoding = { id: 'derived', sourceType: 'SUM_SCORE', codes: [] };
    expect(component.processingLabelKey('TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL'))
      .toBe('derive-processing.TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL');
  });

  beforeEach(async () => {
    dialogOpenSpy = jasmine.createSpy('open').and.returnValue({
      afterClosed: () => of(false)
    });

    addCodeSpy = jasmine.createSpy('addCode');
    canPasteSpy = jasmine.createSpy('canPasteSingleCodeInto');
    getPasteWarningsSpy = jasmine.createSpy('getPasteSingleCodeWarningKeys').and.returnValue([]);
    getCodingProblemsSpy = jasmine.createSpy('getCodingProblemsForVarCoding').and.returnValue([]);
    pasteSpy = jasmine.createSpy('pasteSingleCode');
    sortCodesSpy = jasmine.createSpy('sortCodes');
    getAliasSpy = jasmine.createSpy('getVariableAliasById').and.callFake((id: string) => `${id}_ALIAS`);
    setCodingToTextModeSpy = jasmine.createSpy('setCodingToTextMode');
    isProtectedBaseVariableSpy = jasmine.createSpy('isProtectedBaseVariable').and.returnValue(false);
    await TestBed.configureTestingModule({
      imports: [
        VarCodingComponent,
        TranslateModule.forRoot({
          loader: {
            provide: TranslateLoader,
            useClass: TranslateFakeLoader
          }
        })
      ],
      providers: [
        {
          provide: MatDialog,
          useValue: {
            open: dialogOpenSpy
          }
        },
        {
          provide: SchemerService,
          useValue: {
            userRole: 'RW_MAXIMAL',
            varList: [],
            codingScheme: { variableCodings: [{ id: 'b1', sourceType: 'BASE' }, { id: 'b2', sourceType: 'BASE' }] },
            codingToTextMode: 'EXTENDED',
            getVarInfoByCoding: jasmine.createSpy('getVarInfoByCoding').and.returnValue(undefined),
            getBaseVarsList: jasmine.createSpy('getBaseVarsList').and.returnValue([]),
            addCode: addCodeSpy,
            canPasteSingleCodeInto: canPasteSpy,
            getPasteSingleCodeWarningKeys: getPasteWarningsSpy,
            getCodingProblemsForVarCoding: getCodingProblemsSpy,
            pasteSingleCode: pasteSpy,
            sortCodes: sortCodesSpy,
            getVariableAliasById: getAliasSpy,
            getVariableAliasByIdListString: (ids: string[]) => ids.join(', '),
            setCodingToTextMode: setCodingToTextModeSpy,
            isProtectedBaseVariable: isProtectedBaseVariableSpy
          }
        }
      ]
    })
      .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(VarCodingComponent);
    component = fixture.componentInstance;
    schemerService = TestBed.inject(SchemerService);
    fixture.detectChanges();
  });

  it('wipeInstructions should clear manualInstruction and emit varCodingChanged', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      manualInstruction: '<p>text</p>',
      codes: []
    } as unknown as VariableCodingData;
    component.wipeInstructions();

    expect(component.varCoding?.manualInstruction).toBe('');
    expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
  });

  it('reports input changes immediately instead of dropping them on teardown', () => {
    component.varCoding = CodingFactory.createCodingVariable('a');
    const emit = spyOn(component.varCodingChanged, 'emit');
    component.lastChangeFrom$.next('label');
    expect(emit).toHaveBeenCalledOnceWith(component.varCoding);
  });

  it('closes a pending instruction dialog when the selected coding changes', () => {
    const result = new Subject<string>();
    const close = jasmine.createSpy('close');
    dialogOpenSpy.and.returnValue({ afterClosed: () => result, close });
    const first = CodingFactory.createCodingVariable('first');
    const second = CodingFactory.createCodingVariable('second');
    component.varCoding = first;
    component.editTextDialog_manualInstruction();
    component.varCoding = second;
    result.next('<p>Only for first</p>');
    expect(close).toHaveBeenCalled();
    expect(first.manualInstruction).toBe('');
    expect(second.manualInstruction).toBe('');
  });

  it('ignores a deactivation confirmation after the host replaces the scheme', () => {
    const result = new Subject<boolean>();
    dialogOpenSpy.and.returnValue({ afterClosed: () => result, close: jasmine.createSpy('close') });
    const first = CodingFactory.createCodingVariable('first');
    Object.assign(schemerService, {
      codingScheme: { variableCodings: [first, CodingFactory.createCodingVariable('other')] }
    });
    component.varCoding = first;
    component.deactivateBaseVar();
    const second = CodingFactory.createCodingVariable('second');
    const replacement = { variableCodings: [second, CodingFactory.createCodingVariable('another')] };
    Object.assign(schemerService, { codingScheme: replacement });
    component.varCoding = second;
    const emit = spyOn(component.varCodingChanged, 'emit');
    result.next(true);
    expect(replacement.variableCodings).toContain(second);
    expect(second.sourceType).toBe('BASE');
    expect(emit).not.toHaveBeenCalled();
  });

  it('ignores a pending instruction result after write access is revoked', () => {
    const result = new Subject<string>();
    dialogOpenSpy.and.returnValue({ afterClosed: () => result, close: jasmine.createSpy('close') });
    component.varCoding = CodingFactory.createCodingVariable('first');
    component.editTextDialog_manualInstruction();
    Object.assign(schemerService, { userRole: 'RO' });
    result.next('<p>Late write</p>');
    expect(component.varCoding.manualInstruction).toBe('');
  });

  it('shows missing sources without changing the dependent coding or hiding its editor', () => {
    const coding: VariableCodingData = {
      id: 'derived',
      alias: 'sum',
      sourceType: 'SUM_SCORE',
      deriveSources: ['removed', 'b1'],
      manualInstruction: 'Keep these instructions',
      codes: []
    };
    fixture.componentRef.setInput('varCoding', coding);
    fixture.detectChanges();
    expect(component.missingSources).toEqual(['removed']);
    expect(fixture.nativeElement.querySelector('.missing-source-notice').textContent).toContain('removed');
    expect(fixture.nativeElement.querySelector('.editor-header')).not.toBeNull();
    expect(coding.deriveSources).toEqual(['removed', 'b1']);
    expect(coding.manualInstruction).toBe('Keep these instructions');
  });

  it('does not claim sources are missing when a standalone coding has no complete scheme context', () => {
    Object.defineProperty(schemerService, 'codingScheme', { value: null });
    component.varCoding = { id: 'derived', sourceType: 'COPY_VALUE', deriveSources: ['external-source'] };
    expect(component.missingSources).toEqual([]);
  });

  it('explains that a missing SOLVER source also requires checking formula references and the calculation', () => {
    fixture.componentRef.setInput('varCoding', {
      id: 'derived',
      sourceType: 'SOLVER',
      deriveSources: ['removed'],
      codes: [],
      // eslint-disable-next-line no-template-curly-in-string
      sourceParameters: { processing: [], solverExpression: '${removed} + 1' }
    });
    fixture.detectChanges();
    const notice = fixture.nativeElement.querySelector('.missing-source-notice').textContent;
    expect(notice).toContain('Formelausdruck');
    expect(notice).toContain('Testen');
  });

  it('varCoding setter should add default manualInstruction to SOLVER RESIDUAL_AUTO codes', () => {
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'SOLVER',
      codes: [
        {
          id: 0,
          type: 'RESIDUAL_AUTO',
          label: '',
          score: 0,
          manualInstruction: ''
        }
      ]
    } as unknown as VariableCodingData;

    expect(component.varCoding?.codes?.[0].manualInstruction).toBe(
      DEFAULT_RESIDUAL_MANUAL_INSTRUCTION
    );
  });

  it('smartSchemer without ctrlKey should ignore false/null/undefined dialog results', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      manualInstruction: '<p>existing note</p>',
      codes: []
    } as unknown as VariableCodingData;

    const snapshot = JSON.stringify(component.varCoding);

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(false) });
    component.smartSchemer({ ctrlKey: false } as unknown as MouseEvent);
    expect(JSON.stringify(component.varCoding)).toBe(snapshot);
    expect(emitSpy).not.toHaveBeenCalled();

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(null) });
    component.smartSchemer({ ctrlKey: false } as unknown as MouseEvent);
    expect(JSON.stringify(component.varCoding)).toBe(snapshot);
    expect(emitSpy).not.toHaveBeenCalled();

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(undefined) });
    component.smartSchemer({ ctrlKey: false } as unknown as MouseEvent);
    expect(JSON.stringify(component.varCoding)).toBe(snapshot);
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('editSourceParameters should not open dialog if userRole is RO', () => {
    (schemerService as unknown as { userRole: string }).userRole = 'RO';
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      sourceParameters: {},
      deriveSources: []
    } as unknown as VariableCodingData;

    component.editSourceParameters();

    expect(dialogOpenSpy).not.toHaveBeenCalled();
  });

  it('should update hasResidualAutoCode and hasIntendedIncompleteAutoCode when varCoding is set', () => {
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      codes: [
        {
          id: 1, type: 'RESIDUAL_AUTO', label: '', score: 0
        },
        {
          id: 2, type: 'INTENDED_INCOMPLETE', label: '', score: 0
        }
      ]
    } as unknown as VariableCodingData;

    expect(component.hasResidualAutoCode).toBeTrue();
    expect(component.hasIntendedIncompleteAutoCode).toBeTrue();

    component.varCoding = null;
    expect(component.hasResidualAutoCode).toBeFalse();
    expect(component.hasIntendedIncompleteAutoCode).toBeFalse();
  });

  it('canPasteSingleCode should return false if varCoding/codes missing and defer to service otherwise', () => {
    component.varCoding = null;
    expect(component.canPasteSingleCode()).toBeFalse();

    component.varCoding = { id: 'v1', alias: 'A', sourceType: 'BASE' } as unknown as VariableCodingData;
    expect(component.canPasteSingleCode()).toBeFalse();

    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    canPasteSpy.and.returnValue(true);
    expect(component.canPasteSingleCode()).toBeTrue();
    expect(canPasteSpy).toHaveBeenCalled();
  });

  it('addCode should open MessageDialog on error string result', () => {
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    addCodeSpy.and.returnValue('code.error-message.no-access');

    component.addCode('FULL_CREDIT');

    expect(dialogOpenSpy).toHaveBeenCalled();
  });

  it('passes multiple-value metadata when adding a code', () => {
    component.varCoding = { id: 'v1', codes: [] } as unknown as VariableCodingData;
    component.varInfo = { id: 'v1', multiple: true } as typeof component.varInfo;
    addCodeSpy.and.returnValue('code.error-message.no-access');
    component.addCode('NO_CREDIT');
    expect(addCodeSpy).toHaveBeenCalledWith(component.varCoding.codes, 'NO_CREDIT', true);
  });

  it('addCode should emit varCodingChanged on success and update residual flags', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    addCodeSpy.and.callFake((codeList: unknown[]) => {
      codeList.push({
        id: 0, type: 'RESIDUAL_AUTO', label: '', score: 0
      });
      return codeList[0];
    });

    component.addCode('RESIDUAL_AUTO');

    expect(component.hasResidualAutoCode).toBeTrue();
    expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
  });

  it('pasteSingleCode should show MessageDialog on error string and emit on success', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    pasteSpy.and.returnValue('code.error-message.nothing-to-paste');
    component.pasteSingleCode();
    expect(dialogOpenSpy).toHaveBeenCalled();

    dialogOpenSpy.calls.reset();
    pasteSpy.and.callFake((codeList: unknown[]) => {
      codeList.push({
        id: 1, type: 'FULL_CREDIT', label: '', score: 1
      });
      return codeList[0];
    });

    component.pasteSingleCode();
    expect(dialogOpenSpy).not.toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
  });

  it('pasteSingleCode should ask for confirmation before pasting incompatible copied codes', () => {
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;
    getPasteWarningsSpy.and.returnValue(['code.paste-warning.numeric-rule']);

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(false) });
    component.pasteSingleCode();
    expect(dialogOpenSpy).toHaveBeenCalled();
    expect(pasteSpy).not.toHaveBeenCalled();

    dialogOpenSpy.calls.reset();
    pasteSpy.calls.reset();
    dialogOpenSpy.and.returnValue({ afterClosed: () => of(undefined) });
    component.pasteSingleCode();
    expect(dialogOpenSpy).toHaveBeenCalled();
    expect(pasteSpy).not.toHaveBeenCalled();

    dialogOpenSpy.calls.reset();
    pasteSpy.calls.reset();
    dialogOpenSpy.and.returnValue({ afterClosed: () => of(true) });
    pasteSpy.and.callFake((codeList: unknown[]) => {
      codeList.push({
        id: 1, type: 'FULL_CREDIT', label: '', score: 1
      });
      return codeList[0];
    });

    component.pasteSingleCode();
    expect(dialogOpenSpy).toHaveBeenCalled();
    expect(pasteSpy).toHaveBeenCalledWith(component.varCoding.codes);
  });

  it('pasteSingleCode should show validation warning when paste creates new coding problems', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;
    getCodingProblemsSpy.and.returnValues(
      [],
      [{
        variableId: 'A',
        variableLabel: 'A',
        type: 'RULE_PARAMETER_INVALID',
        breaking: true,
        code: '1'
      }]
    );
    pasteSpy.and.callFake((codeList: unknown[]) => {
      codeList.push({
        id: 1, type: 'FULL_CREDIT', label: '', score: 1
      });
      return codeList[0];
    });

    component.pasteSingleCode();

    expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
    expect(dialogOpenSpy).toHaveBeenCalled();
    expect(dialogOpenSpy.calls.mostRecent().args[1].data.content).toContain(
      'coding-problem.RULE_PARAMETER_INVALID'
    );
  });

  it('pasteSingleCode should not show validation warning for unchanged existing coding problems', () => {
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;
    const existingProblem = {
      variableId: 'A',
      variableLabel: 'A',
      type: 'RULE_PARAMETER_INVALID',
      breaking: true,
      code: '1'
    };
    getCodingProblemsSpy.and.returnValues([existingProblem], [existingProblem]);
    pasteSpy.and.callFake((codeList: unknown[]) => {
      codeList.push({
        id: 1, type: 'FULL_CREDIT', label: '', score: 1
      });
      return codeList[0];
    });

    component.pasteSingleCode();

    expect(dialogOpenSpy).not.toHaveBeenCalled();
  });

  it('smartSchemer ctrlKey should infer code types from labels, sort codes and emit', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      codes: [
        {
          id: 1, type: 'UNSET', label: 'teilweise richtig', score: 0
        },
        {
          id: 2, type: null, label: 'Richtig', score: 0
        },
        {
          id: 3, type: 'UNSET', label: 'falsch', score: 0
        }
      ]
    } as unknown as VariableCodingData;

    component.smartSchemer({ ctrlKey: true } as unknown as MouseEvent);

    const codes = component.varCoding?.codes as unknown as { type: string; label: string }[];
    expect(codes[0].type).toBe('PARTIAL_CREDIT');
    expect(codes[1].type).toBe('FULL_CREDIT');
    expect(codes[2].type).toBe('NO_CREDIT');
    expect(codes.map(c => c.label)).toEqual(['', '', '']);

    expect(sortCodesSpy).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
  });

  it('editTextDialog_manualInstruction should ignore undefined/false and apply string result', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      manualInstruction: 'old',
      codes: []
    } as unknown as VariableCodingData;

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(undefined) });
    component.editTextDialog_manualInstruction();
    expect(component.varCoding?.manualInstruction).toBe('old');
    expect(emitSpy).not.toHaveBeenCalled();

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(false) });
    component.editTextDialog_manualInstruction();
    expect(component.varCoding?.manualInstruction).toBe('old');
    expect(emitSpy).not.toHaveBeenCalled();

    dialogOpenSpy.and.returnValue({ afterClosed: () => of('<p>new</p>') });
    component.editTextDialog_manualInstruction();
    expect(component.varCoding?.manualInstruction).toBe('<p>new</p>');
    expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
  });

  it('codingAsText should map deriveSources to aliases and set codingToTextMode when dialog returns a string', () => {
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'DERIVE',
      deriveSources: ['x1', 'x2'],
      codes: []
    } as unknown as VariableCodingData;

    dialogOpenSpy.calls.reset();
    setCodingToTextModeSpy.calls.reset();
    dialogOpenSpy.and.returnValue({ afterClosed: () => of('SHORT') });

    component.codingAsText();

    expect(dialogOpenSpy).toHaveBeenCalled();
    const config = dialogOpenSpy.calls.mostRecent().args[1] as { data: { varCoding: { deriveSources: string[] } } };
    expect(config.data.varCoding.deriveSources).toEqual(['x1_ALIAS', 'x2_ALIAS']);
    expect(setCodingToTextModeSpy).toHaveBeenCalledWith('SHORT');
  });

  it('codingAsText should not set codingToTextMode when dialog result is not a string', () => {
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'DERIVE',
      deriveSources: ['x1'],
      codes: []
    } as unknown as VariableCodingData;

    setCodingToTextModeSpy.calls.reset();
    dialogOpenSpy.and.returnValue({ afterClosed: () => of(false) });
    component.codingAsText();
    expect(setCodingToTextModeSpy).not.toHaveBeenCalled();

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(undefined) });
    component.codingAsText();
    expect(setCodingToTextModeSpy).not.toHaveBeenCalled();
  });

  it('deactivateBaseVar should open confirm only if more than one BASE var exists', () => {
    component.varCoding = {
      id: 'b1',
      alias: 'B1',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    dialogOpenSpy.calls.reset();

    // ensure only 1 BASE var => no dialog
    (schemerService as unknown as { codingScheme: { variableCodings: unknown[] } }).codingScheme = {
      variableCodings: [{ id: 'b1', sourceType: 'BASE' }]
    };
    component.deactivateBaseVar();
    expect(dialogOpenSpy).not.toHaveBeenCalled();
  });

  it('deactivateBaseVar should allow protected external BASE variables to become no-value', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    const noValue = { id: 'b1', sourceType: 'BASE_NO_VALUE', codes: [] } as unknown as VariableCodingData;
    const createSpy = spyOn(CodingFactory, 'createBaseCodingVariable').and.returnValue(noValue as never);

    component.varCoding = {
      id: 'b1',
      alias: 'B1',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    (schemerService as unknown as { codingScheme: { variableCodings: VariableCodingData[] } }).codingScheme = {
      variableCodings: [
        component.varCoding,
        {
          id: 'b2', alias: 'B2', sourceType: 'BASE', codes: []
        } as unknown as VariableCodingData
      ]
    };

    isProtectedBaseVariableSpy.and.returnValue(true);
    dialogOpenSpy.calls.reset();
    dialogOpenSpy.and.returnValue({ afterClosed: () => of(true) });

    component.deactivateBaseVar();

    const scheme = (schemerService as unknown as
      { codingScheme: { variableCodings: VariableCodingData[] } }).codingScheme;
    expect(dialogOpenSpy).toHaveBeenCalled();
    expect(createSpy).toHaveBeenCalledWith('b1', 'BASE_NO_VALUE');
    expect(scheme.variableCodings.some(v => v.id === 'b1' && v.sourceType === 'BASE')).toBeFalse();
    expect(scheme.variableCodings.some(v => v.id === 'b1' &&
      (v as unknown as { sourceType: string }).sourceType === 'BASE_NO_VALUE')).toBeTrue();
    expect(emitSpy).toHaveBeenCalledWith(noValue);
    expect(component.varCoding).toBeNull();
  });

  it('deactivateBaseVar should replace BASE var with no-value coding when confirmed', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    const noValue = { id: 'b1', sourceType: 'BASE_NO_VALUE', codes: [] } as unknown as VariableCodingData;
    const createSpy = spyOn(CodingFactory, 'createBaseCodingVariable').and.returnValue(noValue as never);

    component.varCoding = {
      id: 'b1',
      alias: 'B1',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    (schemerService as unknown as { codingScheme: { variableCodings: VariableCodingData[] } }).codingScheme = {
      variableCodings: [
        component.varCoding,
        {
          id: 'b2', alias: 'B2', sourceType: 'BASE', codes: []
        } as unknown as VariableCodingData
      ]
    };

    dialogOpenSpy.calls.reset();
    dialogOpenSpy.and.returnValue({ afterClosed: () => of(true) });

    component.deactivateBaseVar();

    const scheme = (schemerService as unknown as
      { codingScheme: { variableCodings: VariableCodingData[] } }).codingScheme;
    expect(createSpy).toHaveBeenCalledWith('b1', 'BASE_NO_VALUE');
    expect(scheme.variableCodings.some(v => v.id === 'b1' && v.sourceType === 'BASE')).toBeFalse();
    expect(scheme.variableCodings.some(v => v.id === 'b1' &&
      (v as unknown as { sourceType: string }).sourceType === 'BASE_NO_VALUE')).toBeTrue();
    expect(emitSpy).toHaveBeenCalledWith(noValue);
    expect(component.varCoding).toBeNull();
  });

  [undefined, null].forEach(result => {
    it(`deactivateBaseVar preserves the entire coding on dismissal ${result}`, () => {
      const first = CodingFactory.createCodingVariable('b1');
      first.manualInstruction = '<p>Keep instruction</p>';
      first.codes = [{
        id: 0, type: 'FULL_CREDIT', score: 0, label: 'Keep code'
      }];
      const second = CodingFactory.createCodingVariable('b2');
      component.varCoding = first;
      schemerService.codingScheme!.variableCodings = [first, second];
      const before = JSON.stringify(schemerService.codingScheme);
      const emit = spyOn(component.varCodingChanged, 'emit');
      dialogOpenSpy.and.returnValue({ afterClosed: () => of(result) });
      component.deactivateBaseVar();
      expect(JSON.stringify(schemerService.codingScheme)).toBe(before);
      expect(component.varCoding).toBe(first);
      expect(emit).not.toHaveBeenCalled();
    });

    it(`source parameters and instruction survive dismissed result ${result}`, () => {
      component.varCoding = CodingFactory.createCodingVariable('b1');
      component.varCoding.manualInstruction = 'Keep';
      const before = JSON.stringify(component.varCoding);
      const emit = spyOn(component.varCodingChanged, 'emit');
      dialogOpenSpy.and.returnValue({ afterClosed: () => of(result) });
      component.editSourceParameters();
      component.editTextDialog_manualInstruction();
      expect(JSON.stringify(component.varCoding)).toBe(before);
      expect(emit).not.toHaveBeenCalled();
    });
  });

  it('deactivateBaseVar should do nothing when confirm dialog is cancelled', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    const createSpy = spyOn(CodingFactory, 'createBaseCodingVariable');

    component.varCoding = {
      id: 'b1',
      alias: 'B1',
      sourceType: 'BASE',
      codes: []
    } as unknown as VariableCodingData;

    const original = component.varCoding;
    (schemerService as unknown as { codingScheme: { variableCodings: VariableCodingData[] } }).codingScheme = {
      variableCodings: [
        component.varCoding,
        {
          id: 'b2', alias: 'B2', sourceType: 'BASE', codes: []
        } as unknown as VariableCodingData
      ]
    };

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(false) });
    component.deactivateBaseVar();

    expect(createSpy).not.toHaveBeenCalled();
    expect(emitSpy).not.toHaveBeenCalled();
    expect(component.varCoding).toBe(original);
  });

  it('smartSchemer should use generated MathTable instructions when no general instructions exist', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      manualInstruction: '',
      codes: []
    } as unknown as VariableCodingData;

    dialogOpenSpy.and.returnValue({
      afterClosed: () => of({
        processing: ['SORT_ARRAY'],
        fragmenting: 'x',
        manualInstruction: MATH_TABLE_GENERAL_MANUAL_INSTRUCTION,
        codeModel: 'SOME',
        codes: [{
          id: 0, type: 'RESIDUAL_AUTO', label: '', score: 0
        }]
      })
    });

    component.smartSchemer({ ctrlKey: false } as unknown as MouseEvent);

    expect(component.varCoding?.processing).toEqual(['SORT_ARRAY']);
    expect(component.varCoding?.manualInstruction).toBe(MATH_TABLE_GENERAL_MANUAL_INSTRUCTION);
    expect(component.hasResidualAutoCode).toBeTrue();
    expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
  });

  [
    { generatedInstruction: '', description: 'empty generated instructions' },
    { generatedInstruction: MATH_TABLE_GENERAL_MANUAL_INSTRUCTION, description: 'generated MathTable instructions' }
  ].forEach(({ generatedInstruction, description }) => {
    it(`smartSchemer should preserve existing general instructions with ${description}`, () => {
      const emitSpy = spyOn(component.varCodingChanged, 'emit');
      component.varCoding = {
        id: 'v1',
        alias: 'A',
        sourceType: 'BASE',
        manualInstruction: '<p>Existing <strong>rich text</strong> note</p>',
        codes: []
      } as unknown as VariableCodingData;

      dialogOpenSpy.and.returnValue({
        afterClosed: () => of({
          processing: [],
          fragmenting: '',
          manualInstruction: generatedInstruction,
          codeModel: 'MANUAL_AND_RULES',
          codes: [{ id: 1, type: 'FULL_CREDIT' }]
        })
      });

      component.smartSchemer({ ctrlKey: false } as unknown as MouseEvent);

      expect(component.varCoding?.manualInstruction).toBe(
        '<p>Existing <strong>rich text</strong> note</p>'
      );
      expect(component.varCoding?.codes?.length).toBe(1);
      expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
    });
  });

  [
    {
      existing: '<p style="margin-bottom: 0px;"></p>',
      description: 'empty styled paragraph',
      hasContent: false
    },
    {
      existing: '<p>&nbsp;<br></p>',
      description: 'whitespace-only paragraph',
      hasContent: false
    },
    {
      existing: '<p><img src="data:image/png;base64,AA=="></p>',
      description: 'image-only note',
      hasContent: true
    },
    {
      existing: '<p><span class="iqb-math-formula" data-latex="x"></span></p>',
      description: 'formula-only note',
      hasContent: true
    }
  ].forEach(({ existing, description, hasContent }) => {
    it(`smartSchemer should handle ${description} when applying generated MathTable instructions`, () => {
      component.varCoding = {
        id: 'v1',
        alias: 'A',
        sourceType: 'BASE',
        manualInstruction: existing,
        codes: []
      } as unknown as VariableCodingData;
      dialogOpenSpy.and.returnValue({
        afterClosed: () => of({
          processing: [],
          fragmenting: '',
          manualInstruction: MATH_TABLE_GENERAL_MANUAL_INSTRUCTION,
          codeModel: 'MANUAL_ONLY',
          codes: []
        })
      });

      component.smartSchemer({ ctrlKey: false } as unknown as MouseEvent);

      expect(component.varCoding?.manualInstruction).toBe(
        hasContent ? existing : MATH_TABLE_GENERAL_MANUAL_INSTRUCTION
      );
    });
  });

  it('editSourceParameters should refresh generation values immediately after enabling partial credit', () => {
    const bases: VariableCodingData[] = ['b1', 'b2'].map(id => ({
      id, sourceType: 'BASE', codes: [{ id: 0, type: 'RESIDUAL_AUTO', score: 0 }]
    }));
    const derived: VariableCodingData = {
      id: 'derived',
      alias: 'derived',
      sourceType: 'CONCAT_CODE',
      deriveSources: ['b1', 'b2'],
      sourceParameters: { processing: [] },
      codes: []
    };
    const actualService = new SchemerService();
    const scheme = { variableCodings: [...bases, derived] };
    actualService.setCodingScheme(scheme as never);
    (schemerService as unknown as { codingScheme: typeof scheme }).codingScheme = scheme;
    schemerService.getVarInfoByCoding = coding => actualService.getVarInfoByCoding(coding);
    component.varCoding = derived;
    component.updateVarInfo();
    expect(component.varInfo?.values?.map(value => value.value)).toEqual(['0_0']);
    dialogOpenSpy.and.returnValue({
      afterClosed: () => of({
        selfAlias: 'derived',
        sourceType: 'CONCAT_CODE',
        deriveSources: ['b1', 'b2'],
        sourceParameters: { processing: ['TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL'] }
      })
    });
    component.editSourceParameters();
    expect(component.varInfo?.values?.map(value => value.value)).toEqual(['0_0', '0_x', 'x_0']);
  });

  describe('switching a copied value to another source', () => {
    const sourceChange = (multiple: boolean, confirm: boolean | Subject<boolean>, hasReferences = true) => {
      const coding: VariableCodingData = {
        id: 'copy',
        sourceType: 'COPY_VALUE',
        deriveSources: ['b1'],
        codes: [
          {
            id: 1,
            ruleSets: [{
              valueArrayPos: hasReferences ? 'ANY' : undefined,
              rules: [{ method: 'MATCH', parameters: ['X'] }]
            }]
          },
          {
            id: 2,
            ruleSets: hasReferences ? [{ valueArrayPos: 0, rules: [] }, { valueArrayPos: 'ANY_OPEN', rules: [] }] : []
          }
        ]
      };
      (schemerService.getVarInfoByCoding as jasmine.Spy).and.callFake((source: VariableCodingData) => ({
        multiple: source.deriveSources?.[0] === 'b1' || multiple
      }));
      component.varCoding = coding;
      component.updateVarInfo();
      const emit = spyOn(component.varCodingChanged, 'emit');
      dialogOpenSpy.and.returnValues(
        { afterClosed: () => of({ selfAlias: 'new', sourceType: 'COPY_VALUE', deriveSources: ['b2'] }) },
        { afterClosed: () => (typeof confirm === 'boolean' ? of(confirm) : confirm) }
      );
      component.editSourceParameters();
      return { coding, emit };
    };

    it('removes all array references only after confirmation and preserves the rules', () => {
      const { coding, emit } = sourceChange(false, true);
      expect(dialogOpenSpy).toHaveBeenCalledTimes(2);
      expect(coding.deriveSources).toEqual(['b2']);
      expect(component.varInfo?.multiple).toBeFalse();
      expect(coding.codes?.flatMap(code => code.ruleSets)).toEqual([
        { rules: [{ method: 'MATCH', parameters: ['X'] }] }, { rules: [] }, { rules: [] }
      ]);
      expect(emit).toHaveBeenCalledOnceWith(coding);
    });

    it('leaves the source, alias and references intact on cancel', () => {
      const { coding, emit } = sourceChange(false, false);
      expect(coding.deriveSources).toEqual(['b1']);
      expect(coding.alias).toBeUndefined();
      expect(coding.codes?.[0].ruleSets?.[0].valueArrayPos).toBe('ANY');
      expect(emit).not.toHaveBeenCalled();
    });

    it('ignores a late confirmation after selecting another variable', () => {
      const confirmation = new Subject<boolean>();
      const { coding, emit } = sourceChange(false, confirmation);
      component.varCoding = CodingFactory.createCodingVariable('another');
      confirmation.next(true);
      expect(coding.deriveSources).toEqual(['b1']);
      expect(coding.codes?.[0].ruleSets?.[0].valueArrayPos).toBe('ANY');
      expect(emit).not.toHaveBeenCalled();
    });

    it('retains explicit references for another multiple source without prompting', () => {
      const { coding } = sourceChange(true, false);
      expect(dialogOpenSpy).toHaveBeenCalledTimes(1);
      expect(coding.deriveSources).toEqual(['b2']);
      expect(coding.codes?.[1].ruleSets?.[0].valueArrayPos).toBe(0);
    });

    it('does not prompt for legacy rule sets without array references', () => {
      const { coding } = sourceChange(false, false, false);
      expect(dialogOpenSpy).toHaveBeenCalledTimes(1);
      expect(coding.deriveSources).toEqual(['b2']);
      expect(coding.codes?.[0].ruleSets?.[0].valueArrayPos).toBeUndefined();
    });
  });

  it('editSourceParameters should apply dialog result and emit', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    (schemerService as unknown as { userRole: string }).userRole = 'RW_MAXIMAL';
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      sourceParameters: { a: 1 },
      deriveSources: []
    } as unknown as VariableCodingData;
    (schemerService as unknown as {
      codingScheme: { variableCodings: VariableCodingData[] };
    }).codingScheme = { variableCodings: [component.varCoding] };

    dialogOpenSpy.and.returnValue({
      afterClosed: () => of({
        selfAlias: 'A2',
        sourceType: 'DERIVE',
        sourceParameters: { b: 2 },
        deriveSources: ['x1']
      })
    });

    component.editSourceParameters();

    expect(component.varCoding?.alias).toBe('A2');
    expect(component.varCoding?.sourceType).toBe('DERIVE');
    expect(component.varCoding?.deriveSources).toEqual(['x1']);
    expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
  });

  [
    { description: 'case-insensitive duplicate aliases', alias: 'existing' },
    { description: 'public identifier collisions', alias: 'PUBLIC-ID' }
  ].forEach(({ description, alias }) => {
    it(`editSourceParameters should reject ${description} before mutation`, () => {
      const emitSpy = spyOn(component.varCodingChanged, 'emit');
      (schemerService as unknown as { userRole: string }).userRole = 'RW_MAXIMAL';
      component.varCoding = {
        id: 'v1',
        alias: 'Original',
        sourceType: 'BASE',
        sourceParameters: { a: 1 },
        deriveSources: []
      } as unknown as VariableCodingData;
      const originalVarCoding = JSON.stringify(component.varCoding);
      (schemerService as unknown as {
        varList: Array<{ id: string }>;
        codingScheme: { variableCodings: VariableCodingData[] };
      }).varList = [{ id: 'public-id' }];
      (schemerService as unknown as {
        codingScheme: { variableCodings: VariableCodingData[] };
      }).codingScheme = {
        variableCodings: [
          component.varCoding,
          {
            id: 'other',
            alias: 'EXISTING',
            sourceType: 'COPY_VALUE'
          } as VariableCodingData
        ]
      };

      dialogOpenSpy.and.returnValue({
        afterClosed: () => of({
          selfAlias: alias,
          sourceType: 'DERIVE',
          sourceParameters: { b: 2 },
          deriveSources: ['x1']
        })
      });

      component.editSourceParameters();

      expect(JSON.stringify(component.varCoding)).toBe(originalVarCoding);
      expect(emitSpy).not.toHaveBeenCalled();
      expect(dialogOpenSpy.calls.mostRecent().args[0]).toBe(MessageDialogComponent);
    });
  });

  it('editSourceParameters should validate and apply standalone changes', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'Original',
      sourceType: 'COPY_VALUE',
      sourceParameters: { a: 1 },
      deriveSources: ['source']
    } as unknown as VariableCodingData;
    (schemerService as unknown as { codingScheme: null }).codingScheme = null;
    dialogOpenSpy.and.returnValue({
      afterClosed: () => of({
        selfAlias: 'Changed',
        sourceType: 'SUM_SCORE',
        sourceParameters: { b: 2 },
        deriveSources: ['other-source']
      })
    });

    component.editSourceParameters();

    expect(component.varCoding?.alias).toBe('Changed');
    expect(component.varCoding?.sourceType).toBe('SUM_SCORE');
    expect((component.varCoding?.sourceParameters as unknown as { b: number })
      .b).toBe(2);
    expect(component.varCoding?.deriveSources).toEqual(['other-source']);
    expect(emitSpy).toHaveBeenCalledWith(component.varCoding);
  });

  it('editSourceParameters should reject invalid standalone aliases', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    component.varCoding = {
      id: 'v1',
      alias: 'Original',
      sourceType: 'COPY_VALUE',
      sourceParameters: { a: 1 },
      deriveSources: ['source']
    } as unknown as VariableCodingData;
    const originalVarCoding = JSON.stringify(component.varCoding);
    (schemerService as unknown as { codingScheme: null }).codingScheme = null;
    dialogOpenSpy.and.returnValue({
      afterClosed: () => of({
        selfAlias: 'invalid.alias',
        sourceType: 'SUM_SCORE',
        sourceParameters: { b: 2 },
        deriveSources: ['other-source']
      })
    });

    component.editSourceParameters();

    expect(JSON.stringify(component.varCoding)).toBe(originalVarCoding);
    expect(emitSpy).not.toHaveBeenCalled();
    expect(dialogOpenSpy.calls.mostRecent().args[0]).toBe(
      MessageDialogComponent
    );
  });

  it('editSourceParameters should ignore false/undefined dialog results', () => {
    const emitSpy = spyOn(component.varCodingChanged, 'emit');
    (schemerService as unknown as { userRole: string }).userRole = 'RW_MAXIMAL';
    component.varCoding = {
      id: 'v1',
      alias: 'A',
      sourceType: 'BASE',
      sourceParameters: { a: 1 },
      deriveSources: []
    } as unknown as VariableCodingData;

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(false) });
    component.editSourceParameters();
    expect(emitSpy).not.toHaveBeenCalled();
    expect(component.varCoding?.alias).toBe('A');

    dialogOpenSpy.and.returnValue({ afterClosed: () => of(undefined) });
    component.editSourceParameters();
    expect(emitSpy).not.toHaveBeenCalled();
    expect(component.varCoding?.alias).toBe('A');
  });
});
