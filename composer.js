/**
 * X 发帖框读写与粘贴守卫。
 * 替换文本时只用可验证的 insertText，绝不派发合成 paste，避免 Draft.js 重复插入。
 */
(function (root) {
  'use strict';

  function normalizeText(text) {
    return String(text || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\n$/, '');
  }

  function textsEqual(a, b) {
    return normalizeText(a) === normalizeText(b);
  }

  function readEditorText(editor) {
    if (!editor) return '';
    const blocks = editor.querySelectorAll('[data-block="true"]');
    if (blocks.length) {
      return Array.from(blocks)
        .map(function (block) {
          const text = block.innerText || '';
          return text.replace(/\n$/, '');
        })
        .join('\n');
    }
    return normalizeText(editor.innerText || editor.textContent || '');
  }

  function selectEditorContents(editor) {
    editor.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function exec(command, value) {
    try {
      return document.execCommand(command, false, value);
    } catch (err) {
      return false;
    }
  }

  function looksDuplicated(current, before, target) {
    const now = normalizeText(current);
    const prev = normalizeText(before);
    const next = normalizeText(target);
    if (!now || !next) return false;
    if (prev && (now === prev + next || now === next + prev)) return true;
    if (prev && (now === prev + '\n' + next || now === next + '\n' + prev)) return true;
    if (now === next + next) return true;
    return false;
  }

  function restoreText(editor, text) {
    selectEditorContents(editor);
    exec('delete');
    if (text) {
      selectEditorContents(editor);
      exec('insertText', text);
    }
  }

  function replaceEditorText(editor, text, lock) {
    if (!editor) return false;
    if (lock && lock.active) return false;
    if (lock) lock.active = true;

    const target = String(text == null ? '' : text);
    const before = readEditorText(editor);

    try {
      editor.focus();
      if (textsEqual(before, target)) return true;

      selectEditorContents(editor);
      exec('insertText', target);
      let current = readEditorText(editor);
      if (textsEqual(current, target)) return true;

      selectEditorContents(editor);
      exec('delete');
      if (target) {
        selectEditorContents(editor);
        exec('insertText', target);
      }
      current = readEditorText(editor);
      if (textsEqual(current, target)) return true;

      if (!textsEqual(current, before) || looksDuplicated(current, before, target)) {
        restoreText(editor, before);
      }
      return textsEqual(readEditorText(editor), target);
    } finally {
      if (lock) lock.active = false;
    }
  }

  function shouldInterceptPaste(event, settings, lock) {
    if (!event || !settings) return false;
    if (settings.pageEnabled === false) return false;
    if (settings.autoPaste !== true) return false;
    if (lock && lock.active) return false;
    if (event.isTrusted !== true) return false;
    return true;
  }

  function createLock() {
    return { active: false };
  }

  root.XPostComposer = {
    normalizeText: normalizeText,
    textsEqual: textsEqual,
    readEditorText: readEditorText,
    replaceEditorText: replaceEditorText,
    shouldInterceptPaste: shouldInterceptPaste,
    looksDuplicated: looksDuplicated,
    createLock: createLock,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
