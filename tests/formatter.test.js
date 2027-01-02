'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fmt = require('../formatter.js');

describe('gentle default formatting', function () {
  it('defaults to gentle cleanup with auto-paste off', function () {
    assert.equal(fmt.DEFAULT_OPTIONS.preset, 'gentle');
    assert.equal(fmt.DEFAULT_OPTIONS.autoPaste, false);
    assert.equal(fmt.DEFAULT_OPTIONS.pageEnabled, true);
    assert.equal(fmt.DEFAULT_OPTIONS.cjkSpacing, false);
  });

  it('strips broken Markdown markers', function () {
    const input = '*Accessibility Debugging`（真机可用性体检员）**\n### 标题\n> 引用';
    const out = fmt.formatText(input, { preset: 'gentle', cjkSpacing: false });
    assert.equal(out, 'Accessibility Debugging（真机可用性体检员）\n标题\n引用');
    assert.equal(out.includes('*'), false);
    assert.equal(out.includes('`'), false);
    assert.equal(out.includes('#'), false);
    assert.equal(out.includes('>'), false);
  });

  it('preserves manual line breaks and paragraphs', function () {
    const input = '第一行我手动换行\n第二行也保留\n\n这是第二段，不要被拆开。';
    const out = fmt.formatText(input, { preset: 'gentle', cjkSpacing: false });
    assert.equal(out, input);
  });

  it('trims trailing spaces and collapses 3+ blank lines to one blank line', function () {
    const input = '第一行   \n第二行\t\n\n\n\n第三段  ';
    const out = fmt.formatText(input, { preset: 'gentle', cjkSpacing: false });
    assert.equal(out, '第一行\n第二行\n\n第三段');
  });

  it('does not chop long Chinese paragraphs in gentle mode', function () {
    const input = '很多人把AI生成的长段落直接贴到X上，结果手机屏幕上密密麻麻完全没有停顿，读起来非常累。如果一段中文超过一百四十个字并且里面有句号、问号或者感叹号，插件就应该自动拆成更短的段落，让读者在刷短推的时候眼睛轻松很多。排版干净之后复制出去就能直接发。';
    const out = fmt.formatText(input, { preset: 'gentle', cjkSpacing: false });
    assert.equal(out.includes('\n'), false);
    assert.equal(out, input);
  });

  it('keeps breath preset as optional auto-paragraphing', function () {
    const input = '第一行我手动换行\n第二行也保留';
    const gentle = fmt.formatText(input, { preset: 'gentle', cjkSpacing: false });
    const breath = fmt.formatText(input, { preset: 'breath', cjkSpacing: false });
    assert.equal(gentle, input);
    assert.equal(breath, '第一行我手动换行第二行也保留');
  });

  it('migrates old aggressive defaults to gentle cleanup', function () {
    const migrated = fmt.migrateSettings({
      preset: 'breath',
      cjkSpacing: true,
      autoPaste: false,
    });
    assert.equal(migrated.preset, 'gentle');
    assert.equal(migrated.cjkSpacing, false);
    assert.equal(migrated.autoPaste, false);
    assert.equal(migrated.settingsVersion, 2);
  });
});
