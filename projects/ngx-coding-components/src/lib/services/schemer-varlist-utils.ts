import { CodingFactory, normalizeVariableInfoType } from '@iqb/responses';
import { VariableCodingData } from '@iqbspecs/coding-scheme/coding-scheme.interface';
import type { VariableInfoInput } from '@iqb/responses/variable-info';

export const parseVarListInput = (value: unknown): VariableInfoInput[] => {
  if (!value) return [];

  if (typeof value === 'string') {
    if (!value) return [];
    try {
      return JSON.parse(value) as VariableInfoInput[];
    } catch {
      return [];
    }
  }

  return value as VariableInfoInput[];
};

export const createBaseCoding = (variable: VariableInfoInput): VariableCodingData => {
  const coding = normalizeVariableInfoType(variable.type) === 'NO_VALUE' ?
    CodingFactory.createBaseCodingVariable(variable.id, 'BASE_NO_VALUE') :
    CodingFactory.createCodingVariable(variable.id);
  if (variable.alias) coding.alias = variable.alias;
  return coding;
};

function canWriteField(target: object, key: string): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  if (descriptor) return descriptor.writable === true;
  const prototype = Object.getPrototypeOf(target);
  return Object.isExtensible(target) && (!prototype || !(key in prototype));
}

export function activateBaseVariableInfos(
  variables: VariableInfoInput[], targets: VariableCodingData[]
): VariableInfoInput[] {
  let result = variables;
  const additions: VariableInfoInput[] = [];
  targets.forEach(coding => {
    const index = variables.findIndex(variable => variable.id === coding.id);
    const existing = variables[index];
    if (existing && normalizeVariableInfoType(existing.type) !== 'NO_VALUE') return;

    const referenceType = existing?.type || variables[0]?.type;
    const fields: Omit<VariableInfoInput, 'id'> = {
      alias: coding.alias || coding.id,
      type: referenceType && referenceType === referenceType.toUpperCase() ? 'STRING' : 'string',
      format: '',
      multiple: true,
      nullable: true,
      values: existing?.values?.length === 0 ? existing.values : [],
      valuePositionLabels: existing?.valuePositionLabels?.length === 0 ? existing.valuePositionLabels : []
    };
    if (!existing) {
      additions.push({ id: coding.id, ...fields });
      return;
    }
    const changes = Object.entries(fields).filter(([key, value]) => Reflect.get(existing, key) !== value);
    if (changes.every(([key]) => canWriteField(existing, key))) {
      Object.assign(existing, Object.fromEntries(changes));
    } else {
      if (result === variables) result = [...variables];
      result[index] = { ...existing, ...fields };
    }
  });
  if (additions.length) {
    if (!Object.isExtensible(result) || !canWriteField(result, 'length')) return [...result, ...additions];
    additions.forEach(variable => result.push(variable));
  }
  return result;
}
