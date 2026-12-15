import { codebookTexts } from '../../../codebook-generator/codebook-texts';

describe('codebook texts', () => {
  it('provides all German entries in English', () => {
    const english = codebookTexts('en');
    expect(english.language).toBe('en');
    expect(Object.keys(english).sort()).toEqual(Object.keys(codebookTexts('de')).sort());
  });
});
