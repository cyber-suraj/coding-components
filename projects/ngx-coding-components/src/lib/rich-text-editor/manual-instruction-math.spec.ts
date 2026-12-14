import { renderManualInstructionMath } from './manual-instruction-math';

describe('manual instruction rendering security', () => {
  const render = (html: string): HTMLDivElement => {
    const element = document.createElement('div');
    element.innerHTML = renderManualInstructionMath(html);
    return element;
  };

  it('removes event handlers and executable URLs before instructions can be displayed', () => {
    const element = render('<IMG SRC="data:image/png;base64,AA==" ONERROR="/* fixture */">' +
      '<a href="java&#115;cript:/* fixture */" onclick="/* fixture */">Keep text</a>');
    expect(element.querySelector('[onerror], [onclick]')).toBeNull();
    expect(element.querySelector('a')?.hasAttribute('href')).toBeFalse();
    expect(element.textContent).toContain('Keep text');
  });

  it('only keeps the blank target on links with a sanitized href', () => {
    const element = render('<a href="/help" target="_BLANK">Help</a>' +
      '<a href="/more" target="_parent">More</a><a target="_blank">No URL</a>' +
      '<a href="data:text/plain,help" target="_blank">Removed URL</a><p target="_blank">Text</p>');
    const links = element.querySelectorAll('a');
    expect(links[0].target).toBe('_blank');
    expect(links[0].relList.contains('noopener')).toBeTrue();
    expect(links[1].target).toBe('');
    expect(links[2].target).toBe('');
    expect(links[3].target).toBe('');
    expect(links[3].hasAttribute('href')).toBeFalse();
    expect(element.querySelector('p')?.hasAttribute('target')).toBeFalse();
  });

  it('drops wrapper directives and malformed clipboard metadata', () => {
    const html = '<p data-pm-slice=\'1 1 -2 ["blockquote",null]\'>A  B</p>';
    const clipboard = document.createElement('template');
    clipboard.innerHTML = renderManualInstructionMath(html, 'clipboard');
    expect(clipboard.content.querySelector('p')?.getAttribute('data-pm-slice')).toBe('1 1 []');
    expect(render(html).querySelector('[data-pm-slice]')).toBeNull();
    expect(renderManualInstructionMath('<p data-pm-slice="invalid">Text</p>', 'clipboard'))
      .not.toContain('data-pm-slice');
  });

  it('rebuilds list metadata from approved node types and scalar list attributes', () => {
    const renderSlice = (context: unknown[]) => {
      const element = document.createElement('p');
      element.setAttribute('data-pm-slice', `1 1 ${JSON.stringify(context)}`);
      element.textContent = 'A  B';
      const clipboard = document.createElement('template');
      clipboard.innerHTML = renderManualInstructionMath(element.outerHTML, 'clipboard');
      return clipboard.content.querySelector('p')?.getAttribute('data-pm-slice');
    };
    const list = {
      start: 4, type: 'I', listStyle: 'upper-roman', fontSize: '18px'
    };
    const sanitized = renderSlice(['blockquote', { title: 'ignore' }, 'orderedList', { ...list, extra: true },
      'listItem', { style: 'position:fixed' }, 'bulletList', { listStyle: 'square' }, 'listItem', null]);
    expect(JSON.parse(sanitized!.slice(4))).toEqual(['blockquote', null, 'orderedList', list,
      'listItem', null, 'bulletList', { listStyle: 'square' }, 'listItem', null]);
    const georgian = { start: 4, listStyle: 'georgian', fontSize: 'x-large' };
    expect(JSON.parse(renderSlice(['orderedList', georgian, 'listItem', null])!.slice(4)))
      .toEqual(['orderedList', georgian, 'listItem', null]);
    expect(renderSlice(['orderedList', {
      start: [4], type: 'invalid', listStyle: 'decimal;position:fixed', fontSize: 'var(--size)'
    }, 'listItem', null])).toBe('1 1 ["orderedList",{},"listItem",null]');
    expect(renderSlice(['orderedList', null, 'blockImage', { title: 'ignore' }])).toBe('1 1 []');
    expect(renderSlice(['orderedList', { listStyle: 'armenian; color:red', fontSize: 'large; color:red' },
      'listItem', null])).toBe('1 1 ["orderedList",{},"listItem",null]');
    expect(renderSlice(['blockquote', { style: 'color:red' }])).toBe('1 1 ["blockquote",null]');
    expect(renderSlice(['blockquote', null, 'blockImage', null])).toBe('1 1 []');
    ['calc(12px + var(--size))', 'env(safe-area-inset-top)', '12px!important', 'small/*'].forEach(fontSize => {
      expect(renderSlice(['orderedList', { listStyle: 'url(example)', fontSize }])).toBe('1 1 ["orderedList",{}]');
    });
    const itemContext = (attrs: Record<string, unknown>) => {
      const slice = renderSlice(['orderedList', null, 'listItem', attrs])!;
      return JSON.parse(slice.slice(4))[3];
    };
    expect(itemContext({ indent: 2, indentSize: '22.5', style: 'position:fixed' }))
      .toEqual({ indent: 2, indentSize: 22.5 });
    expect(itemContext({ indent: 0, indentSize: 20 })).toEqual({ indent: 0, indentSize: 20 });
    expect(itemContext({ indent: [2], indentSize: '20px;position:fixed' })).toBeNull();
    expect(itemContext({ indent: -1, indentSize: '1e999' })).toBeNull();
    expect(renderSlice(['listItem', null])).toBe('1 1 []');
  });

  it('rejects active HTML and foreign namespace content', () => {
    const element = render('<script>/* fixture */</script><iframe srcdoc="bad"></iframe>' +
      '<svg><a xlink:href="javascript:/* fixture */"><text>bad</text></a></svg>' +
      '<math><annotation-xml encoding="text/html"><img src=x onerror="/* fixture */"></annotation-xml></math>' +
      '<style>body { display:none }</style><p>Keep this</p>');
    expect(element.querySelector('script, iframe, svg, annotation-xml, style, [onerror]')).toBeNull();
    expect(element.textContent).toContain('Keep this');
  });

  it('treats formula tokens inside attributes as data rather than HTML syntax', () => {
    const element = render('<p title="[[iqb-math:x%22%20data-marker%3D%22fixture]]">Title</p>');
    expect(element.querySelector('.iqb-math-formula')).toBeNull();
    expect(element.querySelector('[data-marker]')).toBeNull();
    expect(element.querySelector('p')?.title).toContain('[[iqb-math:');
  });

  it('preserves encoded tokens, current MathML and legacy formula metadata', () => {
    const element = render('<p>[[iqb-math:a%3Cb]] [[iqb-math:%E0%A4]]</p>' +
      '<span class="iqb-math-formula" data-latex="\\frac{x_1}{2}" onmouseover="/* fixture */">old</span>' +
      '<aspect-nodeview-math-formula formula="x+1"></aspect-nodeview-math-formula>');
    expect(element.querySelector('.iqb-math-formula')?.getAttribute('data-latex')).toBe('a<b');
    expect(element.querySelectorAll('math').length).toBe(3);
    expect(element.querySelector('mfrac')).not.toBeNull();
    expect(element.querySelector('msub')).not.toBeNull();
    expect(element.querySelector('aspect-nodeview-math-formula')?.getAttribute('formula')).toBe('x+1');
    expect(element.querySelector('[onmouseover]')).toBeNull();
  });

  it('keeps imported MathML annotations as plain text', () => {
    const element = render('<math><semantics><mi>x</mi>' +
      '<annotation encoding="application/x-tex"><mi>x</mi></annotation></semantics></math>');
    const annotation = element.querySelector('semantics > annotation');
    expect(annotation?.textContent).toBe('x');
    expect(annotation?.childElementCount).toBe(0);
  });

  it('preserves editor formatting, spacing, images, lists, indentation and anchor metadata', () => {
    const image = 'data:image/png;base64,cGl4ZWw=';
    const element = render('<p indent="2" indentsize="20" ' +
      'style="text-align:center;padding-left:40px;text-indent:-20px">' +
      '<span style="font-size:18px;color:#ff0000"><strong><em><u>A  B&nbsp;C</u></em></strong></span>' +
      '<aspect-anchor data-anchor-id="a" data-anchor-color="#ffff00">Anchor</aspect-anchor></p>' +
      '<ol start="3" style="list-style:upper-roman;font-size:20px"><li>Item</li></ol>' +
      `<img src="${image}" alt="Image" style="float:right;margin-left:10px" ` +
      'data-style="float:right;margin-left:10px">');
    expect(element.querySelector('strong em u')?.textContent).toBe('A  B\u00a0C');
    expect(element.querySelector<HTMLSpanElement>('span')?.style.fontSize).toBe('18px');
    expect(element.querySelector('p')?.getAttribute('indentsize')).toBe('20');
    expect(element.querySelector<HTMLParagraphElement>('p')?.style.textIndent).toBe('-20px');
    expect(element.querySelector<HTMLOListElement>('ol')?.start).toBe(3);
    expect(element.querySelector<HTMLOListElement>('ol')?.style.listStyleType).toBe('upper-roman');
    expect(element.querySelector('aspect-anchor')?.getAttribute('data-anchor-id')).toBe('a');
    expect(element.querySelector<HTMLImageElement>('img')?.src).toBe(image);
    expect(element.querySelector<HTMLImageElement>('img')?.style.cssFloat).toBe('right');
    expect(element.querySelector('img')?.getAttribute('data-style')).toContain('margin-left: 10px');
  });

  it('preserves independent border sides in text and tables', () => {
    const element = render('<span style="border-bottom:2px solid green">Term</span>' +
      '<table><tr><td style="border:1px dotted blue;border-right:3px dashed red">Cell</td></tr></table>');
    const span = element.querySelector('span')!;
    const cell = element.querySelector('td')!;
    expect(span.style.borderBottom).toBe('2px solid green');
    expect(span.style.borderTopWidth).toBe('');
    expect(cell.style.borderRight).toBe('3px dashed red');
    expect(cell.style.borderLeft).toBe('1px dotted blue');
  });

  it('removes CSS resources and positioning from styles and editor metadata', () => {
    const element = render('<span style="color:red;position:fixed;z-index:999;' +
      'background-image:url(https://example.test/x)">Text</span>' +
      '<img src="https://example.test/image.png" data-style="float:right;background:url(https://example.test/x)">' +
      '<aspect-anchor data-anchor-color="red;position:fixed;' +
      'background-image:url(https://example.test/x)">Anchor</aspect-anchor>');
    expect(element.innerHTML).not.toContain('position');
    expect(element.innerHTML).not.toContain('url(');
    expect(element.querySelector('span')?.style.color).toBe('red');
    expect(element.querySelector('aspect-anchor')?.getAttribute('data-anchor-color')).toBe('red');
    expect(element.querySelector('img')?.getAttribute('src')).toBe('https://example.test/image.png');
  });

  it('is stable when rendered instructions are reopened', () => {
    const first = renderManualInstructionMath('<p>A  B&nbsp;C [[iqb-math:x%5E2]]</p>');
    const reopened = render(first);
    expect(reopened.innerHTML).toBe(first);
    const semantics = reopened.querySelector('math > semantics');
    expect(semantics?.querySelector('msup')).not.toBeNull();
    expect(semantics?.querySelector('annotation[encoding="application/x-tex"]')?.textContent).toBe('x^2');
  });
});
