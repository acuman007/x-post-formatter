(function () {
  'use strict';

  const fmt = globalThis.XPostFormatter;
  const composer = globalThis.XPostComposer;
  const STORAGE_KEY = 'xpfSettings';
  const BTN_ATTR = 'data-xpf-format-btn';
  const UNDO_ATTR = 'data-xpf-undo-btn';
  const TOOLBAR_SELECTOR = '[data-testid="toolBar"]';
  const EDITOR_SELECTOR = '[data-testid^="tweetTextarea_"]';

  let settings = fmt.mergeOptions(fmt.DEFAULT_OPTIONS);
  let toastTimer = 0;
  const replaceLock = composer.createLock();
  const undoByToolbar = new WeakMap();
  let observer = null;
  let pasteBound = false;

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function loadSettings() {
    return new Promise(function (resolve) {
      if (!hasChromeStorage()) {
        resolve(fmt.mergeOptions(fmt.DEFAULT_OPTIONS));
        return;
      }
      chrome.storage.local.get({ [STORAGE_KEY]: fmt.DEFAULT_OPTIONS }, function (data) {
        const migrated = fmt.migrateSettings(data[STORAGE_KEY]);
        if (!data[STORAGE_KEY] || !(data[STORAGE_KEY].settingsVersion >= 2)) {
          chrome.storage.local.set({ [STORAGE_KEY]: migrated });
        }
        resolve(migrated);
      });
    });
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

  function findToolbarNear(node) {
    let current = node;
    while (current && current !== document.body) {
      if (current.matches && current.matches(TOOLBAR_SELECTOR)) return current;
      if (current.querySelector) {
        const toolbar = current.querySelector(TOOLBAR_SELECTOR);
        if (toolbar) return toolbar;
      }
      current = current.parentElement;
    }
    return document.querySelector(TOOLBAR_SELECTOR);
  }

  function isComposerTarget(target) {
    if (!target || !target.closest) return null;
    return (
      target.closest('[contenteditable="true"][data-testid^="tweetTextarea_"]') ||
      target.closest('[data-testid^="tweetTextarea_"] [contenteditable="true"]')
    );
  }

  function removeInjectedUi() {
    document.querySelectorAll('[' + BTN_ATTR + '], [' + UNDO_ATTR + ']').forEach(function (node) {
      node.remove();
    });
    const toast = document.querySelector('.xpf-toast');
    if (toast) toast.remove();
  }

  function setUndoVisible(toolbar, visible) {
    const undoBtn = toolbar.querySelector('[' + UNDO_ATTR + ']');
    if (undoBtn) undoBtn.hidden = !visible;
  }

  function formatEditor(toolbar, editor) {
    if (!settings.pageEnabled) return;
    const original = composer.readEditorText(editor);
    if (!original.trim()) {
      showToast('发帖框是空的');
      return;
    }
    const formatted = fmt.formatText(original, settings);
    const ok = composer.replaceEditorText(editor, formatted, replaceLock);
    if (ok) {
      if (!composer.textsEqual(formatted, original)) {
        undoByToolbar.set(toolbar, original);
        setUndoVisible(toolbar, true);
        showToast('已清理 Markdown，可点「还原」撤回');
      } else {
        showToast(undoByToolbar.has(toolbar) ? '文本已是干净排版，仍可还原' : '文本已是干净排版');
      }
    } else {
      showToast('排版未能写入，原文未改动');
    }
  }

  function undoEditor(toolbar, editor) {
    if (!settings.pageEnabled) return;
    if (!undoByToolbar.has(toolbar)) {
      showToast('没有可还原的原文');
      return;
    }
    const original = undoByToolbar.get(toolbar);
    const ok = composer.replaceEditorText(editor, original, replaceLock);
    if (ok) {
      undoByToolbar.delete(toolbar);
      setUndoVisible(toolbar, false);
      showToast('已还原为排版前的原文');
    } else {
      showToast('还原未能写入，请手动撤回');
    }
  }

  function createFormatButton(toolbar) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'xpf-format-btn';
    btn.setAttribute(BTN_ATTR, '1');
    btn.setAttribute('aria-label', '排版');
    btn.textContent = '✨ 排版';
    btn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      formatEditor(toolbar, findEditorNear(toolbar));
    });
    return btn;
  }

  function createUndoButton(toolbar) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'xpf-undo-btn';
    btn.setAttribute(UNDO_ATTR, '1');
    btn.setAttribute('aria-label', '还原');
    btn.textContent = '↩ 还原';
    btn.hidden = !undoByToolbar.has(toolbar);
    btn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      undoEditor(toolbar, findEditorNear(toolbar));
    });
    return btn;
  }

  function injectButtons() {
    if (!settings.pageEnabled) {
      removeInjectedUi();
      return;
    }
    const toolbars = document.querySelectorAll(TOOLBAR_SELECTOR);
    toolbars.forEach(function (toolbar) {
      if (!toolbar.querySelector('[' + BTN_ATTR + ']')) {
        const formatBtn = createFormatButton(toolbar);
        const first = toolbar.firstElementChild;
        if (first) toolbar.insertBefore(formatBtn, first);
        else toolbar.appendChild(formatBtn);
      }
      if (!toolbar.querySelector('[' + UNDO_ATTR + ']')) {
        const formatBtn = toolbar.querySelector('[' + BTN_ATTR + ']');
        const undoBtn = createUndoButton(toolbar);
        if (formatBtn && formatBtn.nextSibling) toolbar.insertBefore(undoBtn, formatBtn.nextSibling);
        else if (formatBtn) toolbar.appendChild(undoBtn);
        else toolbar.appendChild(undoBtn);
      } else {
        setUndoVisible(toolbar, undoByToolbar.has(toolbar));
      }
    });
  }

  function onPaste(event) {
    if (!composer.shouldInterceptPaste(event, settings, replaceLock)) return;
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
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();

    const before = composer.readEditorText(editor);
    const nextText = before.trim() ? before.replace(/\n$/, '') + '\n' + formatted : formatted;
    const ok = composer.replaceEditorText(editor, nextText, replaceLock);
    if (!ok) {
      composer.replaceEditorText(editor, before.trim() ? before.replace(/\n$/, '') + '\n' + raw : raw, replaceLock);
      showToast('自动排版未写入，已尽量保留原文');
      return;
    }
    const toolbar = findToolbarNear(editor);
    if (toolbar) {
      undoByToolbar.set(toolbar, before.trim() ? before : raw);
      setUndoVisible(toolbar, true);
    }
    showToast('已清理 Markdown，可点「还原」撤回');
  }

  function bindPaste() {
    if (pasteBound) return;
    document.addEventListener('paste', onPaste, true);
    pasteBound = true;
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver(function () {
      injectButtons();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    injectButtons();
  }

  function applySettings(next) {
    settings = fmt.mergeOptions(next);
    if (!settings.pageEnabled) {
      removeInjectedUi();
      return;
    }
    injectButtons();
  }

  bindPaste();
  loadSettings().then(function (loaded) {
    applySettings(loaded);
    if (hasChromeStorage() && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area === 'local' && changes[STORAGE_KEY]) {
          applySettings(fmt.migrateSettings(changes[STORAGE_KEY].newValue));
        }
      });
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startObserver);
    } else {
      startObserver();
    }
  });
})();
