import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { RichTextEditorComponent } from './rich-text-editor.component';

describe('RichTextEditorComponent with the real editor', () => {
  let fixture: ComponentFixture<RichTextEditorComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RichTextEditorComponent, TranslateModule.forRoot()]
    }).compileComponents();
    fixture = TestBed.createComponent(RichTextEditorComponent);
    fixture.componentRef.setInput('content', '<p>Initial instruction</p>');
    fixture.componentRef.setInput('defaultFontSize', 16);
    fixture.componentRef.setInput('editorHeightPx', 300);
    await fixture.whenStable();
  });

  it('destroys ProseMirror when the component is removed', () => {
    const { editor } = fixture.componentInstance;
    const { view } = editor;
    expect(editor.isDestroyed).toBeFalse();

    fixture.destroy();

    expect(editor.isDestroyed).toBeTrue();
    expect(view.isDestroyed).toBeTrue();
  });

  it('keeps toolbar formatting and authored spaces when the stored instruction is reopened', async () => {
    fixture.componentRef.setInput('content', '<p>A  B&nbsp;C</p>');
    await fixture.whenStable();
    const { editor } = fixture.componentInstance;
    let saved = '';
    fixture.componentInstance.contentChange.subscribe(content => { saved = String(content); });
    editor.commands.selectAll();

    ['format_bold', 'format_italic', 'format_underlined'].forEach(icon => {
      const host: HTMLElement = fixture.nativeElement;
      const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
        .find(element => element.querySelector('mat-icon')?.textContent?.trim() === icon);
      expect(button).toBeDefined();
      button!.click();
    });
    await fixture.whenStable();

    expect(saved).toContain('<strong>');
    expect(saved).toContain('<em>');
    expect(saved).toContain('<u>');
    expect(editor.getText()).toBe('A  B\u00a0C');
    fixture.destroy();
    fixture = TestBed.createComponent(RichTextEditorComponent);
    fixture.componentRef.setInput('content', saved);
    fixture.componentRef.setInput('editorHeightPx', 300);
    await fixture.whenStable();

    expect(fixture.componentInstance.editor.getHTML()).toBe(saved);
    expect(fixture.componentInstance.editor.getText()).toBe('A  B\u00a0C');
  });

  it('does not report model writes as authored changes', async () => {
    const changed = jasmine.createSpy('changed');
    fixture.componentInstance.contentChange.subscribe(changed);

    fixture.componentRef.setInput('content', '<p>Loaded  instruction&nbsp;one</p>');
    await fixture.whenStable();
    expect(fixture.componentInstance.editor.getText()).toBe('Loaded  instruction\u00a0one');
    expect(changed).not.toHaveBeenCalled();

    fixture.componentRef.setInput('content', '<p>Loaded  instruction&nbsp;two</p>');
    await fixture.whenStable();
    expect(fixture.componentInstance.editor.getText()).toBe('Loaded  instruction\u00a0two');
    expect(changed).not.toHaveBeenCalled();

    fixture.componentInstance.editor.commands.insertContent('Authored ');
    await fixture.whenStable();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('removes active markup on load and paste without dropping authored formatting', async () => {
    const unsafe = '<p><strong>A  B&nbsp;C</strong></p>' +
      '<img src="data:image/png;base64,cGl4ZWw=" onerror="/* fixture */" style="float:right;position:fixed">';
    fixture.componentRef.setInput('content', unsafe);
    await fixture.whenStable();
    const { editor } = fixture.componentInstance;
    expect(editor.getHTML()).not.toContain('onerror');
    expect(editor.getHTML()).not.toContain('position');
    expect(editor.getText()).toContain('A  B\u00a0C');
    const transformed = editor.options.editorProps.transformPastedHTML?.(unsafe, editor.view);
    expect(transformed).not.toContain('onerror');
    expect(transformed).toContain('<strong>');
  });

  it('applies the same image and style policy to JSON while keeping marks and spacing', async () => {
    fixture.componentRef.setInput('clozeMode', true);
    fixture.componentRef.setInput('content', {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{ type: 'text', text: 'A  B\u00a0C', marks: [{ type: 'bold' }] }]
      }, {
        type: 'blockImage',
        // eslint-disable-next-line no-script-url -- intentionally unsafe regression input
        attrs: { src: 'javascript:/* fixture */', style: 'float:right;position:fixed' }
      }]
    });
    await fixture.whenStable();
    const { editor } = fixture.componentInstance;
    expect(editor.getText()).toContain('A  B\u00a0C');
    expect(editor.getHTML()).toContain('<strong>');
    // eslint-disable-next-line no-script-url -- assert that the unsafe scheme was removed
    expect(editor.getHTML()).not.toContain('javascript:');
    expect(editor.getHTML()).not.toContain('position:');
    expect(editor.getHTML()).toContain('float: right');
    const stored = editor.getJSON();
    fixture.componentRef.setInput('content', stored);
    await fixture.whenStable();
    expect(editor.getJSON()).toEqual(stored);
  });

  it('reopens structured fragments and single nodes without losing their marks', async () => {
    fixture.componentRef.setInput('clozeMode', true);
    const paragraph = {
      type: 'paragraph',
      content: [{ type: 'text', text: 'First', marks: [{ type: 'bold' }] }]
    };
    const host: HTMLElement = fixture.nativeElement;
    fixture.componentRef.setInput('content', paragraph);
    await fixture.whenStable();
    expect(host.querySelectorAll('.ProseMirror p strong').length).toBe(1);

    fixture.componentRef.setInput('content', [paragraph, paragraph]);
    await fixture.whenStable();
    expect(host.querySelectorAll('.ProseMirror p strong').length).toBe(2);
  });

  it('keeps partially copied quotes, nested quotes and imported list styles', () => {
    const { editor } = fixture.componentInstance;
    const copyPart = (html: string) => {
      editor.commands.setContent(html);
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text?.startsWith('Vor ')) {
          editor.commands.setTextSelection({ from: pos + 4, to: pos + 8 });
        }
      });
      const { view } = editor;
      const copy = view.serializeForClipboard(view.state.selection.content()).dom.innerHTML;
      editor.commands.clearContent();
      view.pasteHTML(copy);
      expect(editor.view.dom.textContent).toBe('A  B');
    };

    copyPart('<blockquote><blockquote><p>Vor A  B Ende</p></blockquote></blockquote>');
    expect(editor.view.dom.querySelector('blockquote blockquote p')?.textContent).toBe('A  B');

    [
      ['hebrew', 'small'], ['lower-armenian', 'medium'], ['hiragana', 'xx-large'],
      ['arabic-indic', '6mm'], ['persian', '1ch'], ['katakana', 'calc(12px + 1vw)']
    ].forEach(([marker, size]) => {
      copyPart(`<ol start="4" style="list-style-type:${marker};font-size:${size}">` +
        '<li><p>Vor A  B Ende</p></li></ol>');
      const list = editor.view.dom.querySelector('ol');
      expect(list?.start).toBe(4);
      expect(list?.style.listStyleType).toBe(marker);
      expect(list?.style.fontSize).toBe(size);
    });
  });

  it('pastes mixed blocks without treating a later fragment as the entire selection', () => {
    const { editor } = fixture.componentInstance;
    const quote = '<p data-pm-slice=\'1 1 ["blockquote",null]\'>Inside</p>';
    editor.commands.clearContent();
    editor.view.pasteHTML(`<p>Before</p>${quote}<p>After</p>`);
    expect(editor.view.dom.querySelector('blockquote')).toBeNull();
    expect(editor.view.dom.textContent).toBe('BeforeInsideAfter');

    editor.commands.clearContent();
    editor.view.pasteHTML(`\n  ${quote}`);
    expect(editor.view.dom.querySelector('blockquote')?.textContent).toContain('Inside');
  });

  it('does not restore unsafe attributes from hidden ProseMirror clipboard context', async () => {
    const { editor } = fixture.componentInstance;
    const context = JSON.stringify(['orderedList', {
      listStyle: 'decimal;position:fixed;top:0;background:red'
    }, 'listItem', null]);
    editor.commands.selectAll();
    editor.view.pasteHTML(`<p data-pm-slice='0 0 ${context}'>Pasted</p>`);
    await fixture.whenStable();
    expect(editor.getText()).toContain('Pasted');
    expect(editor.getHTML()).not.toContain('position:');
    expect(editor.getHTML()).not.toContain('background:');

    editor.commands.selectAll();
    editor.view.pasteHTML('<ol start="3" style="list-style:lower-latin">' +
      '<li><p><strong>Safe item</strong></p></li></ol>');
    await fixture.whenStable();
    const container = document.createElement('div');
    container.innerHTML = editor.getHTML();
    expect(container.querySelector<HTMLOListElement>('ol')?.start).toBe(3);
    expect(container.querySelector<HTMLOListElement>('ol')?.style.listStyleType).toBe('lower-latin');
    expect(container.querySelector('strong')?.textContent).toBe('Safe item');
  });

  it('reopens legacy instruction styles, embedded images and formula attributes', async () => {
    const legacy = '<p><span style="font-size: 18px; color: rgb(255, 0, 0)">' +
      '<strong><u>A  B&nbsp;C</u></strong></span>' +
      '<aspect-nodeview-math-formula formula="x+1"></aspect-nodeview-math-formula></p>' +
      '<img src="data:image/png;base64,cGl4ZWw=" alt="Legacy image" ' +
      'data-style="float: right; margin-left: 10px" style="float: right; margin-left: 10px">';
    fixture.componentRef.setInput('content', legacy);
    await fixture.whenStable();
    const saved = fixture.componentInstance.editor.getHTML();

    fixture.destroy();
    fixture = TestBed.createComponent(RichTextEditorComponent);
    fixture.componentRef.setInput('content', saved);
    fixture.componentRef.setInput('editorHeightPx', 300);
    await fixture.whenStable();

    const { editor } = fixture.componentInstance;
    const document = new DOMParser().parseFromString(editor.getHTML(), 'text/html');
    expect(editor.getText()).toContain('A  B\u00a0C');
    expect(document.querySelector('strong u, u strong')?.textContent).toBe('A  B\u00a0C');
    const styled = document.querySelector<HTMLSpanElement>('span[style*="font-size"]');
    expect(styled?.style.fontSize).toBe('18px');
    expect(styled?.style.color).toBe('rgb(255, 0, 0)');
    expect(document.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,cGl4ZWw=');
    expect(document.querySelector('img')?.getAttribute('alt')).toBe('Legacy image');
    expect(document.querySelector<HTMLImageElement>('img')?.style.cssFloat).toBe('right');
    expect(document.querySelector('.iqb-math-formula')?.getAttribute('data-latex')).toBe('x+1');
  });
});
