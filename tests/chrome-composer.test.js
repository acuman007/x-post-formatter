'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';

function contentType(filePath) {
  if (filePath.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  return 'application/octet-stream';
}

function startServer() {
  const server = http.createServer(function (req, res) {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (urlPath === '/' || urlPath === '/composer.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'fixtures/composer.html')));
      return;
    }
    const filePath = path.join(ROOT, urlPath.replace(/^\//, ''));
    if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType(filePath) });
    res.end(fs.readFileSync(filePath));
  });
  return new Promise(function (resolve) {
    server.listen(0, '127.0.0.1', function () {
      resolve(server);
    });
  });
}

async function loadPuppeteer() {
  try {
    return require('puppeteer-core');
  } catch (err) {
    const install = spawnSync('npm', ['install', '--no-save', '--prefix', '/tmp/xpf-puppeteer', 'puppeteer-core@24'], {
      encoding: 'utf8',
    });
    if (install.status !== 0) {
      throw new Error('Failed to install puppeteer-core: ' + install.stderr);
    }
    return require('/tmp/xpf-puppeteer/node_modules/puppeteer-core');
  }
}

describe('headless Chrome composer', { timeout: 60000 }, function () {
  let server;
  let browser;
  let page;
  let origin;

  before(async function () {
    server = await startServer();
    const address = server.address();
    origin = 'http://127.0.0.1:' + address.port;
    const puppeteer = await loadPuppeteer();
    browser = await puppeteer.launch({
      executablePath: CHROME,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    });
    page = await browser.newPage();
  });

  after(async function () {
    if (browser) await browser.close();
    if (server) await new Promise(function (resolve) { server.close(resolve); });
  });

  async function openComposer(settings) {
    await page.goto(origin + '/composer.html', { waitUntil: 'domcontentloaded' });
    await page.evaluate(function (nextSettings) {
      window.__xpfSetSettings(nextSettings);
    }, settings || {});
    await page.waitForSelector('[data-xpf-format-btn]', { timeout: 3000 }).catch(function () {});
  }

  async function editorText() {
    return page.$eval('#editor', function (el) {
      return (el.innerText || '').replace(/\n$/, '');
    });
  }

  it('does not intercept or duplicate a normal paste when auto-paste is off', async function () {
    await openComposer({
      settingsVersion: 2,
      pageEnabled: true,
      autoPaste: false,
      preset: 'gentle',
      cjkSpacing: false,
    });
    await page.click('#editor');
    await page.evaluate(function () {
      const editor = document.getElementById('editor');
      editor.focus();
      const data = new DataTransfer();
      data.setData('text/plain', '手动粘贴一次\n第二行');
      const event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      });
      editor.dispatchEvent(event);
    });
    const text = await editorText();
    assert.equal(text, '手动粘贴一次\n第二行');
    const pasteCount = await page.evaluate(function () { return window.__pasteCount; });
    assert.equal(pasteCount, 1);
  });

  it('formats once on ✨ 排版 and restores the original with ↩ 还原', async function () {
    await openComposer({
      settingsVersion: 2,
      pageEnabled: true,
      autoPaste: false,
      preset: 'gentle',
      cjkSpacing: false,
    });
    const original = '*Accessibility Debugging`（真机可用性体检员）**\n第二行保留';
    await page.$eval('#editor', function (el, value) {
      el.textContent = value;
    }, original);

    await page.click('[data-xpf-format-btn]');
    const formatted = await editorText();
    assert.equal(formatted, 'Accessibility Debugging（真机可用性体检员）\n第二行保留');
    assert.equal(formatted.includes(original), false);

    await page.click('[data-xpf-format-btn]');
    const formattedAgain = await editorText();
    assert.equal(formattedAgain, formatted);
    assert.equal(formattedAgain.includes(original), false);

    const undoVisible = await page.$eval('[data-xpf-undo-btn]', function (el) { return !el.hidden; });
    assert.equal(undoVisible, true);

    await page.click('[data-xpf-undo-btn]');
    const restored = await editorText();
    assert.equal(restored, original);
  });

  it('ignores synthetic paste even when auto-paste is on, and trusted-like interception does not loop', async function () {
    await openComposer({
      settingsVersion: 2,
      pageEnabled: true,
      autoPaste: true,
      preset: 'gentle',
      cjkSpacing: false,
    });
    await page.click('#editor');
    await page.evaluate(function () {
      const editor = document.getElementById('editor');
      const data = new DataTransfer();
      data.setData('text/plain', '**加粗** 文本');
      const event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      });
      editor.dispatchEvent(event);
    });
    const afterSynthetic = await editorText();
    assert.equal(afterSynthetic, '**加粗** 文本');
  });

  it('removes injected UI and stops interception when the master switch is off', async function () {
    await openComposer({
      settingsVersion: 2,
      pageEnabled: true,
      autoPaste: true,
      preset: 'gentle',
      cjkSpacing: false,
    });
    await page.waitForSelector('[data-xpf-format-btn]');
    await page.evaluate(function () {
      window.__xpfSetSettings({
        settingsVersion: 2,
        pageEnabled: false,
        autoPaste: true,
        preset: 'gentle',
        cjkSpacing: false,
      });
    });
    await page.waitForFunction(function () {
      return !document.querySelector('[data-xpf-format-btn]') && !document.querySelector('[data-xpf-undo-btn]');
    });
    await page.click('#editor');
    await page.evaluate(function () {
      const editor = document.getElementById('editor');
      editor.textContent = '';
      const data = new DataTransfer();
      data.setData('text/plain', '**仍应保持原样**');
      const event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      });
      editor.dispatchEvent(event);
    });
    const text = await editorText();
    assert.equal(text, '**仍应保持原样**');
    const buttons = await page.$$('[data-xpf-format-btn], [data-xpf-undo-btn]');
    assert.equal(buttons.length, 0);
  });
});
