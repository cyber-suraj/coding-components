// The list extensions interpolate both values into inline styles. Accept only a single
// counter name and a browser-validated size, including numeric CSS calculations.
function isFontSize(value: unknown): value is string {
  if (value === '') return true;
  if (typeof value !== 'string' || !/^[a-z0-9 .,%()+*/-]+$/i.test(value) || value.includes('/*')) return false;
  if (!CSS.supports('font-size', value)) return false;
  const functions = value.match(/\b[a-z-]+\(/gi) || [];
  return functions.every(name => ['calc(', 'min(', 'max(', 'clamp('].includes(name.toLowerCase()));
}

function listAttributes(type: string, attrs: Record<string, unknown>): Record<string, string | number> {
  const clean: Record<string, string | number> = {};
  const style = attrs['listStyle'];
  if (typeof style === 'string' && (style === '' || /^[a-z][a-z0-9-]*$/i.test(style))) {
    clean['listStyle'] = style;
  }
  if (type === 'orderedList') {
    const start = attrs['start'];
    if (typeof start === 'number' && Number.isSafeInteger(start)) clean['start'] = start;
    const marker = attrs['type'];
    if (typeof marker === 'string' && ['1', 'A', 'a', 'I', 'i'].includes(marker)) clean['type'] = marker;
    const size = attrs['fontSize'];
    if (isFontSize(size)) clean['fontSize'] = size;
  }
  return clean;
}

function listItemIndent(attrs: Record<string, unknown>): Record<string, number> | null {
  const clean: Record<string, number> = {};
  const level = attrs['indent'];
  if (typeof level === 'number' && Number.isSafeInteger(level) && level >= 0) clean['indent'] = level;

  // The toolbar's depth input can supply numeric text. Only pass numbers to the renderer.
  const input = attrs['indentSize'];
  const size = typeof input === 'string' && input.trim() !== '' ? Number(input) : input;
  if (typeof size === 'number' && size >= 0 && size <= Number.MAX_SAFE_INTEGER) clean['indentSize'] = size;
  return Object.keys(clean).length ? clean : null;
}

// ProseMirror puts the ancestors of a partial selection in JSON instead of the visible HTML.
// Rebuild only quotes and lists with typed attributes. Never hand the input object to the schema.
function clipboardContext(raw: string): unknown[] {
  // Bound work on external clipboard data before decoding it or reconstructing ancestors.
  if (raw.length > 16384) return [];
  let context: unknown;
  try {
    context = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(context) || context.length % 2 || context.length > 64) return [];

  const clean: unknown[] = [];
  let insideList = false;
  for (let i = 0; i < context.length; i += 2) {
    const type: unknown = context[i];
    const attrs: unknown = context[i + 1];
    const values = (attrs && typeof attrs === 'object' ? attrs : {}) as Record<string, unknown>;
    if (type === 'orderedList' || type === 'bulletList') {
      if (insideList) return [];
      insideList = true;
      clean.push(type, listAttributes(type, values));
    } else if (type === 'listItem' && insideList) {
      insideList = false;
      clean.push(type, listItemIndent(values));
    } else if (type === 'blockquote' && !insideList) {
      clean.push(type, null);
    } else {
      return [];
    }
  }
  return clean;
}

export function sanitizeClipboardSlice(value: string): string {
  const depths = /^(\d{1,2}) (\d{1,2}) /.exec(value);
  if (!depths) return '';
  const context = clipboardContext(value.slice(depths[0].length));
  return `${depths[1]} ${depths[2]} ${JSON.stringify(context)}`;
}
