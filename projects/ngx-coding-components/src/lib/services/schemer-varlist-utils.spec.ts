import type { VariableInfoInput } from '@iqb/responses/variable-info';
import { activateBaseVariableInfos, parseVarListInput } from './schemer-varlist-utils';

describe('schemer-varlist-utils', () => {
  it('updates writable entries when the selection also contains a frozen entry and a new variable', () => {
    const writable: VariableInfoInput = { id: 'editable', type: 'NO_VALUE' };
    const frozen = Object.freeze({ id: 'frozen', type: 'NO_VALUE' as const });
    const hostList = [writable, frozen];
    const activated = activateBaseVariableInfos(hostList, [
      { id: 'new', sourceType: 'BASE_NO_VALUE' },
      { id: 'frozen', sourceType: 'BASE_NO_VALUE' },
      { id: 'editable', sourceType: 'BASE_NO_VALUE' }
    ]);
    expect(writable.type).toBe('STRING');
    expect(frozen.type).toBe('NO_VALUE');
    expect(hostList.length).toBe(2);
    expect(activated.map(variable => variable.type)).toEqual(['STRING', 'STRING', 'STRING']);
    expect(activated[0]).toBe(writable);
  });

  describe('parseVarListInput', () => {
    it('should return [] for nullish/empty input', () => {
      expect(parseVarListInput(null)).toEqual([]);
      expect(parseVarListInput(undefined)).toEqual([]);
      expect(parseVarListInput('')).toEqual([]);
    });

    it('should parse JSON string input', () => {
      const json = JSON.stringify([
        {
          id: 'v1',
          alias: 'A',
          type: 'string',
          format: '',
          multiple: false,
          nullable: false,
          values: [],
          valuePositionLabels: [],
          valuesComplete: true,
          page: ''
        }
      ]);

      const result = parseVarListInput(json);
      expect(result.length).toBe(1);
      expect(result[0].id).toBe('v1');
      expect(result[0].alias).toBe('A');
    });

    it('should return [] for invalid JSON', () => {
      expect(parseVarListInput('[invalid')).toEqual([]);
    });

    it('should return arrays/objects unchanged (cast)', () => {
      const arrUnknown = [{ id: 'x' }] as unknown;
      expect(parseVarListInput(arrUnknown as unknown as never)).toBe(arrUnknown as unknown as never);

      const objUnknown = { foo: 'bar' } as unknown;
      expect(parseVarListInput(objUnknown as unknown as never)).toBe(objUnknown as unknown as never);
    });
  });
});
