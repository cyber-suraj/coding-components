import { VariableCodingData } from '@iqbspecs/coding-scheme/coding-scheme.interface';

export interface DerivedVariable {
  id: string;
  basedOn: string[];
}

export function isSourceList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(ref => typeof ref === 'string' && ref.length > 0);
}

export function sourceIds(value: unknown): string[] {
  return isSourceList(value) ? value : [];
}

// Technical IDs take precedence over aliases in stored source references.
function indexCodings(codings: VariableCodingData[], key: 'id' | 'alias') {
  const index = new Map<string, VariableCodingData | null>();
  codings.forEach(coding => {
    const name = coding[key];
    if (name) index.set(name, index.has(name) ? null : coding);
  });
  return index;
}

export function analyzeDerivedSources(codings: VariableCodingData[], baseIds?: ReadonlySet<string>) {
  const ids = indexCodings(codings, 'id');
  const aliases = indexCodings(codings, 'alias');
  const resolve = (ref: string) => {
    const source = ids.has(ref) ? ids.get(ref) : aliases.get(ref);
    if (source && (source.sourceType === 'BASE' || source.sourceType === 'BASE_NO_VALUE') &&
        baseIds && !baseIds.has(source.id)) return undefined;
    return source;
  };
  const cyclic = new Set<VariableCodingData>();
  const ambiguous = new Set<VariableCodingData>();
  const missing = new Set<VariableCodingData>();
  const resolved = new Map<VariableCodingData, string[] | null>();
  const derived = codings.filter(c => c.sourceType !== 'BASE' && c.sourceType !== 'BASE_NO_VALUE');

  codings.forEach(coding => {
    if (ids.get(coding.id) !== coding) {
      resolved.set(coding, null);
    } else if (coding.sourceType === 'BASE') {
      resolved.set(coding, [coding.id]);
    } else if (coding.sourceType === 'BASE_NO_VALUE') {
      resolved.set(coding, []);
    }
  });

  // Keep the traversal stack on the heap: old schemes may contain long chains or cycles.
  // Tarjan's component stack outlives individual DFS frames. A later sibling may
  // refer to a finished branch that still belongs to the same cycle.
  const pending = new Map<VariableCodingData, number>();
  const members: VariableCodingData[] = [];
  const stack: {
    coding: VariableCodingData;
    refs: string[];
    next: number;
    low: number;
    bases: Set<string>;
    valid: boolean;
  }[] = [];
  function enter(coding: VariableCodingData) {
    const low = members.length;
    pending.set(coding, low);
    members.push(coding);
    const refs = sourceIds(coding.deriveSources);
    if (!refs.length) missing.add(coding);
    stack.push({
      coding, refs, next: 0, low, bases: new Set(), valid: refs.length > 0
    });
  }

  derived.forEach(root => {
    if (resolved.has(root)) return;
    enter(root);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const { refs } = frame;
      if (frame.next === refs.length) {
        resolved.set(frame.coding, frame.valid ? [...frame.bases] : null);
        stack.pop();
        if (frame.low === pending.get(frame.coding)) {
          const component = members.splice(frame.low);
          component.forEach(member => {
            pending.delete(member);
            if (component.length > 1) cyclic.add(member);
          });
        } else {
          const parent = stack[stack.length - 1];
          parent.low = Math.min(parent.low, frame.low);
        }
      } else {
        const source = resolve(refs[frame.next]);
        if (source && !resolved.has(source) && !pending.has(source)) {
          enter(source);
        } else {
          frame.next += 1;
          const bases = source && resolved.get(source);
          if (bases) {
            bases.forEach(id => frame.bases.add(id));
          } else {
            frame.valid = false;
            if (source === null) ambiguous.add(frame.coding);
            if (source === undefined) missing.add(frame.coding);
            if (source === frame.coding) cyclic.add(source);
            const index = source && pending.get(source);
            if (index != null) frame.low = Math.min(frame.low, index);
          }
        }
      }
    }
  });

  const derivedVariables: DerivedVariable[] = [];
  derived.forEach(coding => {
    const basedOn = resolved.get(coding);
    if (basedOn) derivedVariables.push({ id: coding.id, basedOn });
  });
  return {
    derivedVariables, cyclic, ambiguous, missing
  };
}
