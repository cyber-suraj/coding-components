import { CodingFactory } from '@iqb/responses/coding-factory';
import { CodingSchemeFactory } from '@iqb/responses';
import { transformValue } from '@iqb/responses/value-transform';
import { VariableInfo } from 'variable-info-v1/variable-info.interface';
import { TranslateService } from '@ngx-translate/core';
import { MatDialogRef } from '@angular/material/dialog';
import {
  CodeData,
  CodeType,
  RuleSet,
  VariableCodingData
} from '@iqbspecs/coding-scheme/coding-scheme.interface';
import { SchemerService } from '../../services/schemer.service';
import { GenerateCodingDialogComponent } from './generate-coding-dialog.component';

describe('GenerateCodingDialogComponent', () => {
  const createComponent = (overrides: Partial<VariableInfo> = {}) => {
    const dialogRef = jasmine.createSpyObj<MatDialogRef<GenerateCodingDialogComponent>>('MatDialogRef', ['close']);

    const translateService = jasmine.createSpyObj<TranslateService>('TranslateService', ['instant']);
    translateService.instant.and.callFake((key: string) => key);

    const schemerService = jasmine.createSpyObj<SchemerService>('SchemerService', ['addCode', 'sortCodes']);

    const varInfo: VariableInfo = {
      id: 'v1',
      alias: 'V1',
      type: 'string',
      format: '',
      multiple: false,
      nullable: false,
      values: [],
      valuesComplete: true,
      valuePositionLabels: [],
      ...overrides
    } as VariableInfo;

    const component = new GenerateCodingDialogComponent(
      varInfo,
      translateService,
      schemerService,
      dialogRef
    );

    return {
      component,
      dialogRef,
      translateService,
      schemerService,
      varInfo
    };
  };

  const allowCodeCreation = (
    schemerService: jasmine.SpyObj<SchemerService>
  ): void => {
    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = {
        id: type === 'RESIDUAL_AUTO' ? 0 : 1,
        type,
        score: type === 'FULL_CREDIT' ? 1 : 0
      } as CodeData;
      codes.push(code);
      return code;
    });
  };

  beforeEach(() => {
    spyOn(CodingFactory, 'getValueAsNumber').and.callFake((v: unknown) => {
      if (v === null || typeof v === 'undefined') return null;
      const s = String(v).trim();
      if (!s) return null;
      const num = Number(s);
      return Number.isFinite(num) ? num : null;
    });
  });

  describe('VariableInfo spelling compatibility', () => {
    ['boolean', 'BOOLEAN'].forEach(type => {
      [[], ['false']].forEach(selected => {
        it(`generates boolean rules for ${type} with selection ${JSON.stringify(selected)}`, () => {
          const variable = JSON.parse(JSON.stringify({
            id: 'flag', type, values: [{ value: true }, { value: false }]
          }));
          const { component, schemerService, dialogRef } = createComponent(variable);
          component.selectedOptions = selected;
          allowCodeCreation(schemerService);
          component.generateButtonClick();
          const coding = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
          expect(coding.codes?.find(code => code.type === 'FULL_CREDIT')?.ruleSets?.[0].rules)
            .toEqual([{ method: selected.length ? 'IS_FALSE' : 'IS_TRUE', parameters: [] }]);
        });
      });
    });

    [
      { type: 'string', format: '', model: 'simple-input' },
      { type: 'integer', format: '', model: 'integer' },
      { type: 'number', format: 'ggb-variable', model: 'integer' },
      { type: 'string', format: 'ggb-variable', model: 'simple-input' },
      { type: 'boolean', format: 'ggb-variable', model: 'geogebra-boolean' },
      { type: 'json', format: 'math-table', model: 'math-table' },
      { type: 'string', format: 'chem-element-symbols', model: 'simple-input' },
      { type: 'json', format: 'chem-molecule', model: 'none' },
      {
        type: 'string', format: '', multiple: true, model: 'simple-input'
      },
      {
        type: 'boolean', format: '', multiple: true, model: 'boolean-multi'
      },
      {
        type: 'boolean', format: '', values: [{ value: true }, { value: false }], model: 'single-choice-some'
      }
    ].forEach(scenario => {
      it(`generates identical codings for both spellings of ${JSON.stringify(scenario)}`, () => {
        const generate = (current: boolean) => {
          const payload = {
            id: 'v1',
            type: current ? scenario.type.toUpperCase() : scenario.type,
            format: current ? scenario.format.toUpperCase().replace(/-/g, '_') : scenario.format,
            multiple: scenario.multiple,
            values: scenario.values,
            page: 'legacy-page',
            visualAnchor: 'legacy-anchor',
            customExtension: { keep: true }
          };
          const original = JSON.stringify(payload);
          const variable: VariableInfo = JSON.parse(original);
          const { component, schemerService, dialogRef } = createComponent(variable);
          const originalInput = JSON.stringify(component.varInfo);
          expect(component.generationModel).toBe(scenario.model);
          expect(component.variableInfoText.join(' ')).not.toContain('unbekannt');
          component.numericMatch = '2';
          component.selectedOption = 'correct';
          component.selectedOptions = ['true'];
          component.mathTableExpectedResult = '3';
          allowCodeCreation(schemerService);
          component.generateButtonClick();
          expect(JSON.stringify(variable)).toBe(original);
          expect(JSON.stringify(component.varInfo)).toBe(originalInput);
          return (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData | null;
        };

        const legacy = generate(false);
        const current = generate(true);
        expect(current).toEqual(legacy);
        if (scenario.model !== 'none') {
          expect(current?.codes?.some(code => code.type === 'FULL_CREDIT')).toBeTrue();
        }
        if (scenario.values) {
          expect(current?.codes?.find(code => code.type === 'FULL_CREDIT')?.ruleSets?.[0].rules)
            .toEqual([{ method: 'IS_TRUE', parameters: [] }]);
        }
      });
    });

    ['STRING', 'INTEGER', 'NUMBER', 'BOOLEAN', 'ATTACHMENT', 'JSON', 'NO_VALUE', 'CODED'].forEach(type => {
      it(`accepts a minimal ${type} payload without adding optional fields to the input`, () => {
        const variable: VariableInfo = JSON.parse(JSON.stringify({ id: 'minimal', type }));
        const { translateService, schemerService, dialogRef } = createComponent();
        const component = new GenerateCodingDialogComponent(variable, translateService, schemerService, dialogRef);
        expect(component.variableInfoText.length).toBeGreaterThan(0);
        expect(variable).toEqual(JSON.parse(JSON.stringify({ id: 'minimal', type })));
      });
    });

    ['STRING', 'BOOLEAN'].forEach(type => {
      it(`accepts multiple ${type} values without optional position labels`, () => {
        const variable: VariableInfo = JSON.parse(JSON.stringify({ id: 'minimal', type, multiple: true }));
        const { translateService, schemerService, dialogRef } = createComponent();
        const component = new GenerateCodingDialogComponent(variable, translateService, schemerService, dialogRef);
        expect(component.positionLabels).toEqual([]);
        expect(component.selectedArrayPos).toBe('ANY_OPEN');
      });
    });

    it('keeps unknown types and formats unchanged and visible', () => {
      const variable: VariableInfo = JSON.parse(JSON.stringify({ id: 'future', type: 'CUSTOM', format: 'FUTURE' }));
      const { component } = createComponent(variable);
      expect(component.generationModel).toBe('none');
      expect(component.variableInfoText.join(' ')).toContain('unbekannt "CUSTOM"');
      expect(component.variableInfoText.join(' ')).toContain('unbekannt "FUTURE"');
      expect(variable.type as string).toBe('CUSTOM');
      expect(variable.format as string).toBe('FUTURE');
    });
  });

  it('constructor should set generationModel to single-choice-many when values > 20 ' +
    'and set elseMethod based on valuesComplete', () => {
    const values = Array.from({ length: 21 }).map((_, i) => ({
      value: `v${i}`,
      label: `label${i}`
    }));

    const { component } = createComponent({
      values,
      valuesComplete: true,
      multiple: false
    });

    expect(component.generationModel).toBe('single-choice-many');
    expect(component.elseMethod).toBe('auto');
    expect(component.options.length).toBe(21);
  });

  it('resetOptions should truncate long values and labels and clear selections', () => {
    const { component } = createComponent({
      values: [
        { value: '1234567890123456789012345678901', label: 'abcdefghijabcdefghijabcdefghijabcd' }
      ]
    });

    component.selectedOptions = ['x'];
    component.selectedDragOptions = [{ value: 'x', oldIndex: 0 }];

    component.resetOptions();

    expect(component.options[0].value.endsWith('…')).toBeTrue();
    expect(component.options[0].label?.endsWith('…')).toBeTrue();
    expect(component.selectedOptions).toEqual([]);
    expect(component.selectedDragOptions).toEqual([]);
  });

  it('updateNumericRuleText should build NUMERIC_MATCH text when numericMatch is set', () => {
    const { component } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.numericMatch = '12';
    component.updateNumericRuleText();

    expect(component.numericRuleError).toBeFalse();
    expect(component.numericRuleText).toContain('rule.NUMERIC_MATCH');
    expect(component.numericRuleText).toContain('12');
  });

  it('updateNumericRuleText should detect conflicting lower/upper limits', () => {
    const { component } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.numericMoreThen = '1';
    component.numericMin = '2';
    component.numericLessThen = '9';
    component.numericMax = '10';

    component.updateNumericRuleText();

    expect(component.numericRuleError).toBeTrue();
    expect(component.numericRuleText).toContain('coding.generate.only-one-lower-limit');
    expect(component.numericRuleText).toContain('coding.generate.only-one-upper-limit');
  });

  it('updateNumericRuleText should preserve an exclusive lower limit when moreThen < max', () => {
    const { component } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.numericMoreThen = '1';
    component.numericMax = '10';

    component.updateNumericRuleText();

    expect(component.numericRuleError).toBeFalse();
    expect(component.numericRuleText).toContain('rule.NUMERIC_MORE_THAN');
    expect(component.numericRuleText).toContain('rule.NUMERIC_MAX');
    expect(component.numericRuleText).toContain('1');
    expect(component.numericRuleText).toContain('10');
  });

  it('updateNumericRuleText should show empty-value error when no numeric constraints are provided', () => {
    const { component } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.numericMatch = '';
    component.numericMoreThen = '';
    component.numericMin = '';
    component.numericLessThen = '';
    component.numericMax = '';

    component.updateNumericRuleText();

    expect(component.numericRuleError).toBeTrue();
    expect(component.numericRuleText).toBe('coding.generate.empty-value');
  });

  it('generateButtonClick should close null when generationModel is none', () => {
    const { component, dialogRef } = createComponent();

    component.generationModel = 'none';
    component.generateButtonClick();

    expect(dialogRef.close).toHaveBeenCalledWith(null);
  });

  it('constructor should detect math-table variables and require an expected result for auto mode', () => {
    const { component } = createComponent({
      type: 'json',
      format: 'math-table'
    });

    expect(component.generationModel).toBe('math-table');
    expect(component.elseMethod).toBe('auto');
    expect(component.canGenerate()).toBeFalse();

    component.mathTableExpectedResult = '579';

    expect(component.canGenerate()).toBeTrue();
  });

  it('generateButtonClick should not generate math-table result coding without expected result', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'json',
      format: 'math-table'
    });

    component.generateButtonClick();

    expect(dialogRef.close).toHaveBeenCalledWith(null);
    expect(schemerService.addCode).not.toHaveBeenCalled();
  });

  it('generateButtonClick should generate math-table result MATCH_REGEX and residual auto code', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'json',
      format: 'math-table'
    });

    component.mathTableExpectedResult = '579';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = {
        id: type === 'RESIDUAL_AUTO' ? 0 : codes.length + 1,
        type
      } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as unknown as
      { codeModel: string; codes: CodeData[] };
    const fullCredit = closed.codes.find(c => c.type === 'FULL_CREDIT')!;
    const residualAuto = closed.codes.find(c => c.type === 'RESIDUAL_AUTO');

    expect(closed.codeModel).toBe('RULES_ONLY');
    expect(fullCredit.ruleSets?.[0].rules[0].method).toBe('MATCH_REGEX');
    expect(fullCredit.ruleSets?.[0].rules[0].parameters?.[0]).toContain('"rowType"');
    expect(residualAuto).toBeDefined();
  });

  it('generateButtonClick should keep manual math-table residual instructions editable', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'json',
      format: 'math-table'
    });

    component.mathTableExpectedResult = '579';
    component.elseMethod = 'instruction';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = {
        id: type === 'RESIDUAL' ? 0 : codes.length + 1,
        type
      } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as unknown as
      { codeModel: string; codes: CodeData[] };
    const residual = closed.codes.find(c => c.type === 'RESIDUAL');

    expect(closed.codeModel).toBe('MANUAL_AND_RULES');
    expect(residual).toBeDefined();
    expect(closed.codes.find(c => c.type === 'RESIDUAL_AUTO')).toBeUndefined();
  });

  it('generateButtonClick should generate manual math-table code structure without rules', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'json',
      format: 'math-table'
    });

    component.mathTableMode = 'manual';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = {
        id: codes.length + 1,
        type,
        ruleSets: [{ ruleOperatorAnd: false, rules: [] }]
      } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as unknown as
      { codeModel: string; manualInstruction: string; codes: CodeData[] };

    expect(closed.codeModel).toBe('MANUAL_ONLY');
    expect(closed.manualInstruction).toContain('Rechenweg');
    const codeTypes: string[] = closed.codes.map(c => c.type || '').sort();
    expect(codeTypes).toEqual([
      'FULL_CREDIT',
      'NO_CREDIT',
      'PARTIAL_CREDIT',
      'TO_CHECK'
    ].sort());
    expect(closed.codes.every(c => (c.ruleSets || []).length === 0)).toBeTrue();
  });

  it('generateButtonClick should generate numeric MATCH rule for integer model and close var data', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.generationModel = 'integer';
    component.numericMatch = '7';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = { id: 1, type } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    expect(dialogRef.close).toHaveBeenCalled();
    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as unknown as
      { id: string; codes: unknown[] };
    expect(closed.id).toBe('v1');
    expect(closed.codes.length).toBeGreaterThan(0);

    const fullCredit = (closed.codes as Array<
    { type: string; ruleSets: Array<{ rules: Array<{ method: string; parameters: string[] }> }> }>)
      .find(c => c.type === 'FULL_CREDIT')!;
    expect(fullCredit.ruleSets[0].rules[0].method).toBe('NUMERIC_MATCH');
    expect(fullCredit.ruleSets[0].rules[0].parameters).toEqual(['7']);
  });

  it('generateButtonClick should close null when addCode fails for integer model', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.generationModel = 'integer';
    component.numericMatch = '7';

    schemerService.addCode.and.returnValue('error');

    component.generateButtonClick();

    expect(dialogRef.close).toHaveBeenCalledWith(null);
  });

  it('generateButtonClick should generate MATCH rule for simple-input model', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'string',
      multiple: false
    });

    component.generationModel = 'simple-input';
    component.selectedOption = 'abc';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = { id: 1, type } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as unknown as { codes: unknown[] };
    expect((closed as { fragmenting?: string }).fragmenting).toBe('');
    const fullCredit = (closed.codes as Array<{ type: string; ruleSets:
    Array<{ valueArrayPos?: RuleSet['valueArrayPos']; rules:
    Array<{ method: string; parameters: string[] }> }> }>)
      .find(c => c.type === 'FULL_CREDIT')!;
    expect(fullCredit.ruleSets[0].rules[0]).toEqual({
      method: 'MATCH',
      parameters: ['abc']
    });
    expect(fullCredit.ruleSets[0].valueArrayPos).toBeUndefined();
  });

  it('should default multiple inputs without position labels to ANY_OPEN', () => {
    const { component } = createComponent({
      type: 'string',
      multiple: true,
      valuePositionLabels: []
    });

    expect(component.generationModel).toBe('simple-input');
    expect(component.selectedArrayPos).toBe('ANY_OPEN');
  });

  it('should default multiple inputs with position labels to the first position', () => {
    const { component } = createComponent({
      type: 'string',
      multiple: true,
      valuePositionLabels: ['First', 'Second']
    });

    expect(component.selectedArrayPos).toBe(0);
  });

  it('should generate valid ANY_OPEN rules for variable-length multiple inputs', () => {
    const {
      component, dialogRef, schemerService, varInfo
    } = createComponent({
      type: 'string',
      multiple: true,
      valuePositionLabels: []
    });
    allowCodeCreation(schemerService);
    component.selectedOption = 'outside';
    component.selectedArrayPos = -1;

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent()
      .args[0] as VariableCodingData;
    const fullCredit = (closed.codes || [])
      .find(code => code.type === 'FULL_CREDIT') as CodeData;

    expect(fullCredit.ruleSets?.[0].valueArrayPos).toBe('ANY_OPEN');
    expect(CodingSchemeFactory.validate([varInfo], [closed])
      .some(problem => problem.type === 'RULESET_VALUE_ARRAY_POS_INVALID'))
      .toBeFalse();

    const matching = CodingFactory.code({
      id: varInfo.id,
      value: ['inside', 'outside'],
      status: 'VALUE_CHANGED'
    }, closed);
    const notMatching = CodingFactory.code({
      id: varInfo.id,
      value: ['inside', 'allowed'],
      status: 'VALUE_CHANGED'
    }, closed);

    expect(matching.code).toBe(1);
    expect(notMatching.code).not.toBe(1);
  });

  it('should defensively replace a negative numeric array position', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'string',
      multiple: true,
      valuePositionLabels: []
    });
    allowCodeCreation(schemerService);
    component.textAsNumeric = true;
    component.numericMatch = '42';
    component.selectedArrayPos = -1;

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent()
      .args[0] as VariableCodingData;
    const fullCredit = (closed.codes || [])
      .find(code => code.type === 'FULL_CREDIT') as CodeData;

    expect(fullCredit.ruleSets?.[0].valueArrayPos).toBe('ANY_OPEN');
  });

  it('generateButtonClick should fragment GeoGebra numeric values before numeric rules', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'ggb_490000',
      alias: 'GGB',
      type: 'string',
      format: 'ggb-variable'
    });

    expect(component.generationModel).toBe('simple-input');
    expect(component.textAsNumeric).toBeTrue();
    expect(component.geogebraExtractValue).toBeTrue();

    component.numericMatch = '429979.167';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = {
        id: type === 'RESIDUAL_AUTO' ? 0 : 1,
        type,
        score: type === 'FULL_CREDIT' ? 1 : 0
      } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const fullCredit = (closed.codes || []).find(c => c.type === 'FULL_CREDIT') as CodeData;

    expect(closed.fragmenting).toBe(
      '^\\s*[^=]+\\s*=\\s*([-+]?\\d+(?:[.,]\\d+)?)\\s*$'
    );
    expect(fullCredit.ruleSets?.[0].rules[0]).toEqual({
      method: 'NUMERIC_MATCH',
      parameters: ['429979.167']
    });

    const coded = CodingFactory.code(
      {
        id: 'ggb_490000',
        value: 'ggb_490000 = 429979.167',
        status: 'VALUE_CHANGED'
      },
      closed
    );

    expect(coded.code).toBe(1);
    expect(coded.score).toBe(1);
  });

  it('generateButtonClick should fragment GeoGebra angle values without the degree symbol', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'α',
      alias: 'Winkel',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('angle');
    component.numericMatch = '-42.14159';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = {
        id: type === 'RESIDUAL_AUTO' ? 0 : 1,
        type,
        score: type === 'FULL_CREDIT' ? 1 : 0
      } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;

    expect(closed.fragmenting).toBe(
      '^\\s*[^=]+\\s*=\\s*([-+]?\\d+(?:[.,]\\d+)?)\\s*°?\\s*$'
    );
    expect(transformValue('α = -42.14159°', closed.fragmenting || '', false)).toEqual(['-42.14159']);
  });

  it('generateButtonClick should generate GeoGebra point rules for both coordinates', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: '01_B_1',
      alias: 'B_1',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('point');
    component.geogebraPointX = '-1.3';
    component.geogebraPointY = '2.4';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = {
        id: type === 'RESIDUAL_AUTO' ? 0 : 1,
        type,
        score: type === 'FULL_CREDIT' ? 1 : 0
      } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const fullCredit = (closed.codes || []).find(c => c.type === 'FULL_CREDIT') as CodeData;

    expect(closed.fragmenting).toBe(
      '^\\s*[^=]+\\s*=\\s*\\(\\s*([-+]?\\d+(?:\\.\\d+)?)\\s*,\\s*([-+]?\\d+(?:\\.\\d+)?)\\s*\\)\\s*$'
    );
    expect(transformValue('B_1 = (-1.3, 2.4)', closed.fragmenting || '', false)).toEqual(['-1.3', '2.4']);
    expect(fullCredit.ruleSets?.[0]).toEqual({
      ruleOperatorAnd: true,
      rules: [
        {
          method: 'NUMERIC_MATCH',
          parameters: ['-1.3'],
          fragment: 0
        },
        {
          method: 'NUMERIC_MATCH',
          parameters: ['2.4'],
          fragment: 1
        }
      ]
    });

    const correct = CodingFactory.code(
      {
        id: '01_B_1',
        value: 'B_1 = (-1.3, 2.4)',
        status: 'VALUE_CHANGED'
      },
      closed
    );
    const wrongY = CodingFactory.code(
      {
        id: '01_B_1',
        value: 'B_1 = (-1.3, 999)',
        status: 'VALUE_CHANGED'
      },
      closed
    );

    expect(correct.code).toBe(1);
    expect(correct.score).toBe(1);
    expect(wrongY.code).not.toBe(1);
    expect(wrongY.score).toBe(0);
  });

  it('generateButtonClick should not treat variable-length GeoGebra structures as 2D points', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'A',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('point');
    component.geogebraPointX = '1';
    component.geogebraPointY = '2';
    allowCodeCreation(schemerService);

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const codeValue = (value: string) => CodingFactory.code(
      {
        id: 'A',
        value,
        status: 'VALUE_CHANGED'
      },
      closed
    );

    expect(codeValue('A = (1, 2)').code).toBe(1);

    [
      'A = {}',
      'A = {1, 2}',
      'A = {(1, 2), (3, 4)}',
      'A = {{1, 2}, {3, 4}}',
      'A = (1,2,3)',
      'A = (1,2,3,4)',
      'A = [1, 2]',
      'A = (1; 2)',
      'A = Polygon((1, 2), (3, 4), (5, 6))',
      'A = 1 + 2i',
      'A = ?'
    ].forEach(value => {
      expect(codeValue(value).code)
        .withContext(value)
        .toBeUndefined();
      expect(codeValue(value).score)
        .withContext(value)
        .toBeUndefined();
    });
  });

  it('generateButtonClick should generate bounds for both GeoGebra point coordinates', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'A',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('point');
    component.geogebraPointXMin = '0';
    component.geogebraPointXLessThen = '10';
    component.geogebraPointYMoreThen = '-5';
    component.geogebraPointYMax = '5';
    allowCodeCreation(schemerService);

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const fullCredit = (closed.codes || []).find(c => c.type === 'FULL_CREDIT') as CodeData;

    expect(fullCredit.ruleSets?.[0]).toEqual({
      ruleOperatorAnd: true,
      rules: [
        {
          method: 'NUMERIC_MIN',
          parameters: ['0'],
          fragment: 0
        },
        {
          method: 'NUMERIC_LESS_THAN',
          parameters: ['10'],
          fragment: 0
        },
        {
          method: 'NUMERIC_MORE_THAN',
          parameters: ['-5'],
          fragment: 1
        },
        {
          method: 'NUMERIC_MAX',
          parameters: ['5'],
          fragment: 1
        }
      ]
    });

    const codePoint = (value: string) => CodingFactory.code(
      {
        id: 'A',
        value,
        status: 'VALUE_CHANGED'
      },
      closed
    );

    expect(codePoint('A = (0, 5)').code).toBe(1);
    expect(codePoint('A = (10, 5)').code).not.toBe(1);
    expect(codePoint('A = (0, -5)').code).not.toBe(1);
  });

  it('generateButtonClick should combine closed ranges for both GeoGebra point coordinates', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'A',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('point');
    component.geogebraPointXMin = '0';
    component.geogebraPointXMax = '10';
    component.geogebraPointYMin = '-4';
    component.geogebraPointYMax = '4';
    allowCodeCreation(schemerService);

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const fullCredit = (closed.codes || []).find(c => c.type === 'FULL_CREDIT') as CodeData;

    expect(fullCredit.ruleSets?.[0].rules).toEqual([
      {
        method: 'NUMERIC_FULL_RANGE',
        parameters: ['0', '10'],
        fragment: 0
      },
      {
        method: 'NUMERIC_FULL_RANGE',
        parameters: ['-4', '4'],
        fragment: 1
      }
    ]);

    const codePoint = (value: string) => CodingFactory.code(
      {
        id: 'A',
        value,
        status: 'VALUE_CHANGED'
      },
      closed
    );

    expect(codePoint('A = (0, 4)').code).toBe(1);
    expect(codePoint('A = (10, -4)').code).toBe(1);
    expect(codePoint('A = (10.1, 0)').code).not.toBe(1);
  });

  it('generateButtonClick should allow only the x coordinate to be configured', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'A',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('point');
    component.geogebraPointX = '3';
    allowCodeCreation(schemerService);

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const fullCredit = (closed.codes || []).find(c => c.type === 'FULL_CREDIT') as CodeData;

    expect(fullCredit.ruleSets?.[0].rules).toEqual([
      {
        method: 'NUMERIC_MATCH',
        parameters: ['3'],
        fragment: 0
      }
    ]);
    expect(CodingFactory.code(
      {
        id: 'A',
        value: 'A = (3, 999)',
        status: 'VALUE_CHANGED'
      },
      closed
    ).code).toBe(1);
  });

  it('generateButtonClick should allow only the y coordinate to be configured', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'A',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('point');
    component.geogebraPointYMin = '2';
    component.geogebraPointYMax = '4';
    allowCodeCreation(schemerService);

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const fullCredit = (closed.codes || []).find(c => c.type === 'FULL_CREDIT') as CodeData;

    expect(fullCredit.ruleSets?.[0].rules).toEqual([
      {
        method: 'NUMERIC_FULL_RANGE',
        parameters: ['2', '4'],
        fragment: 1
      }
    ]);
    expect(CodingFactory.code(
      {
        id: 'A',
        value: 'A = (-999, 3)',
        status: 'VALUE_CHANGED'
      },
      closed
    ).code).toBe(1);
  });

  it('generateButtonClick should combine equal zero bounds for one point coordinate', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'A',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('point');
    component.geogebraPointXMin = '0';
    component.geogebraPointXMax = '0';
    allowCodeCreation(schemerService);

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const fullCredit = (closed.codes || []).find(c => c.type === 'FULL_CREDIT') as CodeData;

    expect(fullCredit.ruleSets?.[0].rules).toEqual([
      {
        method: 'NUMERIC_FULL_RANGE',
        parameters: ['0', '0'],
        fragment: 0
      }
    ]);
    expect(CodingFactory.code(
      {
        id: 'A',
        value: 'A = (0, 999)',
        status: 'VALUE_CHANGED'
      },
      closed
    ).code).toBe(1);
    expect(CodingFactory.code(
      {
        id: 'A',
        value: 'A = (0.1, 999)',
        status: 'VALUE_CHANGED'
      },
      closed
    ).code).not.toBe(1);
  });

  it('canGenerate should validate GeoGebra point coordinate criteria', () => {
    const { component } = createComponent({
      id: 'A',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('point');
    expect(component.canGenerate()).toBeFalse();

    component.geogebraPointX = 'not-a-number';
    expect(component.canGenerate()).toBeFalse();

    component.geogebraPointX = '';
    component.geogebraPointXMoreThen = '1';
    component.geogebraPointXMin = '2';
    expect(component.canGenerate()).toBeFalse();

    component.geogebraPointXMoreThen = '';
    component.geogebraPointXMin = '2';
    component.geogebraPointXMax = '1';
    expect(component.canGenerate()).toBeFalse();

    component.geogebraPointXMin = '1';
    component.geogebraPointXMax = '1';
    expect(component.canGenerate()).toBeTrue();

    component.geogebraPointXMin = '';
    component.geogebraPointXMoreThen = '1';
    expect(component.canGenerate()).toBeFalse();
  });

  it('canGenerate should ignore absent point bounds with the real numeric conversion', () => {
    (CodingFactory.getValueAsNumber as jasmine.Spy).and.callThrough();
    const { component } = createComponent({
      id: 'A',
      type: 'string',
      format: 'ggb-variable'
    });

    component.setGeoGebraCodingMode('point');
    component.geogebraPointXMin = '1';
    expect(component.canGenerate()).toBeTrue();

    component.geogebraPointXMin = '';
    component.geogebraPointYMax = '-1';
    expect(component.canGenerate()).toBeTrue();
  });

  it('generateButtonClick should force GeoGebra fragmenting for point rules', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'A',
      alias: 'Punkt A',
      type: 'string',
      format: 'ggb-variable'
    });

    component.geogebraExtractValue = false;
    component.setGeoGebraCodingMode('point');
    expect(component.geogebraExtractValue).toBeTrue();
    component.geogebraExtractValue = false;
    component.geogebraPointX = '-1.3';
    component.geogebraPointY = '2.4';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = {
        id: type === 'RESIDUAL_AUTO' ? 0 : 1,
        type,
        score: type === 'FULL_CREDIT' ? 1 : 0
      } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const coded = CodingFactory.code(
      {
        id: 'A',
        value: 'A = (-1.3, 2.4)',
        status: 'VALUE_CHANGED'
      },
      closed
    );

    expect(closed.fragmenting).toBe(
      '^\\s*[^=]+\\s*=\\s*\\(\\s*([-+]?\\d+(?:\\.\\d+)?)\\s*,\\s*([-+]?\\d+(?:\\.\\d+)?)\\s*\\)\\s*$'
    );
    expect(coded.code).toBe(1);
    expect(coded.score).toBe(1);
  });

  it('generateButtonClick should generate GeoGebra boolean rules for extracted true values', () => {
    const { component, dialogRef, schemerService } = createComponent({
      id: 'ggb_PunktRichtig',
      alias: 'GGB Boolean',
      type: 'boolean',
      format: 'ggb-variable'
    });

    expect(component.generationModel).toBe('geogebra-boolean');
    expect(component.geogebraExtractValue).toBeTrue();

    component.geogebraBooleanValue = 'true';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = {
        id: type === 'RESIDUAL_AUTO' ? 0 : 1,
        type,
        score: type === 'FULL_CREDIT' ? 1 : 0
      } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as VariableCodingData;
    const fullCredit = (closed.codes || []).find(c => c.type === 'FULL_CREDIT') as CodeData;

    expect(closed.fragmenting).toBe('^\\s*[^=]+\\s*=\\s*(true|false)\\s*$');
    expect(fullCredit.ruleSets?.[0].rules[0]).toEqual({
      method: 'IS_TRUE',
      parameters: []
    });

    const coded = CodingFactory.code(
      {
        id: 'ggb_PunktRichtig',
        value: 'ggb_PunktRichtig = true',
        status: 'VALUE_CHANGED'
      },
      closed
    );

    expect(coded.code).toBe(1);
    expect(coded.score).toBe(1);
  });

  it('generateButtonClick should create multi-choice order-dependent ruleSets and close', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'string',
      multiple: true,
      values: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }],
      valuePositionLabels: ['p1', 'p2']
    });

    component.generationModel = 'multi-choice';
    component.multiChoiceOrderMatters = true;
    component.selectedDragOptions = [
      { value: 'A', oldIndex: 0 },
      { value: 'B', oldIndex: 1 }
    ];

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = { id: 1, type } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as unknown as { codes: unknown[] };
    const fullCredit = (closed.codes as Array<{ type: string; ruleSets: Array<
    { valueArrayPos?: number; rules: unknown[] }> }>)
      .find(c => c.type === 'FULL_CREDIT')!;
    expect(fullCredit.ruleSets.length).toBe(2);
    expect(fullCredit.ruleSets[0].valueArrayPos).toBe(0);
    expect(fullCredit.ruleSets[1].valueArrayPos).toBe(1);
  });

  it('generateButtonClick should create boolean-multi ruleSets with IS_TRUE/IS_FALSE', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'boolean',
      multiple: true,
      valuePositionLabels: ['p1', 'p2']
    });

    component.generationModel = 'boolean-multi';
    component.booleanMultiSelections = [true, false];

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = { id: 1, type } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as unknown as { codes: unknown[] };
    const fullCredit = (closed.codes as Array<{ type: string; ruleSets: Array<{ rules: Array<{ method: string }> }> }>)
      .find(c => c.type === 'FULL_CREDIT')!;
    expect(fullCredit.ruleSets[0].rules[0].method).toBe('IS_TRUE');
    expect(fullCredit.ruleSets[1].rules[0].method).toBe('IS_FALSE');
  });

  it('returnOption should reinsert option in oldIndex order', () => {
    const { component } = createComponent({
      values: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }, { value: 'C', label: 'C' }]
    });

    // simulate that B was moved into selectedDragOptions
    const b = component.options.find(o => o.value === 'B')!;
    component.options = component.options.filter(o => o.value !== 'B');
    component.selectedDragOptions = [b];

    component.returnOption(b);

    expect(component.selectedDragOptions.length).toBe(0);
    expect(component.options.map(o => o.value)).toEqual(['A', 'B', 'C']);
  });

  it('generateButtonClick should generate NUMERIC_FULL_RANGE rule for closed range [min, max]', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.generationModel = 'integer';
    component.numericMin = '5';
    component.numericMax = '10';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = { id: 1, type } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    expect(dialogRef.close).toHaveBeenCalled();
    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as unknown as
      { id: string; codes: unknown[] };
    expect(closed.id).toBe('v1');
    expect(closed.codes.length).toBeGreaterThan(0);

    const fullCredit = (closed.codes as Array<
    { type: string; ruleSets: Array<{ rules: Array<{ method: string; parameters: string[] }> }> }>)
      .find(c => c.type === 'FULL_CREDIT')!;
    expect(fullCredit.ruleSets[0].rules[0].method).toBe('NUMERIC_FULL_RANGE');
    expect(fullCredit.ruleSets[0].rules[0].parameters).toEqual(['5', '10']);
  });

  it('updateNumericRuleText should build NUMERIC_FULL_RANGE text for closed range [min, max]', () => {
    const { component } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.numericMin = '5';
    component.numericMax = '10';
    component.updateNumericRuleText();

    expect(component.numericRuleError).toBeFalse();
    expect(component.numericRuleText).toContain('rule.NUMERIC_FULL_RANGE');
    expect(component.numericRuleText).toContain('5');
    expect(component.numericRuleText).toContain('10');
  });

  it('updateNumericRuleText should not show NUMERIC_MATCH when numericMatch is empty but min/max are set', () => {
    const { component } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.numericMatch = ''; // Empty string
    component.numericMin = '5';
    component.numericMax = '10';
    component.updateNumericRuleText();

    expect(component.numericRuleError).toBeFalse();
    expect(component.numericRuleText).toContain('rule.NUMERIC_FULL_RANGE');
    expect(component.numericRuleText).toContain('5');
    expect(component.numericRuleText).toContain('10');
    // Should NOT contain NUMERIC_MATCH text
    expect(component.numericRuleText).not.toContain('rule.NUMERIC_MATCH');
  });

  it('generateButtonClick should generate NUMERIC_FULL_RANGE rule when numericMatch is empty ' +
    'but min/max are set', () => {
    const { component, dialogRef, schemerService } = createComponent({
      type: 'integer',
      multiple: false
    });

    component.generationModel = 'integer';
    component.numericMatch = ''; // Empty string
    component.numericMin = '5';
    component.numericMax = '10';

    schemerService.addCode.and.callFake((codes: CodeData[], type: CodeType) => {
      const code = { id: 1, type } as CodeData;
      codes.push(code);
      return code;
    });

    component.generateButtonClick();

    expect(dialogRef.close).toHaveBeenCalled();
    const closed = (dialogRef.close as jasmine.Spy).calls.mostRecent().args[0] as unknown as
      { id: string; codes: unknown[] };
    expect(closed.id).toBe('v1');
    expect(closed.codes.length).toBeGreaterThan(0);

    const fullCredit = (closed.codes as Array<
    { type: string; ruleSets: Array<{ rules: Array<{ method: string; parameters: string[] }> }> }>)
      .find(c => c.type === 'FULL_CREDIT')!;
    // Should NOT create NUMERIC_MATCH rule when numericMatch is empty
    expect(fullCredit.ruleSets[0].rules[0].method).toBe('NUMERIC_FULL_RANGE');
    expect(fullCredit.ruleSets[0].rules[0].parameters).toEqual(['5', '10']);
    // Should not have NUMERIC_MATCH rule
    expect(fullCredit.ruleSets[0].rules).not.toContain(jasmine.objectContaining({ method: 'NUMERIC_MATCH' }));
  });
});
