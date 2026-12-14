import createDOMPurify from 'dompurify';
import { sanitizeClipboardSlice } from './manual-instruction-clipboard';

// Keep our hooks private: hosts may use DOMPurify with a different policy.
const purifier = createDOMPurify();
const styleProperties = [
  'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style',
  'text-decoration', 'text-align', 'vertical-align', 'white-space', 'line-height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'text-indent',
  'list-style-type', 'list-style-position', 'float', 'width', 'height', 'min-height', 'max-width',
  'border-collapse',
  ...['top', 'right', 'bottom', 'left'].flatMap(side => [
    `border-${side}-width`, `border-${side}-style`, `border-${side}-color`
  ])
];

/** Preserve editor formatting without CSS URLs, variables or page-level positioning. */
const sanitizeStyle = (value: string): string => {
  const input = document.createElement('span').style;
  const output = document.createElement('span').style;
  input.cssText = value;
  styleProperties.forEach(property => {
    const declaration = input.getPropertyValue(property);
    if (declaration && !/[\\<>@]|(?:url|expression|var)\s*\(/i.test(declaration)) {
      output.setProperty(property, declaration);
    }
  });
  return output.cssText;
};

if (purifier.isSupported) {
  // KaTeX stores its TeX source as a text annotation next to the presentation MathML.
  purifier.addHook('uponSanitizeElement', (node, { tagName }) => {
    if (tagName === 'annotation' && node instanceof Element && node.childElementCount > 0) {
      node.replaceChildren(node.textContent || '');
    }
  });
  purifier.addHook('uponSanitizeAttribute', (node, attribute, config) => {
    if (attribute.attrName === 'data-pm-slice') {
      attribute.attrValue = config.FORBID_ATTR?.includes('data-pm-slice') ?
        '' : sanitizeClipboardSlice(attribute.attrValue);
      attribute.keepAttr = !!attribute.attrValue;
    } else if (attribute.attrName === 'target') {
      attribute.keepAttr = node instanceof HTMLAnchorElement && attribute.attrValue.toLowerCase() === '_blank';
      attribute.attrValue = '_blank';
    } else if (attribute.attrName === 'style' || attribute.attrName === 'data-style') {
      attribute.attrValue = sanitizeStyle(attribute.attrValue);
      attribute.keepAttr = !!attribute.attrValue;
    } else if (['data-anchor-color', 'data-parent-anchor-color'].includes(attribute.attrName)) {
      const color = sanitizeStyle(`background-color: ${attribute.attrValue}`);
      // AnchorId interpolates these values back into a style declaration on editor load.
      const style = document.createElement('span').style;
      style.cssText = color;
      attribute.attrValue = style.backgroundColor;
      attribute.keepAttr = !!attribute.attrValue;
    }
  });
  purifier.addHook('afterSanitizeAttributes', node => {
    if (!(node instanceof HTMLAnchorElement) || node.target !== '_blank') return;
    if (node.hasAttribute('href')) {
      Array.from(node.relList).filter(token => token.toLowerCase() === 'opener')
        .forEach(token => node.relList.remove(token));
      node.relList.add('noopener');
    } else {
      node.removeAttribute('target');
    }
  });
}

export type InstructionHtmlUse = 'instruction' | 'clipboard';

/** The only HTML policy used before parsing and after rendering manual instructions. */
export const sanitizeManualInstruction = (html: string, use: InstructionHtmlUse = 'instruction'): string => {
  // Never pass unfiltered input to an Angular trust bypass on unsupported platforms.
  if (!purifier.isSupported) return '';
  return purifier.sanitize(html, {
    USE_PROFILES: { html: true, mathMl: true },
    ADD_TAGS: ['aspect-anchor', 'aspect-nodeview-math-formula', 'semantics', 'annotation'],
    ADD_ATTR: ['formula', 'indent', 'indentsize', 'target'],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'option',
      'video', 'audio', 'source'],
    FORBID_ATTR: use === 'clipboard' ? ['srcset', 'autofocus'] : ['srcset', 'autofocus', 'data-pm-slice'],
    RETURN_TRUSTED_TYPE: false
  });
};
