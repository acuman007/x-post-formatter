(function () {
  'use strict';

  const fmt = globalThis.XPostFormatter;
  const STORAGE_KEY = 'xpfSettings';
  const BTN_ATTR = 'data-xpf-format-btn';
  const TOOLBAR_SELECTOR = '[data-testid="toolBar"]';
  const EDITOR_SELECTOR = '[data-testid^="tweetTextarea_"]';

  let settings = Object.assign({}, fmt.DEFAULT_OPTIONS);
  let toastTimer = 0;
  let applyingPaste = false;

  function loadSettings() {
    if (!(typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local)) {
      return;
    }
    chrome.storage.local.get({ [STORAGE_KEY]: fmt.DEFAULT_OPTIONS }, function (data) {
      settings = fmt.mergeOptions(data[STORAGE_KEY]);
    });
    if (chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area === 'local' && changes[STORAGE_KEY]) {
          settings = fmt.mergeOptions(changes[STORAGE_KEY].newValue);
        }
      });
    }
  }

  function showToast(message) {
    let toast = document.querySelector('.xpf-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'xpf-toast';
      document.documentElement.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.classList.remove('is-visible');
    }, 1800);
  }

  function findEditorNear(node) {
    let current = node;
    while (current && current !== document.body) {
      if (current.querySelector) {
        const editor = current.querySelector(EDITOR_SELECTOR);
        if (editor && editor.getAttribute('contenteditable') === 'true') {
          return editor;
        }
        const nested = current.querySelector('[contenteditable="true"][data-testid^="tweetTextarea_"]');
        if (nested) return nested;
      }
      current = current.parentElement;
    }
    return (
      document.querySelector('[data-testid="tweetTextarea_0"][contenteditable="true"]') ||
      document.querySelector(EDITOR_SELECTOR)
    );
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
    return (editor.innerText || '').replace(/\n$/, '');
  }

  function selectEditorContents(editor) {
    editor.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function dispatchPaste(editor, text) {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    let event;
    try {
      event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clipboardData: data,
      });
    } catch (err) {
      event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        composed: true,
      });
    }
    if (!event.clipboardData) {
      Object.defineProperty(event, 'clipboardData', { value: data });
    }
    editor.dispatchEvent(event);
  }

  function dispatchBeforeInput(editor, text) {
    try {
      editor.dispatchEvent(
        new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          composed: true,
          inputType: 'insertFromPaste',
          data: text,
        })
      );
    } catch (err) {
      // Older engines may not construct InputEvent with inputType.
    }
    try {
      editor.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          composed: true,
          inputType: 'insertFromPaste',
          data: text,
        })
      );
    } catch (err) {
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function editorLooksUpdated(editor, text) {
    const current = readEditorText(editor).replace(/\s+/g, ' ').trim();
    const expected = String(text || '').replace(/\s+/g, ' ').trim();
    if (!expected) return current === '';
    return current === expected || current.indexOf(expected.slice(0, 24)) !== -1;
  }

  function replaceEditorText(editor, text) {
    if (!editor) return false;
    selectEditorContents(editor);
    dispatchPaste(editor, text);
    if (editorLooksUpdated(editor, text)) return true;

    selectEditorContents(editor);
    try {
      document.execCommand('insertText', false, text);
    } catch (err) {
      // Fall through to input events.
    }
    if (editorLooksUpdated(editor, text)) return true;

    selectEditorContents(editor);
    dispatchBeforeInput(editor, text);
    return editorLooksUpdated(editor, text);
  }

  function formatEditor(editor) {
    const original = readEditorText(editor);
    if (!original.trim()) {
      showToast('发帖框是空的');
      return;
    }
    const formatted = fmt.formatText(original, settings);
    applyingPaste = true;
    const ok = replaceEditorText(editor, formatted);
    applyingPaste = false;
    showToast(ok ? '已清理 Markdown 并优化排版' : '排版已生成，请手动粘贴预览结果');
  }

  function createButton(toolbar) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'xpf-format-btn';
    btn.setAttribute(BTN_ATTR, '1');
    btn.setAttribute('aria-label', '排版');
    btn.textContent = '✨ 排版';
    btn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      const editor = findEditorNear(toolbar);
      formatEditor(editor);
    });
    return btn;
  }

  function injectButtons() {
    const toolbars = document.querySelectorAll(TOOLBAR_SELECTOR);
    toolbars.forEach(function (toolbar) {
      if (toolbar.querySelector('[' + BTN_ATTR + ']')) return;
      const btn = createButton(toolbar);
      const first = toolbar.firstElementChild;
      if (first) toolbar.insertBefore(btn, first);
      else toolbar.appendChild(btn);
    });
  }

  function isComposerTarget(target) {
    if (!target || !target.closest) return null;
    return (
      target.closest('[contenteditable="true"][data-testid^="tweetTextarea_"]') ||
      target.closest('[data-testid^="tweetTextarea_"] [contenteditable="true"]')
    );
  }

  function onPaste(event) {
    if (!settings.autoPaste || applyingPaste) return;
    const editor = isComposerTarget(event.target);
    if (!editor) return;
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const raw = clipboard.getData('text/plain');
    if (!raw || !raw.trim()) return;
    const formatted = fmt.formatText(raw, settings);
    if (formatted === raw) return;
    event.preventDefault();
    event.stopPropagation();
    applyingPaste = true;
    const ok = replaceEditorText(editor, formatted);
    if (!ok) replaceEditorText(editor, raw);
    applyingPaste = false;
    showToast(ok ? '已清理 Markdown 并优化排版' : '自动排版未写入，已保留原文');
  }

  function startObserver() {
    const observer = new MutationObserver(function () {
      injectButtons();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    injectButtons();
  }

  loadSettings();
  document.addEventListener('paste', onPaste, true);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver);
  } else {
    startObserver();
  }
})();
