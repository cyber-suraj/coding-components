import { Injectable, signal } from '@angular/core';
import {
  CodingFactory,
  CodingSchemeFactory,
  CodingSchemeProblem,
  CodingToTextMode,
  normalizeVariableInfoType
} from '@iqb/responses';
import {
  CodeData,
  CodeType,
  SourceProcessingType,
  VariableCodingData
} from '@iqbspecs/coding-scheme/coding-scheme.interface';
import {
  CodingScheme,
  DeriveConcatDelimiter,
  RuleMethodParameterCount
} from '@iqbspecs/coding-scheme';
import type { VariableInfoInput } from '@iqb/responses/variable-info';
import { sourceIds } from './derived-variable-sources';
import {
  addCode as addCodeOp,
  canPasteSingleCodeInto as canPasteSingleCodeIntoOp,
  copySingleCode as copySingleCodeOp,
  deleteCode as deleteCodeOp,
  duplicateCode as duplicateCodeOp,
  getPasteSingleCodeWarningKeys as getPasteSingleCodeWarningKeysOp,
  pasteSingleCode as pasteSingleCodeOp,
  sortCodes as sortCodesOp
} from './schemer-code-ops';

export type UserRoleType = 'RO' | 'RW_MINIMAL' | 'RW_MAXIMAL';
const COPIED_CODE_STORAGE_KEY = 'iqb-schemer-copied-code';
const COPIED_CODE_STORAGE_TYPE = 'iqb-schemer-code-clipboard';
const COPIED_CODE_STORAGE_VERSION = 1;

interface StoredCopiedCode {
  type: typeof COPIED_CODE_STORAGE_TYPE;
  version: typeof COPIED_CODE_STORAGE_VERSION;
  code: CodeData;
}

type ConcatContribution =
  | { value: string; kind: 'regular' | 'intended' }
  | { value: 'x'; kind: 'placeholder' | 'unreachedOnly'; origin: VariableCodingData };

// A copy has its own codes but inherits missing statuses from the value it copies.
function getCopyPath(id: string, byId: Map<string, VariableCodingData>): VariableCodingData[] {
  const path = new Set<VariableCodingData>();
  let coding = byId.get(id);
  while (coding && !path.has(coding)) {
    path.add(coding);
    if (coding.sourceType !== 'COPY_VALUE') return [...path];
    const sources = sourceIds(coding.deriveSources);
    if (sources.length !== 1) return [];
    coding = byId.get(sources[0]);
  }
  return [];
}

function getConcatContributions(codes: CodeData[]): ConcatContribution[] {
  return codes.flatMap<ConcatContribution>(code => {
    if (code.id === null || code.id === 'INVALID') return [];
    // An intentionally incomplete fallback keeps its configured ID, including legacy text IDs.
    if (code.type === 'INTENDED_INCOMPLETE') return [{ value: String(code.id), kind: 'intended' }];
    if (code.id === 'INTENDED_INCOMPLETE' && code.type !== 'RESIDUAL_AUTO') {
      // A matching rule with this status ID yields code 0 in Responses.
      return [{ value: '0', kind: 'intended' }];
    }
    return [{ value: String(code.id), kind: 'regular' }];
  });
}

function canInvalidateEmptyCopy(coding: VariableCodingData): boolean {
  if (coding.sourceType !== 'COPY_VALUE' || !coding.codes?.some(code => code.id === 'INVALID')) return false;
  // COPY_VALUE passes an empty list through and copies an empty scalar as null.
  return [null, []].some(value => CodingFactory.code({ id: coding.id, status: 'VALUE_CHANGED', value }, coding)
    .status === 'INVALID');
}

function getConcatPlaceholder(
  path: VariableCodingData[],
  processing: SourceProcessingType[]
): ConcatContribution | undefined {
  // Responses normalizes base statuses before evaluating the derived variable.
  const source = path[path.length - 1];
  const base = source.sourceType === 'BASE' ? source.sourceParameters?.processing : undefined;
  if (processing.includes('TAKE_EMPTY_AS_ZERO_IF_PARTIAL')) {
    // A copy can itself mark an empty value invalid without invalidating its input.
    const origin = path.find(canInvalidateEmptyCopy) ?? source;
    return { value: 'x', kind: 'placeholder', origin };
  }
  const displayed = processing.includes('TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL') &&
    !base?.includes('TAKE_DISPLAYED_AS_VALUE_CHANGED');
  if (displayed) return { value: 'x', kind: 'placeholder', origin: source };
  if (processing.includes('TAKE_NOT_REACHED_AS_ZERO_IF_PARTIAL') &&
    !base?.includes('TAKE_NOT_REACHED_AS_VALUE_CHANGED')) {
    return { value: 'x', kind: 'unreachedOnly', origin: source };
  }
  return undefined;
}

function getConcatCodeValues(
  sources: string[],
  codings: VariableCodingData[],
  processing: SourceProcessingType[] = []
): string[] {
  const byId = new Map(codings.map(coding => [coding.id, coding]));
  const totalCodes = sources.reduce((count, id) => count + (byId.get(id)?.codes?.length || 0), 0);
  if (totalCodes >= 10) return [];
  const paths = sources.map(id => getCopyPath(id, byId));
  if (paths.some(path => !path.length)) return [];

  let combinations: ConcatContribution[][] = [[]];
  paths.forEach(path => {
    const choices = getConcatContributions(path[0].codes || []);
    const placeholder = getConcatPlaceholder(path, processing);
    if (placeholder) choices.push(placeholder);
    if (choices.length === 1) {
      combinations.forEach(parts => parts.push(choices[0]));
    } else {
      combinations = combinations.flatMap(parts => choices.map(choice => [...parts, choice]));
    }
  });

  const sort = processing.includes('SORT');
  const values = new Set<string>();
  combinations.forEach(parts => {
    // An intended code can enable displayed and empty replacements, never an unreached-only one.
    if (!parts.some(part => part.kind === 'regular') &&
      (!parts.some(part => part.kind === 'intended') || parts.some(part => part.kind === 'unreachedOnly'))) return;
    // A missing input cannot simultaneously supply a code through another copy.
    const missing = new Set(parts.flatMap(part => ('origin' in part ? [part.origin] : [])));
    if (missing.size && parts.some((part, i) => (
      !('origin' in part) && paths[i].some(source => missing.has(source))
    ))) return;
    const tokens = parts.map(part => part.value);
    if (sort) tokens.sort();
    values.add(tokens.join(DeriveConcatDelimiter));
  });
  return [...values];
}

const getSessionStorage = (): Storage | null => {
  try {
    if (typeof globalThis === 'undefined' || !globalThis.sessionStorage) {
      return null;
    }
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
};

const readCopiedCodeFromStorage = (): CodeData | null => {
  const storage = getSessionStorage();
  if (!storage) return null;

  try {
    const serialized = storage.getItem(COPIED_CODE_STORAGE_KEY);
    if (!serialized) return null;
    const stored = JSON.parse(serialized) as StoredCopiedCode;
    if (
      stored?.type !== COPIED_CODE_STORAGE_TYPE ||
      stored?.version !== COPIED_CODE_STORAGE_VERSION ||
      !stored?.code
    ) {
      return null;
    }
    return stored.code;
  } catch {
    return null;
  }
};

const writeCopiedCodeToStorage = (code: CodeData | null): void => {
  const storage = getSessionStorage();
  if (!storage) return;

  try {
    if (!code) {
      storage.removeItem(COPIED_CODE_STORAGE_KEY);
      return;
    }
    storage.setItem(
      COPIED_CODE_STORAGE_KEY,
      JSON.stringify({
        type: COPIED_CODE_STORAGE_TYPE,
        version: COPIED_CODE_STORAGE_VERSION,
        code
      } satisfies StoredCopiedCode)
    );
  } catch {
    // Ignore quota and privacy-mode failures; the in-memory clipboard still works.
  }
};

@Injectable({
  providedIn: 'root'
})
export class SchemerService {
  private readonly _codingScheme = signal<CodingScheme | null>(null);
  private readonly _varList = signal<VariableInfoInput[]>([]);
  allVariableIds: string[] = [];
  ruleMethodParameterCount = RuleMethodParameterCount;
  private readonly _userRole = signal<UserRoleType>('RW_MAXIMAL');
  private readonly _copiedCode = signal<CodeData | null>(readCopiedCodeFromStorage());
  private readonly _codingToTextMode = signal<CodingToTextMode>('EXTENDED');

  orderOfCodeTypes: CodeType[] = [
    'FULL_CREDIT',
    'PARTIAL_CREDIT',
    'TO_CHECK',
    'NO_CREDIT',
    'UNSET',
    'INTENDED_INCOMPLETE',
    'RESIDUAL',
    'RESIDUAL_AUTO'
  ];

  get codingScheme(): CodingScheme | null {
    return this._codingScheme();
  }

  setCodingScheme(value: CodingScheme | null): void {
    this._codingScheme.set(value);
  }

  get varList(): VariableInfoInput[] {
    return this._varList();
  }

  setVarList(value: VariableInfoInput[]): void {
    this._varList.set(value || []);
  }

  get userRole(): UserRoleType {
    return this._userRole();
  }

  setUserRole(value: UserRoleType): void {
    this._userRole.set(value);
  }

  get copiedCode(): CodeData | null {
    return this.getCopiedCode();
  }

  setCopiedCode(value: CodeData | null): void {
    this._copiedCode.set(value);
    writeCopiedCodeToStorage(value);
  }

  get codingToTextMode(): CodingToTextMode {
    return this._codingToTextMode();
  }

  setCodingToTextMode(value: CodingToTextMode): void {
    this._codingToTextMode.set(value);
  }

  getVarInfoByCoding(varCoding: VariableCodingData): VariableInfoInput | undefined {
    if (varCoding.sourceType === 'BASE') {
      return this.varList.find(v => v.id === varCoding.id);
    }
    const sources = sourceIds(varCoding.deriveSources);
    if (varCoding.sourceType === 'COPY_VALUE') {
      if (sources.length > 0) {
        return this.varList.find(
          v => v.id === sources[0]
        );
      }
    } else if (varCoding.sourceType === 'CONCAT_CODE') {
      if (sources.length > 0) {
        const values = getConcatCodeValues(
          sources, this.codingScheme?.variableCodings || [], varCoding.sourceParameters?.processing
        );
        return <VariableInfoInput>{
          id: varCoding.id,
          alias: varCoding.alias,
          type: 'string',
          format: '',
          multiple: false,
          nullable: false,
          values: values.map(
            r => ({
              value: r,
              label: ''
            })
          ),
          valuePositionLabels: [],
          valuesComplete: true,
          page: ''
        };
      }
    } else if (sources.length > 0) {
      return <VariableInfoInput>{
        id: varCoding.id,
        alias: varCoding.alias,
        type: 'integer',
        format: '',
        multiple: false,
        nullable: false,
        values: [],
        valuePositionLabels: [],
        valuesComplete: false,
        page: ''
      };
    }
    return undefined;
  }

  copySingleCode(code: CodeData): boolean {
    const copied = copySingleCodeOp(code);
    if (!copied) return false;
    this.setCopiedCode(copied);
    return true;
  }

  canPasteSingleCodeInto(codeList: CodeData[]): boolean {
    return canPasteSingleCodeIntoOp(this.getCopiedCode(), codeList, this.userRole);
  }

  getPasteSingleCodeWarningKeys(
    targetCoding?: VariableCodingData | null,
    targetVarInfo?: VariableInfoInput
  ): string[] {
    return getPasteSingleCodeWarningKeysOp(
      this.getCopiedCode(),
      targetCoding,
      targetVarInfo
    );
  }

  pasteSingleCode(codeList: CodeData[]): CodeData | string {
    return pasteSingleCodeOp(
      this.getCopiedCode(),
      codeList,
      this.userRole,
      this.orderOfCodeTypes
    );
  }

  getCodingProblemsForVarCoding(varCoding: VariableCodingData | null | undefined): CodingSchemeProblem[] {
    if (!varCoding || !this.codingScheme?.variableCodings) return [];

    try {
      const targetNames = [varCoding.id, varCoding.alias].filter(Boolean);
      return CodingSchemeFactory.validate(
        this.varList,
        this.codingScheme.variableCodings
      ).filter(problem => targetNames.includes(problem.variableId));
    } catch {
      return [];
    }
  }

  addCode(codeList: CodeData[], codeType: CodeType, multiple = false): CodeData | string {
    return addCodeOp(codeList, codeType, this.userRole, this.orderOfCodeTypes, multiple);
  }

  deleteCode(codeList: CodeData[], codeIndex: number): boolean {
    return deleteCodeOp(codeList, codeIndex, this.userRole);
  }

  duplicateCode(codeList: CodeData[], codeIndex: number): CodeData | string {
    return duplicateCodeOp(codeList, codeIndex, this.userRole);
  }

  sortCodes(codeList: CodeData[], normaliseCodeIds = false) {
    sortCodesOp(codeList, this.orderOfCodeTypes, normaliseCodeIds);
  }

  getVariableAliasById(varId: string): string {
    if (!varId || !this.codingScheme || !this.codingScheme.variableCodings) return '?';
    const findVar = this.codingScheme.variableCodings.find(
      (v: VariableCodingData) => v.id === varId
    );
    if (findVar) return findVar.alias || findVar.id;
    return '?';
  }

  getVariableAliasByIdListString(varIds: string[], maxEntries: number): string {
    if (!this.codingScheme || !this.codingScheme.variableCodings) return '';
    const varIdsToTake =
      maxEntries > 0 && maxEntries <= varIds.length ?
        varIds.slice(0, maxEntries) :
        varIds;
    const returnValues: string[] = varIdsToTake.map(vId => this.getVariableAliasById(vId)
    );
    if (maxEntries > 0 && maxEntries < varIds.length) returnValues.push('...');
    return returnValues.join(', ');
  }

  private getCopiedCode(): CodeData | null {
    return this._copiedCode();
  }

  getBaseVarsList() {
    if (this.codingScheme) {
      return this.codingScheme.variableCodings.filter(
        (c: VariableCodingData) => c.sourceType === 'BASE'
      );
    }
    return [];
  }

  isProtectedBaseVariable(varCoding: VariableCodingData | null | undefined): boolean {
    if (!varCoding || varCoding.sourceType !== 'BASE') return false;
    return this.varList.some(v => v.id === varCoding.id && normalizeVariableInfoType(v.type) !== 'NO_VALUE');
  }
}
