import { Mark } from '@tiptap/core';

/** Preserve imported links across edits without turning typed URLs into new links. */
export const InstructionLink = Mark.create({
  name: 'link',
  inclusive: false,

  addAttributes() {
    return {
      href: { default: null },
      title: { default: null },
      target: { default: null },
      rel: { default: null }
    };
  },

  parseHTML() {
    return [{ tag: 'a[href]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['a', HTMLAttributes, 0];
  }
});
