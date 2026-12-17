import { CodingFactory } from '@iqb/responses/coding-factory';
import { normalizeVariableInfoType } from '@iqb/responses';
import { VariableCodingData } from '@iqbspecs/coding-scheme/coding-scheme.interface';
import type { VariableInfoInput } from '@iqb/responses/variable-info';
import { isSourceList } from './derived-variable-sources';
import { analyzeVariableIdentifiers } from './schemer-identifier-validation';
import { getCodingDependents, getRemovableOrphanBaseCodings, isEmptyVariableCoding } from './base-coding-cleanup';
import { validateVariableList, VariableIdentifiers } from './variable-identifier-validation';

export type OrphanCodingDecision = 'TRANSFER' | 'START_EMPTY';

export interface OrphanCodingConflict {
  candidates: VariableCodingData[];
  current: VariableInfoInput;
  dependents: VariableCodingData[];
}

export interface OrphanCodingResolution {
  decisions: OrphanCodingDecision[];
  discardedIds: string[];
}

export interface OrphanCodingResolutionPlan {
  conflicts: OrphanCodingConflict[];
  problems: string[];
}

const publicName = (variable: { id: string; alias?: string }): string => (
  (typeof variable.alias === 'string' && variable.alias) ||
  (typeof variable.id === 'string' ? variable.id : '')
);

const samePublicName = (
  first: { id: string; alias?: string },
  second: { id: string; alias?: string }
): boolean => publicName(first).toLowerCase() === publicName(second).toLowerCase();

const isFreshTarget = (coding: VariableCodingData, current: VariableInfoInput): boolean => (
  coding.sourceType === (normalizeVariableInfoType(current.type) === 'NO_VALUE' ? 'BASE_NO_VALUE' : 'BASE') &&
  isEmptyVariableCoding(coding)
);

export const canTransferOrphanCoding = (coding: VariableCodingData, current: VariableInfoInput): boolean => (
  coding.sourceType === 'BASE' && normalizeVariableInfoType(current.type) !== 'NO_VALUE'
);

const createTarget = (variable: VariableInfoInput): VariableCodingData => ({
  ...(normalizeVariableInfoType(variable.type) === 'NO_VALUE' ?
    CodingFactory.createBaseCodingVariable(variable.id, 'BASE_NO_VALUE') :
    CodingFactory.createCodingVariable(variable.id)),
  alias: publicName(variable),
  ...(variable.page === undefined ? {} : { page: variable.page })
});

/** Offer recovery only for orphan groups that can be resolved without overwriting current work. */
export const getOrphanCodingResolutionPlan = (
  variables: VariableInfoInput[],
  codings: VariableCodingData[]
): OrphanCodingResolutionPlan => {
  const plan: OrphanCodingResolutionPlan = { conflicts: [], problems: [] };
  if (!variables.length || validateVariableList(variables).length) return plan;

  const activeIds = new Set(variables.map(variable => variable.id));
  const removable = getRemovableOrphanBaseCodings(variables, codings);
  const orphans = codings.filter(coding => (
    (coding.sourceType === 'BASE' || coding.sourceType === 'BASE_NO_VALUE') &&
    !activeIds.has(coding.id) && !removable.has(coding)
  ));
  variables.forEach(current => {
    const candidates = orphans.filter(orphan => samePublicName(orphan, current));
    if (!candidates.length) return;
    const name = publicName(current);
    const targets = codings.filter(coding => coding.id === current.id);
    if (targets.length > 1 ||
      (targets.length === 1 && !isFreshTarget(targets[0], current))) {
      plan.problems.push(`Die aktuelle Variable „${name}“ kann nicht automatisch ersetzt werden: ` +
        'Sie besitzt bereits eigene Einstellungen oder ist keine aktive Basisvariable.');
      return;
    }
    if (candidates.some(previous => typeof previous.id !== 'string' ||
      variables.some(variable => variable.id.toLowerCase() === previous.id.toLowerCase()) ||
      codings.filter(coding => typeof coding.id === 'string' &&
        coding.id.toLowerCase() === previous.id.toLowerCase()).length !== 1)) {
      plan.problems.push(`Die technische ID der alten Kodierung „${name}“ ist nicht eindeutig.`);
      return;
    }
    const dependents = new Set(candidates.flatMap(previous => getCodingDependents(previous, codings)));
    plan.conflicts.push({
      candidates,
      current,
      dependents: codings.filter(coding => dependents.has(coding))
    });
  });

  if (plan.conflicts.length) {
    const previousCodings = new Set(plan.conflicts.flatMap(conflict => conflict.candidates));
    // Decide cleanup against the original dependency graph, just as the commit does.
    // Removing candidates first could hide a source that their transfer must retain.
    const remainingIdentifiers = analyzeVariableIdentifiers(variables, codings).identifiers.filter(identifier => (
      identifier.origin === 'VAR_LIST' || !previousCodings.has(codings[identifier.sourceIndex])
    ));
    if (validateVariableList(remainingIdentifiers).length) {
      plan.problems.push('Weitere ungültige Variablenbezeichner müssen zuerst an ihrer Quelle korrigiert werden.');
    }
  }
  return plan;
};

// Match the runtime's alias-first lookup, including technical IDs as fallback.
const getSolverSourceId = (reference: string, codings: readonly VariableIdentifiers[]): string => (
  codings.find(coding => coding.alias === reference)?.id || reference
);

export const remapSolverExpression = (
  expression: string,
  codings: readonly VariableIdentifiers[],
  resolvedCodings: readonly VariableIdentifiers[],
  replacements?: ReadonlyMap<string, VariableInfoInput>
): string | null => {
  let canPreserveReferences = true;
  const resolvedExpression = expression.replace(/\$\{([^{}]+)\}/g, (token, content: string) => {
    // Legacy technical IDs may contain commas, which SOLVER also accepts.
    const match = content.match(/^(\s*)([0-9A-Za-z_,-]+)([\s\S]*)$/);
    if (!match) return token;
    const [, leadingSpace, reference, suffix] = match;
    const sourceId = getSolverSourceId(reference, codings);
    const targetId = replacements?.get(sourceId)?.id || sourceId;
    if (getSolverSourceId(reference, resolvedCodings) === targetId) return token;

    const target = resolvedCodings.find(coding => coding.id === targetId);
    // START_EMPTY deliberately leaves references to the removed source for manual repair.
    if (!target) return token;
    // A new alias can also shadow an unchanged technical ID in another token.
    const targetReference = [publicName(target), target.id].find(candidate => (
      getSolverSourceId(candidate, resolvedCodings) === targetId
    ));
    if (!targetReference) {
      canPreserveReferences = false;
      return token;
    }
    return `\u0024{${leadingSpace}${targetReference}${suffix}}`;
  });
  return canPreserveReferences ? resolvedExpression : null;
};

/** Build a new array; callers must recheck their snapshot before committing it. */
export const resolveOrphanCodings = (
  variables: VariableInfoInput[],
  codings: VariableCodingData[],
  decisions: OrphanCodingDecision[],
  discardedIds: string[] = []
): VariableCodingData[] | null => {
  const plan = getOrphanCodingResolutionPlan(variables, codings);
  if (plan.problems.length || !plan.conflicts.length || decisions.length !== plan.conflicts.length ||
    decisions.some(decision => decision !== 'TRANSFER' && decision !== 'START_EMPTY')) return null;

  const removedIds = new Set(plan.conflicts.flatMap(conflict => conflict.candidates.map(candidate => candidate.id)));
  if (new Set(discardedIds).size !== discardedIds.length || discardedIds.some(id => !removedIds.has(id))) return null;
  const selected = plan.conflicts.map(conflict => (
    conflict.candidates.filter(candidate => !discardedIds.includes(candidate.id))
  ));
  if (selected.some(candidates => candidates.length !== 1)) return null;
  if (selected.some(([candidate], index) => decisions[index] === 'TRANSFER' &&
    !canTransferOrphanCoding(candidate, plan.conflicts[index].current))) return null;

  const removable = getRemovableOrphanBaseCodings(variables, codings);
  const result = structuredClone(codings.filter(coding => !removable.has(coding)));
  const replacements = new Map<string, VariableInfoInput>();
  plan.conflicts.forEach((conflict, index) => {
    const previous = selected[index][0];
    const targetIndex = result.findIndex(coding => coding.id === conflict.current.id);
    const existingTarget = targetIndex < 0 ? createTarget(conflict.current) : result[targetIndex];
    const target = decisions[index] === 'TRANSFER' ? {
      ...structuredClone(previous),
      id: conflict.current.id,
      alias: publicName(conflict.current),
      page: conflict.current.page ?? existingTarget.page
    } : {
      ...createTarget(conflict.current),
      page: conflict.current.page ?? existingTarget.page
    };
    if (targetIndex < 0) result.push(target);
    else result[targetIndex] = target;
    if (decisions[index] === 'TRANSFER') replacements.set(previous.id, conflict.current);
  });
  const resolved = result.filter(coding => !removedIds.has(coding.id));
  // Build the complete host namespace before preserving SOLVER references.
  // Later editor initialization must not introduce another alias that shadows a source ID.
  variables.forEach(variable => {
    const coding = resolved.find(candidate => candidate.id === variable.id);
    if (coding) coding.alias = publicName(variable);
    else resolved.push(createTarget(variable));
  });
  let canPreserveReferences = true;
  resolved.forEach(coding => {
    // START_EMPTY intentionally leaves the old ID in place. Validation exposes
    // the missing source, and the derived coding stays editable for repair.
    if (isSourceList(coding.deriveSources) && coding.deriveSources.some(source => replacements.has(source))) {
      const originalSourceCounts = new Map<string, number>();
      const resolvedSourceCounts = new Map<string, number>();
      coding.deriveSources = coding.deriveSources.flatMap(source => {
        const targetId = replacements.get(source)?.id || source;
        const sourceCount = (originalSourceCounts.get(source) || 0) + 1;
        originalSourceCounts.set(source, sourceCount);
        // Coalesce only occurrences introduced by different IDs converging.
        // Existing repetitions keep their multiplicity and relative order.
        if (sourceCount <= (resolvedSourceCounts.get(targetId) || 0)) return [];
        resolvedSourceCounts.set(targetId, sourceCount);
        return [targetId];
      });
    }
    if (coding.sourceType === 'SOLVER' && coding.sourceParameters?.solverExpression) {
      const expression = remapSolverExpression(
        coding.sourceParameters.solverExpression,
        codings,
        resolved,
        replacements
      );
      if (expression === null) canPreserveReferences = false;
      else coding.sourceParameters.solverExpression = expression;
    }
  });
  return !canPreserveReferences || analyzeVariableIdentifiers(variables, resolved).hasProblems ? null : resolved;
};
