import { VariableCodingData } from '@iqbspecs/coding-scheme/coding-scheme.interface';
import { analyzeDerivedSources } from './derived-variable-sources';
import { validateCodingScheme } from './coding-scheme-validation';

const base = (id: string, alias?: string): VariableCodingData => ({ id, alias, sourceType: 'BASE' });
const derived = (id: string, ...deriveSources: string[]): VariableCodingData => ({
  id, sourceType: 'SUM_SCORE', deriveSources
});

describe('derived variable source reporting', () => {
  it('resolves unique aliases and nested sources in first occurrence order, preferring technical IDs', () => {
    const codings = [derived('total', 'b', 'part', 'a'), derived('part', 'ALIAS', 'b'),
      base('a', 'ALIAS'), base('b'), base('collision', 'b')];
    expect(analyzeDerivedSources(codings).derivedVariables).toEqual([
      { id: 'total', basedOn: ['b', 'a'] }, { id: 'part', basedOn: ['a', 'b'] }
    ]);
  });

  it('omits incomplete mappings and their dependents and distinguishes a valid empty result', () => {
    const codings = [base('x', 'dup'), base('y', 'dup'), { id: 's', sourceType: 'BASE_NO_VALUE' } as VariableCodingData,
      derived('empty', 's'), derived('missing', 'x', 'gone'), derived('invalid', 'missing', 's'),
      derived('ambiguous', 'dup'), derived('a', 'x', 'b'), derived('b', 'a'), derived('noRefs'),
      derived('ok', 'empty', 'y')];
    expect(analyzeDerivedSources(codings).derivedVariables).toEqual([
      { id: 'empty', basedOn: [] }, { id: 'ok', basedOn: ['y'] }
    ]);
    const problems = validateCodingScheme([], codings);
    expect(problems).toContain(jasmine.objectContaining({ type: 'AMBIGUOUS_SOURCE', variableId: 'ambiguous' }));
    expect(problems).toContain(jasmine.objectContaining({ type: 'SOURCE_MISSING', variableId: 'missing' }));
    expect(problems).toContain(jasmine.objectContaining({ type: 'CYCLIC_DERIVATION', variableId: 'a' }));
  });

  it('reports every overlapping cycle member, including finished branches, but excludes dependents', () => {
    const codings = [
      derived('dependent', 'a', 'ok'), derived('a', 'b', 'c'), { ...derived('b', 'a'), alias: 'branch' },
      derived('c', 'branch', 'ok'), derived('self', 'self'), derived('ok', 'answer'), base('answer')
    ];
    [codings, [...codings].reverse()].forEach(order => {
      expect(analyzeDerivedSources(order).derivedVariables).toEqual([{ id: 'ok', basedOn: ['answer'] }]);
      const problems = validateCodingScheme([{ id: 'answer', type: 'STRING' }], order);
      expect(problems.filter(p => p.type === 'CYCLIC_DERIVATION').map(p => p.variableId).sort())
        .toEqual(['a', 'branch', 'c', 'self']);
    });
  });

  it('rejects malformed imported lists and their dependents without changing other mappings or the input', () => {
    [{}, 17, 'a', ['a', null], { length: -1 }, ['']].forEach(deriveSources => {
      const codings: VariableCodingData[] = JSON.parse(JSON.stringify([
        base('a'), { ...derived('bad'), deriveSources }, derived('dependent', 'bad', 'a'), derived('ok', 'a')
      ]));
      expect(analyzeDerivedSources(codings).derivedVariables).toEqual([{ id: 'ok', basedOn: ['a'] }]);
      const problems = validateCodingScheme([{ id: 'a', type: 'STRING' }], codings);
      expect(problems).toContain(jasmine.objectContaining({ type: 'SOURCE_MISSING', variableId: 'bad' }));
      expect(codings[1].deriveSources as unknown).toEqual(deriveSources);
    });
  });

  it('resolves a legacy alias for reporting without rewriting the scheme passed to coding validation', () => {
    const codings = [base('a', 'alias'), derived('d', 'alias')];
    expect(analyzeDerivedSources(codings).derivedVariables).toEqual([{ id: 'd', basedOn: ['a'] }]);
    validateCodingScheme([{ id: 'a', type: 'STRING' }], codings);
    expect(codings[1].deriveSources).toEqual(['alias']);
  });
});
