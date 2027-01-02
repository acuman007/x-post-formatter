(function () {
  'use strict';

  const fmt = globalThis.XPostFormatter;
  const STORAGE_KEY = 'xpfSettings';

  const els = {
    input: document.getElementById('input'),
    fillDemo: document.getElementById('fill-demo'),
    clearInput: document.getElementById('clear-input'),
    presetPills: Array.from(document.querySelectorAll('.preset-pill')),
    accountPills: Array.from(document.querySelectorAll('.account-pill')),
    bulletStyle: document.getElementById('bullet-style'),
    linkStyle: document.getElementById('link-style'),
    cjkSpacing: document.getElementById('cjk-spacing'),
    autoPaste: document.getElementById('auto-paste'),
    pageEnabled: document.getElementById('page-enabled'),
    preview: document.getElementById('preview'),
    countBadge: document.getElementById('count-badge'),
    copyBtn: document.getElementById('copy-btn'),
    threadTab: document.getElementById('thread-tab'),
    previewTabs: Array.from(document.querySelectorAll('.preview-tab')),
    previewView: document.getElementById('preview-view'),
    threadView: document.getElementById('thread-view'),
    threadList: document.getElementById('thread-list'),
  };

  let settings = Object.assign({}, fmt.DEFAULT_OPTIONS);
  let currentView = 'preview';
  let formattedText = '';
  let threadParts = [];

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function loadSettings() {
    return new Promise(function (resolve) {
      if (!hasChromeStorage()) {
        resolve(Object.assign({}, fmt.DEFAULT_OPTIONS));
        return;
      }
      chrome.storage.local.get({ [STORAGE_KEY]: fmt.DEFAULT_OPTIONS }, function (data) {
        const migrated = fmt.migrateSettings(data[STORAGE_KEY]);
        chrome.storage.local.set({ [STORAGE_KEY]: migrated });
        resolve(migrated);
      });
    });
  }

  function saveSettings() {
    if (!hasChromeStorage()) return;
    chrome.storage.local.set({ [STORAGE_KEY]: settings });
  }

  function persistFromForm() {
    readForm();
    saveSettings();
  }

  function readForm() {
    settings = fmt.mergeOptions({
      preset: settings.preset,
      accountMode: settings.accountMode,
      bulletStyle: els.bulletStyle.value,
      cjkSpacing: els.cjkSpacing.checked,
      autoPaste: els.autoPaste.checked,
      pageEnabled: els.pageEnabled.checked,
      linkStyle: els.linkStyle.value,
    });
  }

  function applySettingsToForm() {
    els.accountPills.forEach(function (btn) {
      btn.classList.toggle('is-active', btn.dataset.account === settings.accountMode);
    });
    els.presetPills.forEach(function (btn) {
      btn.classList.toggle('is-active', btn.dataset.preset === settings.preset);
    });
    els.bulletStyle.value = settings.bulletStyle;
    els.linkStyle.value = settings.linkStyle;
    els.cjkSpacing.checked = !!settings.cjkSpacing;
    els.autoPaste.checked = !!settings.autoPaste;
    els.pageEnabled.checked = settings.pageEnabled !== false;
  }

  function setView(view) {
    currentView = view;
    els.previewTabs.forEach(function (btn) {
      btn.classList.toggle('is-active', btn.dataset.view === view);
    });
    els.previewView.hidden = view !== 'preview';
    els.threadView.hidden = view !== 'thread';
  }

  function renderThread() {
    els.threadList.innerHTML = '';
    if (!threadParts.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-hint';
      empty.textContent = '当前文本未超出短推长度，无需拆串。';
      els.threadList.appendChild(empty);
      return;
    }
    threadParts.forEach(function (part, idx) {
      const card = document.createElement('article');
      card.className = 'thread-card';
      const head = document.createElement('header');
      const label = document.createElement('span');
      label.textContent = idx + 1 + '/' + threadParts.length + ' · ' + fmt.countXChars(part) + '/280';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'thread-copy';
      copy.textContent = '复制';
      copy.addEventListener('click', function () {
        copyText(part, copy, '已复制');
      });
      head.appendChild(label);
      head.appendChild(copy);
      const body = document.createElement('pre');
      body.textContent = part;
      card.appendChild(head);
      card.appendChild(body);
      els.threadList.appendChild(card);
    });
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderPreview(text) {
    if (!text) {
      els.preview.textContent = '排版结果会显示在这里';
      els.preview.classList.add('empty-hint');
      return;
    }
    els.preview.classList.remove('empty-hint');
    const parts = fmt.buildPreviewParts(text, settings.accountMode);
    if (!parts.showFold) {
      els.preview.textContent = text;
      return;
    }
    els.preview.innerHTML =
      '<span class="preview-visible">' + escapeHtml(parts.visible) + '</span>' +
      '<span class="fold-line" role="separator" data-fold-divider="' + escapeHtml(parts.divider) + '">' +
      '<span>以上为信息流首屏展示（280 字符）</span>' +
      '<span>以下将折叠为「显示更多」</span>' +
      '</span>' +
      '<span class="preview-folded">' + escapeHtml(parts.folded) + '</span>';
  }

  function render() {
    readForm();
    const raw = els.input.value;
    formattedText = raw.trim() ? fmt.formatText(raw, settings) : '';
    const count = fmt.countXChars(formattedText);
    const badge = fmt.xCountBadge(count, settings.accountMode);

    renderPreview(formattedText);
    els.countBadge.textContent = badge.text;
    els.countBadge.classList.toggle('is-ok', badge.tone === 'ok');
    els.countBadge.classList.toggle('is-info', badge.tone === 'info');
    els.countBadge.classList.toggle('is-over', badge.tone === 'over');
    els.countBadge.classList.toggle('is-danger', badge.tone === 'danger');

    const over = formattedText && count > 280;
    els.threadTab.hidden = !over;
    if (over) {
      threadParts = fmt.splitThread(formattedText, { alreadyFormatted: true });
    } else {
      threadParts = [];
      if (currentView === 'thread') setView('preview');
    }
    renderThread();
  }

  function copyText(text, button, doneLabel) {
    if (!text) return;
    const original = button.textContent;
    const finish = function () {
      button.textContent = doneLabel;
      button.classList.add('is-copied');
      setTimeout(function () {
        button.textContent = original;
        button.classList.remove('is-copied');
      }, 1200);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(finish).catch(function () {
        fallbackCopy(text);
        finish();
      });
    } else {
      fallbackCopy(text);
      finish();
    }
  }

  function fallbackCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }

  function bind() {
    els.input.addEventListener('input', render);
    els.fillDemo.addEventListener('click', function () {
      els.input.value = fmt.DEMO_TEXT;
      render();
    });
    els.clearInput.addEventListener('click', function () {
      els.input.value = '';
      render();
    });
    els.accountPills.forEach(function (btn) {
      btn.addEventListener('click', function () {
        settings.accountMode = btn.dataset.account;
        applySettingsToForm();
        persistFromForm();
        render();
      });
    });
    els.presetPills.forEach(function (btn) {
      btn.addEventListener('click', function () {
        settings.preset = btn.dataset.preset;
        applySettingsToForm();
        persistFromForm();
        render();
      });
    });
    ['change', 'input'].forEach(function (evt) {
      els.bulletStyle.addEventListener(evt, function () {
        persistFromForm();
        render();
      });
      els.linkStyle.addEventListener(evt, function () {
        persistFromForm();
        render();
      });
      els.cjkSpacing.addEventListener(evt, function () {
        persistFromForm();
        render();
      });
      els.autoPaste.addEventListener(evt, function () {
        persistFromForm();
        render();
      });
      els.pageEnabled.addEventListener(evt, function () {
        persistFromForm();
        render();
      });
    });
    els.previewTabs.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setView(btn.dataset.view);
      });
    });
    els.copyBtn.addEventListener('click', function () {
      copyText(formattedText, els.copyBtn, '已复制 ✓');
    });
  }

  loadSettings().then(function (loaded) {
    settings = loaded;
    applySettingsToForm();
    bind();
    const params = new URLSearchParams(location.search);
    if (params.get('demo') === '1') {
      els.input.value = fmt.DEMO_TEXT;
    }
    render();
  });
})();
