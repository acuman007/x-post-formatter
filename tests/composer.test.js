'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

require('../composer.js');
const composer = globalThis.XPostComposer;

describe('paste interception guards', function () {
  const lock = composer.createLock();

  it('does not intercept when auto-paste is off', function () {
    const event = { isTrusted: true };
    assert.equal(
      composer.shouldInterceptPaste(event, { pageEnabled: true, autoPaste: false }, lock),
      false
    );
  });

  it('does not intercept untrusted synthetic paste events', function () {
    const event = { isTrusted: false };
    assert.equal(
      composer.shouldInterceptPaste(event, { pageEnabled: true, autoPaste: true }, lock),
      false
    );
  });

  it('does not intercept while a replace lock is held', function () {
    lock.active = true;
    const event = { isTrusted: true };
    assert.equal(
      composer.shouldInterceptPaste(event, { pageEnabled: true, autoPaste: true }, lock),
      false
    );
    lock.active = false;
  });

  it('does not intercept when the page master switch is off', function () {
    const event = { isTrusted: true };
    assert.equal(
      composer.shouldInterceptPaste(event, { pageEnabled: false, autoPaste: true }, lock),
      false
    );
  });

  it('intercepts only trusted paste when enabled', function () {
    const event = { isTrusted: true };
    assert.equal(
      composer.shouldInterceptPaste(event, { pageEnabled: true, autoPaste: true }, lock),
      true
    );
  });

  it('detects duplicated original-plus-formatted text', function () {
    assert.equal(composer.looksDuplicated('原文排版后', '原文', '排版后'), true);
    assert.equal(composer.looksDuplicated('排版后', '原文', '排版后'), false);
  });
});
