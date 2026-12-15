import { computed } from '@angular/core';
import { CodingScheme } from '@iqbspecs/coding-scheme';
import {
  CodeData,
  CodeType,
  SourceProcessingType,
  VariableCodingData
} from '@iqbspecs/coding-scheme/coding-scheme.interface';
import { CodingSchemeFactory, CodingSchemeProblem } from '@iqb/responses';
import { SchemerService } from './schemer.service';

describe('SchemerService', () => {
  let service: SchemerService;
  const copiedCodeStorageKey = 'iqb-schemer-copied-code';

  beforeEach(() => {
    sessionStorage.removeItem(copiedCodeStorageKey);
    service = new SchemerService();
  });

  afterEach(() => {
    sessionStorage.removeItem(copiedCodeStorageKey);
  });

  describe('addCode', () => {
    it('stores ANY for a new multiple-value code without changing existing codes', () => {
      service.setUserRole('RW_MAXIMAL');
      const existing: CodeData = { id: 1, ruleSets: [{ rules: [{ method: 'IS_EMPTY' }] }] };
      const before = JSON.stringify(existing);
      const created = service.addCode([existing], 'NO_CREDIT', true) as CodeData;
      expect(created.ruleSets?.[0].valueArrayPos).toBe('ANY');
      expect(JSON.stringify(existing)).toBe(before);
    });

    it('keeps scalar codes free of array references', () => {
      service.setUserRole('RW_MAXIMAL');
      const created = service.addCode([], 'FULL_CREDIT', false) as CodeData;
      expect(created.ruleSets?.[0].valueArrayPos).toBeUndefined();
      expect(Object.hasOwn(created.ruleSets?.[0] || {}, 'valueArrayPos')).toBeFalse();
    });

    it('should block adding a residual type if a residual or intended incomplete already exists', () => {
      service.setUserRole('RW_MAXIMAL');
      const codeList: CodeData[] = [
        {
          id: 0,
          type: 'RESIDUAL',
          label: '',
          score: 0
        }
      ] as unknown as CodeData[];

      const result = service.addCode(codeList, 'RESIDUAL_AUTO');
      expect(typeof result).toBe('string');
      expect(result).toBe('code.error-message.residual-exists');
    });

    it('should assign id 0 to the first residual code if no 0 code exists', () => {
      service.setUserRole('RW_MAXIMAL');
      const codeList: CodeData[] = [];

      const created = service.addCode(codeList, 'RESIDUAL') as CodeData;
      expect(typeof created).not.toBe('string');
      expect(created.id).toBe(0);
      expect(created.type).toBe('RESIDUAL');
      expect(codeList.length).toBe(1);
    });

    it('should return no-access if role is read-only', () => {
      service.setUserRole('RO');
      const codeList: CodeData[] = [];

      const result = service.addCode(codeList, 'FULL_CREDIT');
      expect(result).toBe('code.error-message.no-access');
    });
  });

  describe('copy/paste', () => {
    it('copySingleCode should return false for empty input and deep-clone payload', () => {
      expect(service.copySingleCode(null as unknown as never)).toBeFalse();

      const src = {
        id: 1,
        type: 'FULL_CREDIT',
        label: 'a',
        score: 1,
        ruleSets: []
      } as unknown as CodeData;
      expect(service.copySingleCode(src)).toBeTrue();

      (src as unknown as { label: string }).label = 'mutated';
      expect(service.copiedCode?.label).toBe('a');
    });

    it('should restore copied code from session storage in a fresh service instance', () => {
      service.setUserRole('RW_MAXIMAL');
      expect(service.copySingleCode({
        id: 1,
        type: 'FULL_CREDIT',
        label: 'from-storage',
        score: 1,
        ruleSets: []
      } as unknown as CodeData)).toBeTrue();

      const freshService = new SchemerService();

      expect(freshService.copiedCode?.label).toBe('from-storage');
      expect(freshService.canPasteSingleCodeInto([])).toBeTrue();
    });

    it('should read a restored clipboard in a reactive context without writing signals', () => {
      service.copySingleCode({
        id: 1,
        type: 'FULL_CREDIT',
        label: 'from-storage',
        score: 1,
        ruleSets: []
      } as CodeData);
      const freshService = new SchemerService();
      const clipboardState = computed(() => ({
        canPaste: freshService.canPasteSingleCodeInto([]),
        label: freshService.copiedCode?.label
      }));

      expect(clipboardState()).toEqual({ canPaste: true, label: 'from-storage' });

      freshService.setCopiedCode(null);
      expect(clipboardState()).toEqual({ canPaste: false, label: undefined });
      expect(new SchemerService().copiedCode).toBeNull();
    });

    it('canPasteSingleCodeInto should block when nothing copied or user is RO', () => {
      service.setUserRole('RW_MAXIMAL');
      expect(service.canPasteSingleCodeInto([])).toBeFalse();

      service.copySingleCode({
        id: 123,
        type: 'FULL_CREDIT',
        label: 'x',
        score: 1
      } as unknown as CodeData);
      service.setUserRole('RO');
      expect(service.canPasteSingleCodeInto([])).toBeFalse();
    });

    it('canPasteSingleCodeInto should block pasting residual if target already contains a residual type', () => {
      service.setUserRole('RW_MAXIMAL');
      const existing: CodeData[] = [
        {
          id: 0,
          type: 'RESIDUAL',
          label: '',
          score: 0
        }
      ] as unknown as CodeData[];

      service.copySingleCode({
        id: 123,
        type: 'RESIDUAL_AUTO',
        label: 'x',
        score: 0
      } as unknown as CodeData);
      expect(service.canPasteSingleCodeInto(existing)).toBeFalse();
    });

    it('pasteSingleCode should return localized error strings for common error paths', () => {
      service.setUserRole('RW_MAXIMAL');
      expect(service.pasteSingleCode([])).toBe('code.error-message.nothing-to-paste');

      service.copySingleCode({
        id: 1,
        type: 'FULL_CREDIT',
        label: 'x',
        score: 1
      } as unknown as CodeData);
      service.setUserRole('RO');
      expect(service.pasteSingleCode([])).toBe('code.error-message.no-access');

      service.setUserRole('RW_MAXIMAL');
      expect(service.pasteSingleCode(null as unknown as never)).toBe('code.error-message.fatal-error');
    });

    it('pasteSingleCode should keep generated id/type and copy payload', () => {
      service.setUserRole('RW_MAXIMAL');
      const codeList: CodeData[] = [];

      service.copySingleCode({
        id: 99,
        type: 'FULL_CREDIT',
        label: 'copied',
        score: 1
      } as unknown as CodeData);

      const created = service.pasteSingleCode(codeList) as CodeData;
      expect(typeof created).not.toBe('string');

      expect(created.type as CodeType).toBe('FULL_CREDIT');
      expect(created.label).toBe('copied');
      expect(created.score).toBe(1);

      expect(created.id).not.toBe(99);
      expect(codeList.length).toBe(1);
    });

    it('pasteSingleCode should reject residual payloads when list already contains residual type', () => {
      service.setUserRole('RW_MAXIMAL');
      const codeList: CodeData[] = [
        {
          id: 0,
          type: 'RESIDUAL',
          label: '',
          score: 0
        } as unknown as CodeData
      ];

      service.copySingleCode({
        id: 77,
        type: 'RESIDUAL_AUTO',
        label: 'existing',
        score: 0
      } as unknown as CodeData);

      const result = service.pasteSingleCode(codeList);

      expect(result).toBe('code.error-message.residual-exists');
      expect(codeList.length).toBe(1);
    });
  });

  describe('duplicateCode', () => {
    it('should return no-access and invalid-index errors', () => {
      service.setUserRole('RO');
      expect(service.duplicateCode([], 0)).toBe('code.error-message.no-access');

      service.setUserRole('RW_MAXIMAL');
      expect(service.duplicateCode([], 0)).toBe('code.error-message.invalid-index');
      expect(service.duplicateCode([{
        id: 1,
        type: 'FULL_CREDIT',
        label: 'a',
        score: 1
      } as unknown as CodeData], -1)).toBe('code.error-message.invalid-index');
    });

    it('should reject duplicating residual types', () => {
      service.setUserRole('RW_MAXIMAL');
      const codeList: CodeData[] = [
        {
          id: 0,
          type: 'RESIDUAL',
          label: '',
          score: 0
        }
      ] as unknown as CodeData[];

      const result = service.duplicateCode(codeList, 0);
      expect(result).toBe('code.error-message.type-not-supported');
    });

    it('should duplicate a normal code and assign maxId + 1', () => {
      service.setUserRole('RW_MAXIMAL');
      const codeList: CodeData[] = [
        {
          id: 1,
          type: 'FULL_CREDIT',
          label: 'a',
          score: 1
        },
        {
          id: 3,
          type: 'NO_CREDIT',
          label: 'b',
          score: 0
        }
      ] as unknown as CodeData[];

      const duplicated = service.duplicateCode(codeList, 0) as CodeData;
      expect(typeof duplicated).not.toBe('string');
      expect(duplicated.id).toBe(4);
      expect(codeList.length).toBe(3);
      expect(codeList[1].id).toBe(4);
    });
  });

  describe('getVariableAliasById / getVariableAliasByIdListString', () => {
    beforeEach(() => {
      service.setCodingScheme({
        variableCodings: [
          { id: 'v1', alias: 'A', sourceType: 'BASE' } as unknown as VariableCodingData,
          { id: 'v2', alias: '', sourceType: 'BASE' } as unknown as VariableCodingData
        ]
      } as unknown as never);
    });

    it('getVariableAliasById should return alias, id, or "?" for missing', () => {
      expect(service.getVariableAliasById('v1')).toBe('A');
      expect(service.getVariableAliasById('v2')).toBe('v2');
      expect(service.getVariableAliasById('missing')).toBe('?');
      expect(service.getVariableAliasById('')).toBe('?');
    });

    it('getVariableAliasByIdListString should join aliases and append ellipsis if maxEntries < length', () => {
      expect(service.getVariableAliasByIdListString(['v1', 'v2'], 0)).toBe('A, v2');
      expect(service.getVariableAliasByIdListString(['v1', 'v2'], 1)).toBe('A, ...');
      service.setCodingScheme(null);
      expect(service.getVariableAliasByIdListString(['v1'], 1)).toBe('');
    });
  });

  describe('getBaseVarsList', () => {
    it('should return empty list when no scheme and filter BASE types otherwise', () => {
      service.setCodingScheme(null);
      expect(service.getBaseVarsList()).toEqual([]);

      service.setCodingScheme({
        variableCodings: [
          { id: 'v1', alias: 'A', sourceType: 'BASE' } as unknown as VariableCodingData,
          { id: 'v2', alias: 'B', sourceType: 'DERIVE' } as unknown as VariableCodingData
        ]
      } as unknown as never);

      const base = service.getBaseVarsList();
      expect(base.length).toBe(1);
      expect(base[0].id).toBe('v1');
    });
  });

  describe('getCodingProblemsForVarCoding', () => {
    it('should return validation problems for the variable id or alias', () => {
      service.setVarList([]);
      service.setCodingScheme({
        variableCodings: [
          { id: 'v1', alias: 'A', sourceType: 'BASE' } as unknown as VariableCodingData,
          { id: 'v2', alias: 'B', sourceType: 'BASE' } as unknown as VariableCodingData
        ]
      } as unknown as never);
      spyOn(CodingSchemeFactory, 'validate').and.returnValue([
        {
          variableId: 'A',
          variableLabel: 'A',
          type: 'RULE_PARAMETER_INVALID',
          breaking: true,
          code: '1'
        },
        {
          variableId: 'v1',
          variableLabel: 'A',
          type: 'RULE_REGEX_INVALID',
          breaking: true,
          code: '2'
        },
        {
          variableId: 'B',
          variableLabel: 'B',
          type: 'VACANT',
          breaking: false
        }
      ] as CodingSchemeProblem[]);

      const problems = service.getCodingProblemsForVarCoding(
        { id: 'v1', alias: 'A', sourceType: 'BASE' } as unknown as VariableCodingData
      );

      expect(problems.map(problem => problem.type)).toEqual([
        'RULE_PARAMETER_INVALID',
        'RULE_REGEX_INVALID'
      ]);
    });

    it('should return an empty list when validation fails', () => {
      service.setCodingScheme({
        variableCodings: [
          { id: 'v1', alias: 'A', sourceType: 'BASE' } as unknown as VariableCodingData
        ]
      } as unknown as never);
      spyOn(CodingSchemeFactory, 'validate').and.throwError('boom');

      expect(service.getCodingProblemsForVarCoding(
        { id: 'v1', alias: 'A', sourceType: 'BASE' } as unknown as VariableCodingData
      )).toEqual([]);
    });
  });

  describe('getVarInfoByCoding', () => {
    beforeEach(() => {
      service.setVarList([
        {
          id: 'base1',
          alias: 'B1',
          type: 'integer',
          format: '',
          multiple: false,
          nullable: false,
          values: [],
          valuePositionLabels: [],
          valuesComplete: true,
          page: ''
        } as unknown as never
      ]);
      service.setCodingScheme({
        variableCodings: [
          {
            id: 'src1',
            alias: 'S1',
            sourceType: 'BASE',
            codes: [
              {
                id: 1, type: 'FULL_CREDIT', label: '', score: 1
              },
              {
                id: 2, type: 'NO_CREDIT', label: '', score: 0
              }
            ]
          } as unknown as VariableCodingData,
          {
            id: 'src2',
            alias: 'S2',
            sourceType: 'BASE',
            codes: [{
              id: 3, type: 'FULL_CREDIT', label: '', score: 1
            }]
          } as unknown as VariableCodingData
        ]
      } as unknown as never);
    });

    it('should return variable info from varList for BASE source type', () => {
      const info = service.getVarInfoByCoding(
        { id: 'base1', alias: 'x', sourceType: 'BASE' } as unknown as VariableCodingData
      );
      expect(info?.id).toBe('base1');
    });

    it('should resolve COPY_VALUE from first derive source', () => {
      const info = service.getVarInfoByCoding({
        id: 'cv',
        alias: 'cv',
        sourceType: 'COPY_VALUE',
        deriveSources: ['base1']
      } as unknown as VariableCodingData);
      expect(info?.id).toBe('base1');
    });

    it('should build synthetic VariableInfo for CONCAT_CODE (codes count < 10)', () => {
      const info = service.getVarInfoByCoding({
        id: 'cc',
        alias: 'CC',
        sourceType: 'CONCAT_CODE',
        deriveSources: ['src1', 'src2']
      } as unknown as VariableCodingData);

      expect(info).toBeTruthy();
      expect(info?.id).toBe('cc');
      expect(info?.type).toBe('string');
      const values = (info as unknown as { values: { value: string }[] }).values.map(v => v.value);
      // combinations: 1-3 and 2-3 (delimiter from @iqbspecs), so at least two entries
      expect(values.length).toBeGreaterThanOrEqual(2);
    });

    (['TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL', 'TAKE_EMPTY_AS_ZERO_IF_PARTIAL'] as const).forEach(option => {
      it(`excludes invalid IDs even on intended incomplete codes for ${option}`, () => {
        const derived: VariableCodingData = {
          id: '02',
          sourceType: 'CONCAT_CODE',
          deriveSources: ['02a', '02b'],
          sourceParameters: { processing: [option] }
        };
        const variableCodings: VariableCodingData[] = [
          { id: '02a', sourceType: 'BASE', codes: [{ id: 'INVALID', type: 'INTENDED_INCOMPLETE' }] },
          { id: '02b', sourceType: 'BASE', codes: [{ id: 11, type: 'INTENDED_INCOMPLETE' }] },
          derived
        ];
        service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
        const suggestions = () => service.getVarInfoByCoding(derived)?.values?.map(v => v.value);
        expect(suggestions()).toEqual(['x_11']);
        derived.sourceParameters = { processing: [option, 'SORT'] };
        expect(suggestions()).toEqual(['11_x']);
      });

      it(`suggests the intended incomplete code with x for ${option}`, () => {
        const derived: VariableCodingData = {
          id: '02',
          sourceType: 'CONCAT_CODE',
          deriveSources: ['02a', '02b'],
          sourceParameters: { processing: [option] },
          codes: [{ id: 0, type: 'RESIDUAL', manualInstruction: 'Check both answers together' }]
        };
        const variableCodings: VariableCodingData[] = [
          { id: '02a', sourceType: 'BASE', codes: [{ id: 0, type: 'INTENDED_INCOMPLETE' }] },
          { id: '02b', sourceType: 'BASE', codes: [{ id: 11, type: 'INTENDED_INCOMPLETE' }] },
          derived
        ];
        service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
        const suggestions = () => service.getVarInfoByCoding(derived)?.values?.map(v => v.value);
        expect(suggestions()).toEqual(['0_11', '0_x', 'x_11']);
        const displayed = option === 'TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL';
        const result = CodingSchemeFactory.code([
          { id: '02a', value: 'CC', status: 'VALUE_CHANGED' },
          { id: '02b', value: displayed ? null : '', status: displayed ? 'DISPLAYED' : 'VALUE_CHANGED' }
        ], variableCodings).find(response => response.id === '02');
        expect(result?.value).toBe('0_x');
        expect(result?.status).toBe('CODING_INCOMPLETE');

        derived.sourceParameters = { processing: [option, 'SORT', 'TAKE_NOT_REACHED_AS_ZERO_IF_PARTIAL'] };
        expect(suggestions()).toEqual(['0_11', '0_x', '11_x']);
        derived.sourceParameters = { processing: [] };
        expect(suggestions()).toEqual(['0_11']);
      });
    });

    describe('CONCAT_CODE after base response processing', () => {
      const displayed = 'TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL';
      const empty = 'TAKE_EMPTY_AS_ZERO_IF_PARTIAL';
      const unreached = 'TAKE_NOT_REACHED_AS_ZERO_IF_PARTIAL';

      function setup(
        baseProcessing: SourceProcessingType[],
        processing: SourceProcessingType[],
        firstType: 'INTENDED_INCOMPLETE' | 'RESIDUAL_AUTO' = 'INTENDED_INCOMPLETE',
        copySecond = false
      ) {
        const derived: VariableCodingData = {
          id: '02',
          sourceType: 'CONCAT_CODE',
          deriveSources: ['02a', '02b'],
          sourceParameters: { processing },
          codes: [{ id: 1, type: 'RESIDUAL_AUTO' }]
        };
        const variableCodings: VariableCodingData[] = [
          { id: '02a', sourceType: 'BASE', codes: [{ id: 0, type: firstType }] },
          {
            id: '02b',
            sourceType: 'BASE',
            codes: [{ id: 11, type: 'INTENDED_INCOMPLETE' }],
            sourceParameters: { processing: baseProcessing }
          },
          derived
        ];
        if (copySecond) {
          variableCodings.splice(2, 0, {
            id: 'copy',
            sourceType: 'COPY_VALUE',
            deriveSources: ['02b'],
            codes: [{ id: 11, type: 'INTENDED_INCOMPLETE' }]
          });
          variableCodings[1].codes = [{ id: 9, type: 'RESIDUAL_AUTO' }];
          derived.deriveSources = ['02a', 'copy'];
        }
        service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
        function evaluate(status: 'DISPLAYED' | 'NOT_REACHED' | 'VALUE_CHANGED', value: string | null) {
          return CodingSchemeFactory.code([
            { id: '02a', value: 'CC', status: 'VALUE_CHANGED' }, { id: '02b', value, status }
          ], variableCodings).find(response => response.id === '02');
        }
        return { evaluate, values: service.getVarInfoByCoding(derived)?.values?.map(v => v.value) };
      }

      it('uses the base status settings but the copy’s own codes for displayed and unreached answers', () => {
        const cases = [
          ['DISPLAYED', 'TAKE_DISPLAYED_AS_VALUE_CHANGED', displayed, 'INTENDED_INCOMPLETE'],
          ['NOT_REACHED', 'TAKE_NOT_REACHED_AS_VALUE_CHANGED', unreached, 'RESIDUAL_AUTO']
        ] as const;
        cases.forEach(([status, normalize, option, type]) => {
          const converted = setup([normalize], [option], type, true);
          expect(converted.evaluate(status, null)?.value).toBe('0_11');
          expect(converted.values).toEqual(setup([normalize], [option], type).values);
          expect(converted.values).not.toContain('0_x');
          const unchanged = setup([], [option], type, true);
          expect(unchanged.evaluate(status, null)?.value).toBe('0_x');
          expect(unchanged.values).toContain('0_x');
          const independent = setup([normalize], [option, empty], type, true);
          expect(independent.evaluate('VALUE_CHANGED', '')?.value).toBe('0_x');
          expect(independent.values).toContain('0_x');
        });
      });

      it('replaces a shared missing input consistently across its copies', () => {
        const base: VariableCodingData = {
          id: 'a', sourceType: 'BASE', codes: [{ id: 0, type: 'INTENDED_INCOMPLETE' }]
        };
        const copy: VariableCodingData = {
          id: 'b', sourceType: 'COPY_VALUE', deriveSources: ['a'], codes: [{ id: 11, type: 'INTENDED_INCOMPLETE' }]
        };
        const derived: VariableCodingData = {
          id: 'd',
          sourceType: 'CONCAT_CODE',
          deriveSources: ['a', 'b'],
          sourceParameters: { processing: [displayed, empty] },
          codes: [{ id: 1, type: 'RESIDUAL_AUTO' }]
        };
        const variableCodings = [base, copy, derived];
        service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
        const values = () => service.getVarInfoByCoding(derived)?.values?.map(v => v.value);
        expect(values()).toEqual(['0_11']);

        variableCodings.unshift(
          { ...copy, id: 'sibling', codes: [{ id: 2, type: 'RESIDUAL_AUTO' }] },
          { id: 'other', sourceType: 'BASE', codes: [{ id: 3, type: 'RESIDUAL_AUTO' }] }
        );
        derived.deriveSources = ['sibling', 'other', 'b'];
        service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
        const result = CodingSchemeFactory.code([
          { id: 'a', value: null, status: 'DISPLAYED' }, { id: 'other', value: 'Y', status: 'VALUE_CHANGED' }
        ], variableCodings).find(response => response.id === 'd');
        expect(result?.value).toBe('x_3_x');
        expect(values()).toEqual(['2_3_11', '2_x_11', 'x_3_x']);
      });

      it('keeps an empty replacement caused by the copy’s own invalid rule', () => {
        const derived: VariableCodingData = {
          id: 'd',
          sourceType: 'CONCAT_CODE',
          deriveSources: ['a', 'b'],
          sourceParameters: { processing: [empty] },
          codes: [{ id: 1, type: 'RESIDUAL_AUTO' }]
        };
        const variableCodings: VariableCodingData[] = [
          { id: 'a', sourceType: 'BASE', codes: [{ id: 0, type: 'INTENDED_INCOMPLETE' }] },
          {
            id: 'b',
            sourceType: 'COPY_VALUE',
            deriveSources: ['a'],
            codes: [
              { id: 'INVALID', type: 'NO_CREDIT', ruleSets: [{ rules: [{ method: 'IS_NULL' }] }] },
              { id: 11, type: 'INTENDED_INCOMPLETE' }
            ]
          },
          derived
        ];
        service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
        const result = CodingSchemeFactory.code([
          { id: 'a', value: 0, status: 'VALUE_CHANGED' }
        ], variableCodings).find(response => response.id === 'd');
        expect(result?.value).toBe('0_x');
        const values = () => service.getVarInfoByCoding(derived)?.values?.map(v => v.value);
        expect(values()).toEqual(['0_11', '0_x']);

        // An invalid non-empty answer does not enable an independent empty replacement.
        variableCodings[1].codes![0].ruleSets = [{ rules: [{ method: 'MATCH', parameters: ['A'] }] }];
        service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
        expect(values()).toEqual(['0_11']);
      });

      it('follows copy chains and skips suggestions for broken or cyclic paths', () => {
        const base: VariableCodingData = {
          id: 'a', sourceType: 'BASE', sourceParameters: { processing: ['TAKE_DISPLAYED_AS_VALUE_CHANGED'] }
        };
        const first: VariableCodingData = { id: 'b', sourceType: 'COPY_VALUE', deriveSources: ['a'] };
        const derived: VariableCodingData = {
          id: 'd',
          sourceType: 'CONCAT_CODE',
          deriveSources: ['c', 'other'],
          sourceParameters: { processing: [displayed, 'SORT'] }
        };
        const values = () => {
          const variableCodings: VariableCodingData[] = [
            base, first, {
              ...first, id: 'c', deriveSources: ['b'], codes: [{ id: 2, type: 'RESIDUAL_AUTO' }]
            },
            { id: 'other', sourceType: 'BASE', codes: [{ id: 1, type: 'RESIDUAL_AUTO' }] }, derived
          ];
          service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
          return service.getVarInfoByCoding(derived)?.values?.map(v => v.value);
        };
        expect(values()).toEqual(['1_2', '2_x']);
        first.deriveSources = ['missing'];
        expect(values()).toEqual([]);
        first.deriveSources = ['c'];
        expect(values()).toEqual([]);
      });

      it('keeps x only at positions where a displayed response stays displayed', () => {
        const { evaluate, values } = setup(['TAKE_DISPLAYED_AS_VALUE_CHANGED'], [displayed]);
        expect(evaluate('DISPLAYED', null)?.value).toBe('0_11');
        expect(values).toEqual(['0_11', 'x_11']);
        expect(setup(['TAKE_DISPLAYED_AS_VALUE_CHANGED'], [displayed, 'SORT']).values)
          .toEqual(['0_11', '11_x']);
      });

      it('keeps an independent empty replacement when displayed responses are normalized', () => {
        const { evaluate, values } = setup(['TAKE_DISPLAYED_AS_VALUE_CHANGED'], [displayed, empty]);
        expect(evaluate('VALUE_CHANGED', '')?.value).toBe('0_x');
        expect(values).toEqual(['0_11', '0_x', 'x_11']);
      });

      it('requires a regular code if this position can only be replaced when unreached', () => {
        const intended = setup(['TAKE_DISPLAYED_AS_VALUE_CHANGED'], [displayed, unreached]);
        expect(intended.evaluate('NOT_REACHED', null)?.status).toBe('INVALID');
        expect(intended.values).toEqual(['0_11', 'x_11']);
        const regular = setup(['TAKE_DISPLAYED_AS_VALUE_CHANGED'], [displayed, unreached], 'RESIDUAL_AUTO');
        expect(regular.evaluate('NOT_REACHED', null)?.value).toBe('0_x');
        expect(regular.values).toEqual(['0_11', '0_x', 'x_11']);
      });

      it('omits x when an unreached response is treated as changed', () => {
        const { evaluate, values } = setup(['TAKE_NOT_REACHED_AS_VALUE_CHANGED'], [unreached], 'RESIDUAL_AUTO');
        expect(evaluate('NOT_REACHED', null)?.value).toBe('0_11');
        expect(values).toEqual(['0_11']);
      });
    });

    (['INTENDED_INCOMPLETE', 'RESIDUAL_AUTO'] as const).forEach(type => {
      it(`should match the derivation for code 11 from ${type} beside an unreached source`, () => {
        const first: VariableCodingData = { id: 'a', sourceType: 'BASE', codes: [{ id: 11, type }] };
        const second: VariableCodingData = {
          id: 'b', sourceType: 'BASE', codes: [{ id: 11, type: 'RESIDUAL_AUTO' }]
        };
        const derived: VariableCodingData = {
          id: 'd',
          sourceType: 'CONCAT_CODE',
          deriveSources: ['a', 'b'],
          sourceParameters: { processing: ['TAKE_NOT_REACHED_AS_ZERO_IF_PARTIAL'] }
        };
        const variableCodings = [first, second, derived];
        service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
        const suggestions = service.getVarInfoByCoding(derived)?.values?.map(v => v.value);
        const result = CodingSchemeFactory.code([
          { id: 'a', value: 'Apfel', status: 'VALUE_CHANGED' },
          { id: 'b', value: null, status: 'NOT_REACHED' }
        ], variableCodings).find(response => response.id === 'd');

        if (type === 'INTENDED_INCOMPLETE') {
          expect(result?.status).toBe('INVALID');
          expect(suggestions).not.toContain('11_x');
        } else {
          expect(result?.value).toBe('11_x');
          expect(suggestions).toContain('11_x');
        }
        expect(suggestions).toContain('11_11');
        expect(suggestions).toContain('x_11');

        derived.sourceParameters = { processing: ['TAKE_NOT_REACHED_AS_ZERO_IF_PARTIAL', 'SORT'] };
        expect(service.getVarInfoByCoding(derived)?.values?.map(v => v.value)).toContain('11_x');
      });
    });

    describe('CONCAT_CODE suggestions with three sources', () => {
      function evaluate(firstCode: CodeData, sort: boolean) {
        const processing: SourceProcessingType[] = ['TAKE_NOT_REACHED_AS_ZERO_IF_PARTIAL'];
        if (sort) processing.push('SORT');
        const derived: VariableCodingData = {
          id: 'd',
          sourceType: 'CONCAT_CODE',
          deriveSources: ['a', 'b', 'c'],
          sourceParameters: { processing },
          codes: [{ id: 4, type: 'RESIDUAL_AUTO' }]
        };
        const variableCodings: VariableCodingData[] = [
          { id: 'a', sourceType: 'BASE', codes: [firstCode] },
          { id: 'b', sourceType: 'BASE', codes: [{ id: 1, type: 'RESIDUAL_AUTO' }] },
          { id: 'c', sourceType: 'BASE', codes: [{ id: 2, type: 'RESIDUAL_AUTO' }] },
          derived
        ];
        service.setCodingScheme(new CodingScheme({ version: '3.6', variableCodings }));
        const suggestions = service.getVarInfoByCoding(derived)?.values?.map(v => v.value);
        const result = CodingSchemeFactory.code([
          { id: 'a', value: 'Apfel', status: 'VALUE_CHANGED' },
          { id: 'b', value: 'Birne', status: 'VALUE_CHANGED' },
          { id: 'c', value: null, status: 'NOT_REACHED' }
        ], variableCodings).find(response => response.id === 'd');
        return { result, suggestions };
      }

      [false, true].forEach(sort => {
        it(`keeps the legacy INTENDED_INCOMPLETE code ID intact (SORT=${sort})`, () => {
          const { result, suggestions } = evaluate({ id: 'INTENDED_INCOMPLETE', type: 'INTENDED_INCOMPLETE' }, sort);
          const expected = sort ? '1_INTENDED_INCOMPLETE_x' : 'INTENDED_INCOMPLETE_1_x';
          expect(result?.status).toBe('CODING_COMPLETE');
          expect(result?.value).toBe(expected);
          expect(suggestions).toContain(expected);
          expect(suggestions).not.toContain('INTENDED_INCOMPLETE_x_x');
        });

        it(`excludes an invalid residual while allowing its source to be unreached (SORT=${sort})`, () => {
          const { result, suggestions } = evaluate({ id: 'INVALID', type: 'RESIDUAL_AUTO' }, sort);
          expect(result?.status).toBe('INVALID');
          expect(result?.value).toBeNull();
          expect(suggestions).not.toContain(sort ? '1_INVALID_x' : 'INVALID_1_x');
          expect(suggestions).toContain(sort ? '1_x_x' : 'x_1_x');
        });
      });
    });

    it('should retain four-source CONCAT_CODE combinations when partial credit is enabled', () => {
      const sources: VariableCodingData[] = ['a', 'b', 'c', 'd'].map(id => ({
        id,
        sourceType: 'BASE',
        codes: [{ id: 0, type: 'NO_CREDIT', score: 0 }, { id: 1, type: 'FULL_CREDIT', score: 1 }]
      }));
      service.setCodingScheme({ variableCodings: sources } as unknown as never);
      const derived: VariableCodingData = {
        id: 'partial', sourceType: 'CONCAT_CODE', deriveSources: sources.map(source => source.id)
      };
      expect(service.getVarInfoByCoding(derived)?.values?.length).toBe(16);
      derived.sourceParameters = { processing: ['TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL'] };
      const values = service.getVarInfoByCoding(derived)?.values?.map(value => value.value);
      expect(values?.length).toBe(80);
      expect(values).toContain('1_1_1_1');
      expect(values).toContain('1_1_1_x');
      expect(values).toContain('0_x_x_x');
      expect(values).not.toContain('x_x_x_x');
    });

    it('should return CONCAT_CODE info with empty values list when combinations exceed limit', () => {
      const manyCodes = Array.from({ length: 10 }).map((_, idx) => ({
        id: idx + 1,
        type: 'FULL_CREDIT',
        label: '',
        score: 1
      })) as unknown as CodeData[];
      service.setCodingScheme({
        variableCodings: [
          {
            id: 'srcMany',
            alias: 'SM',
            sourceType: 'BASE',
            codes: manyCodes
          } as unknown as VariableCodingData
        ]
      } as unknown as never);

      const info = service.getVarInfoByCoding({
        id: 'cc2',
        alias: 'CC2',
        sourceType: 'CONCAT_CODE',
        deriveSources: ['srcMany']
      } as unknown as VariableCodingData);

      expect(info?.id).toBe('cc2');
      expect(info?.type).toBe('string');
      expect((info as unknown as { values: unknown[] }).values.length).toBe(0);
    });

    [
      'TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL',
      'TAKE_EMPTY_AS_ZERO_IF_PARTIAL',
      'TAKE_NOT_REACHED_AS_ZERO_IF_PARTIAL'
    ].forEach(option => {
      it(`should include partial CONCAT_CODE values for ${option} without inventing x_x`, () => {
        const source: VariableCodingData = {
          id: 'zero', sourceType: 'BASE', codes: [{ id: 0, type: 'NO_CREDIT', score: 0 }]
        };
        service.setCodingScheme({ variableCodings: [source, { ...source, id: 'other' }] } as unknown as never);
        const info = service.getVarInfoByCoding({
          id: 'partial',
          sourceType: 'CONCAT_CODE',
          deriveSources: ['zero', 'other'],
          sourceParameters: { processing: [option as SourceProcessingType] }
        });
        const values = info?.values?.map(v => v.value);
        expect(values).toContain('0_x');
        expect(values).toContain('x_0');
        expect(values).toContain('0_0');
        expect(values).not.toContain('x_x');
        expect(source.codes).toEqual([{ id: 0, type: 'NO_CREDIT', score: 0 }]);
      });
    });

    it(
      'should return integer synthetic VariableInfo for derive sources (non CONCAT_CODE) and undefined otherwise',
      () => {
        const info = service.getVarInfoByCoding({
          id: 'd',
          alias: 'D',
          sourceType: 'DERIVE',
          deriveSources: ['src1']
        } as unknown as VariableCodingData);
        expect(info?.type).toBe('integer');

        const undef = service.getVarInfoByCoding(
          { id: 'x', alias: 'X', sourceType: 'DERIVE' } as unknown as VariableCodingData
        );
        expect(undef).toBeUndefined();
      }
    );
  });

  describe('deleteCode', () => {
    it('should enforce access and bounds', () => {
      const codeList: CodeData[] = [
        {
          id: 1, type: 'FULL_CREDIT', label: '', score: 1
        } as unknown as CodeData
      ];

      service.setUserRole('RO');
      expect(service.deleteCode(codeList, 0)).toBeFalse();
      expect(codeList.length).toBe(1);

      service.setUserRole('RW_MAXIMAL');
      expect(service.deleteCode(codeList, 99)).toBeFalse();
      expect(service.deleteCode(codeList, 0)).toBeTrue();
      expect(codeList.length).toBe(0);
    });
  });

  describe('addCode - additional branches', () => {
    it('should allocate new id based on type order and keep list sorted by type', () => {
      service.setUserRole('RW_MAXIMAL');
      const codeList: CodeData[] = [
        {
          id: 4, type: 'NO_CREDIT', label: 'b', score: 0
        } as unknown as CodeData
      ];

      const created = service.addCode(codeList, 'FULL_CREDIT') as CodeData;
      expect(typeof created).not.toBe('string');
      expect(created.id).toBe(1);
      expect(codeList[0].type as CodeType).toBe('FULL_CREDIT');
    });

    it('should pick maxCode+1 if suggested id is already used', () => {
      service.setUserRole('RW_MAXIMAL');
      const codeList: CodeData[] = [
        {
          id: 1, type: 'FULL_CREDIT', label: 'a', score: 1
        } as unknown as CodeData,
        {
          id: 2, type: 'PARTIAL_CREDIT', label: 'p', score: 0
        } as unknown as CodeData
      ];

      const created = service.addCode(codeList, 'FULL_CREDIT') as CodeData;
      expect(typeof created).not.toBe('string');
      expect(created.id).toBe(3);
    });

    it('should return type-not-supported for unknown code types', () => {
      service.setUserRole('RW_MAXIMAL');
      expect(service.addCode([], 'INVALID' as unknown as CodeType)).toBe('code.error-message.type-not-supported');
    });

    it('should create intended incomplete code with id 0 and empty manualInstruction', () => {
      service.setUserRole('RW_MAXIMAL');
      const codeList: CodeData[] = [];

      const created = service.addCode(codeList, 'INTENDED_INCOMPLETE') as CodeData;

      expect(typeof created).not.toBe('string');
      expect(created.type).toBe('INTENDED_INCOMPLETE');
      expect(created.id).toBe(0);
      expect(created.manualInstruction).toBe('');
      expect(codeList.length).toBe(1);
    });
  });

  describe('sortCodes', () => {
    it('should sort by type order then id, and place null ids first within same type', () => {
      const codeList: CodeData[] = [
        {
          id: 3, type: 'NO_CREDIT', label: '', score: 0
        } as unknown as CodeData,
        {
          id: null, type: 'NO_CREDIT', label: '', score: 0
        } as unknown as CodeData,
        {
          id: 2, type: 'FULL_CREDIT', label: '', score: 1
        } as unknown as CodeData,
        {
          id: 1, type: 'FULL_CREDIT', label: '', score: 1
        } as unknown as CodeData
      ];

      service.sortCodes(codeList);

      expect(codeList.map(c => `${c.type}:${c.id}`)).toEqual([
        'FULL_CREDIT:1',
        'FULL_CREDIT:2',
        'NO_CREDIT:null',
        'NO_CREDIT:3'
      ]);
    });

    it('should normalise code ids when requested', () => {
      const codeList: CodeData[] = [
        {
          id: 5, type: 'FULL_CREDIT', label: '', score: 1
        } as unknown as CodeData,
        {
          id: 9, type: 'FULL_CREDIT', label: '', score: 1
        } as unknown as CodeData,
        {
          id: 22, type: 'NO_CREDIT', label: '', score: 0
        } as unknown as CodeData,
        {
          id: 0, type: 'RESIDUAL', label: '', score: 0
        } as unknown as CodeData
      ];

      service.sortCodes(codeList, true);

      // FULL_CREDIT is typeIndex 0 => start at 11
      const full = codeList.filter(c => c.type === 'FULL_CREDIT').map(c => c.id);
      expect(full).toEqual([11, 12]);
      // Residual should remain 0 when it's the only residual
      expect(codeList.find(c => c.type === 'RESIDUAL')?.id).toBe(0);
    });
  });
});
