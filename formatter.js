/**
 * 短推排版引擎 — 纯 JS，无依赖。
 * 同时给 popup 与 content script 使用。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.XPostFormatter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_OPTIONS = {
    preset: 'gentle',
    bulletStyle: 'dot',
    cjkSpacing: false,
    autoPaste: false,
    pageEnabled: true,
    linkStyle: 'titleUrl',
    accountMode: 'premium',
  };

  const PRESETS = {
    gentle: true,
    breath: true,
    compact: true,
  };

  const LIMITS = {
    fold: 280,
    standard: 280,
    premium: 25000,
  };

  const FOLD_DIVIDER = '── 以上为信息流首屏展示（280 字符）· 以下将折叠为「显示更多」 ──';

  const BULLETS = {
    dot: '• ',
    triangle: '▸ ',
    dash: '— ',
    keep: null,
  };

  const DEMO_TEXT = [
    '*Accessibility Debugging`（真机可用性体检员）**',
    '',
    '这是一段从ChatGPT复制出来、全部挤在一起的文字。里面混着**加粗强调**、*斜体说明*、`inline_code`，还有没配对的标记。### 使用步骤',
    '- 打开插件弹窗',
    '- 粘贴AI生成的草稿',
    '- 一键复制到X发帖框',
    '> 记得先看一眼加权字数',
    '详情见[排版说明](https://example.com/format-guide)，另外用AI写Post时经常出现snake_case_var和2 * 3这种不该被改掉的符号，链接https://x.com/example/status/1也要保持原样。',
    '',
    '很多人把AI生成的长段落直接贴到X上，结果手机屏幕上密密麻麻完全没有停顿，读起来非常累。如果一段中文超过一百四十个字并且里面有句号、问号或者感叹号，插件就应该自动拆成更短的段落，让读者在刷短推的时候眼睛轻松很多。排版干净之后复制出去就能直接发。这段话故意写得很长，专门用来测试呼吸感拆段，确认句子边界会被识别，段落之间会出现干净的空行，而不会继续挤成一整块难以阅读的文字墙。',
  ].join('\n');

  const PH = '\uE000';
  const CJK_CHAR = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
  const CJK_CHAR_G = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g;

  const WEIGHT_ONE_RANGES = [
    [0, 4351],
    [8192, 8205],
    [8208, 8223],
    [8242, 8247],
  ];

  function mergeOptions(options) {
    const merged = Object.assign({}, DEFAULT_OPTIONS, options || {});
    merged.accountMode = merged.accountMode === 'standard' ? 'standard' : 'premium';
    if (merged.preset === 'minimal') merged.preset = 'gentle';
    if (!PRESETS[merged.preset]) merged.preset = 'gentle';
    merged.autoPaste = merged.autoPaste === true;
    merged.pageEnabled = merged.pageEnabled !== false;
    merged.cjkSpacing = merged.cjkSpacing === true;
    if (!BULLETS.hasOwnProperty(merged.bulletStyle)) merged.bulletStyle = 'dot';
    merged.linkStyle = merged.linkStyle === 'title' ? 'title' : 'titleUrl';
    merged.settingsVersion = 2;
    return merged;
  }

  function migrateSettings(options) {
    const incoming = options || {};
    if (incoming.settingsVersion >= 2) return mergeOptions(incoming);
    return mergeOptions({
      bulletStyle: incoming.bulletStyle,
      linkStyle: incoming.linkStyle,
      accountMode: incoming.accountMode,
      pageEnabled: incoming.pageEnabled,
      preset: incoming.preset === 'compact' ? 'compact' : 'gentle',
      cjkSpacing: false,
      autoPaste: incoming.autoPaste === true,
      settingsVersion: 2,
    });
  }

  function formatCount(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function createStore(tag) {
    const items = [];
    const open = PH + tag;
    const close = '\uE001';
    const restoreRe = new RegExp(open + '(\\d+)' + close, 'g');
    return {
      hold(value) {
        const token = open + items.length + close;
        items.push(value);
        return token;
      },
      restore(text) {
        return text.replace(restoreRe, function (_, idx) {
          const value = items[Number(idx)];
          return value == null ? '' : value;
        });
      },
    };
  }

  function splitJammedMarkdown(text) {
    return text
      .replace(/([。！？!?；;])\s*(#{1,6}\s+\S)/g, '$1\n$2')
      .replace(/([。！？!?])\s*((?:[-*+]\s+)\S)/g, '$1\n$2');
  }

  function normalizeNewlines(text) {
    return String(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[\u200B\u200C\u200D\uFEFF\u2060]/g, '');
  }

  function trimUrlMatch(raw) {
    return raw.replace(/[),.;:!?，。；：！？、》」』】>]+$/g, '');
  }

  const URL_ASCII_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/gi;
  const CJK_PROSE_START_RE = /^(?:的|了|吗|呢|吧|啊|呀|哦|嘛|着|过|是|在|有|和|与|或|但|而|就|都|也|还|又|再|很|更|最|不|没|请|见|看|用|把|被|让|给|向|从|对|为|以|然后|因为|所以|如果|但是|而且|并且|以及|或者|接着|于是)/;

  function extendUrlWithCjkPath(text, end) {
    const rest = text.slice(end);
    const cjkRun = rest.match(/^[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/);
    if (!cjkRun) return end;
    const run = cjkRun[0];
    if (CJK_PROSE_START_RE.test(run)) return end;
    const starter = run.search(/的|了|吗|呢|吧|啊|呀|是|在|有|和|与|或|但|而|就|都|也|还|又|再|请|见|然后|因为|所以|如果|但是|而且|并且|以及|或者|接着|于是/);
    if (starter === 0) return end;
    if (starter > 0) return end + starter;
    return end + run.length;
  }

  function findUrls(text) {
    const spans = [];
    const re = new RegExp(URL_ASCII_RE.source, 'gi');
    let m;
    while ((m = re.exec(text))) {
      let raw = trimUrlMatch(m[0]);
      let end = m.index + raw.length;
      end = extendUrlWithCjkPath(text, end);
      raw = text.slice(m.index, end);
      spans.push({ start: m.index, end: end, url: raw });
      re.lastIndex = end;
    }
    return spans;
  }

  function protectUrls(text, store) {
    const spans = findUrls(text);
    if (!spans.length) return text;
    let out = '';
    let cursor = 0;
    spans.forEach(function (span) {
      out += text.slice(cursor, span.start) + store.hold(span.url);
      cursor = span.end;
    });
    return out + text.slice(cursor);
  }

  function convertMarkdownLinks(text, linkStyle, store) {
    return text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, function (_, title, url) {
      const cleanTitle = title.trim();
      const cleanUrl = url.trim();
      if (linkStyle === 'title') {
        return cleanTitle;
      }
      if (/^https?:\/\//i.test(cleanUrl)) {
        return cleanTitle + ' ' + store.hold(cleanUrl);
      }
      return cleanTitle + ' ' + cleanUrl;
    });
  }

  function stripFencedCode(text) {
    let s = text.replace(/```[^\n`]*\n?([\s\S]*?)```/g, function (_, inner) {
      return inner.replace(/^\n+|\n+$/g, '');
    });
    s = s.replace(/```[a-zA-Z0-9_+-]*[ \t]*/g, '');
    return s;
  }

  function stripInlineCode(text) {
    let s = text.replace(/`([^`\n]+)`/g, '$1');
    s = s.replace(/`+/g, '');
    return s;
  }

  function isHorizontalRule(line) {
    return /^\s{0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})\s*$/.test(line);
  }

  function headingMatch(line) {
    const m = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    return m ? m[2].trim() : null;
  }

  function blockquoteMatch(line) {
    const m = line.match(/^\s{0,3}(?:>\s?)+(.*)$/);
    return m ? m[1] : null;
  }

  function unorderedMatch(line) {
    const m = line.match(/^(\s*)([-*+•▸—])\s+(.*)$/);
    if (!m) return null;
    return { indent: m[1], marker: m[2], body: m[3] };
  }

  function orderedMatch(line) {
    const m = line.match(/^(\s*)(\d+)[.)、]\s+(.*)$/);
    if (!m) return null;
    return { indent: m[1], num: m[2], body: m[3] };
  }

  function stripTaskPrefix(body) {
    return body.replace(/^\[(?: |x|X)\]\s+/, '');
  }

  function pushBreathingBreak(out, preset) {
    if (preset === 'minimal' || preset === 'gentle') return;
    if (!out.length) return;
    if (out[out.length - 1] !== '') out.push('');
  }

  function processStructuralLines(text, options) {
    const bullet = BULLETS[options.bulletStyle];
    const preset = options.preset;
    const lines = text.split('\n');
    const out = [];
    let prevKind = 'start';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (isHorizontalRule(line)) {
        pushBreathingBreak(out, preset);
        prevKind = 'break';
        continue;
      }

      const heading = headingMatch(line);
      if (heading !== null) {
        pushBreathingBreak(out, preset);
        out.push(heading);
        if (preset !== 'minimal' && preset !== 'gentle') out.push('');
        prevKind = 'heading';
        continue;
      }

      const quote = blockquoteMatch(line);
      if (quote !== null && /^\s{0,3}>/.test(line)) {
        if (prevKind !== 'quote') pushBreathingBreak(out, preset);
        out.push(quote);
        prevKind = 'quote';
        continue;
      }

      const ul = unorderedMatch(line);
      if (ul) {
        if (prevKind !== 'list') pushBreathingBreak(out, preset);
        const body = stripTaskPrefix(ul.body);
        if (options.bulletStyle === 'keep') {
          const marker = ul.marker === '•' || ul.marker === '▸' || ul.marker === '—'
            ? ul.marker + ' '
            : ul.marker + ' ';
          out.push(ul.indent + (ul.marker === '-' || ul.marker === '*' || ul.marker === '+'
            ? ul.marker + ' '
            : marker) + body);
        } else {
          out.push(ul.indent + bullet + body);
        }
        prevKind = 'list';
        continue;
      }

      const ol = orderedMatch(line);
      if (ol) {
        if (prevKind !== 'list') pushBreathingBreak(out, preset);
        out.push(ol.indent + ol.num + '. ' + stripTaskPrefix(ol.body));
        prevKind = 'list';
        continue;
      }

      if ((prevKind === 'list' || prevKind === 'quote' || prevKind === 'heading') && line.trim()) {
        pushBreathingBreak(out, preset);
      }
      out.push(line);
      prevKind = line.trim() ? 'text' : 'blank';
    }

    return out.join('\n');
  }

  function protectMathAsterisks(text, store) {
    return text.replace(/(\d)\s*\*\s*(\d)/g, function (m) {
      return store.hold(m);
    });
  }

  function protectSnakeAndDunder(text, store) {
    let s = text.replace(/\b__[A-Za-z][A-Za-z0-9]*__\b/g, function (m) {
      return store.hold(m);
    });
    s = s.replace(/\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g, function (m) {
      return store.hold(m);
    });
    s = s.replace(/\b_[A-Za-z][A-Za-z0-9_]*\b/g, function (m) {
      return store.hold(m);
    });
    return s;
  }

  function stripPairedEmphasis(text) {
    let s = text;
    let prev;
    let guard = 0;
    do {
      prev = s;
      s = s.replace(/~~([^~\n]+?)~~/g, '$1');
      s = s.replace(/\*\*\*([^*\n]+?)\*\*\*/g, '$1');
      s = s.replace(/\*\*([^*\n]+?)\*\*/g, '$1');
      s = s.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, function (all, pre, inner) {
        if (/^\s/.test(inner) || /\s$/.test(inner)) return all;
        return pre + inner;
      });
      s = s.replace(/(^|[^A-Za-z0-9_])___([^_\n]+?)___(?![A-Za-z0-9_])/g, '$1$2');
      s = s.replace(/(^|[^A-Za-z0-9_])__([^_\n]+?)__(?![A-Za-z0-9_])/g, '$1$2');
      s = s.replace(/(^|[^A-Za-z0-9_])_([^_\n]+?)_(?![A-Za-z0-9_])/g, '$1$2');
      guard += 1;
    } while (s !== prev && guard < 8);
    return s;
  }

  function stripStrayMarkers(text) {
    let s = text;
    s = s.replace(/~~+/g, '');
    s = s.replace(/\*{1,3}(?=[\p{L}\p{N}])/gu, '');
    s = s.replace(/(?<=[\p{L}\p{N}\p{P}\p{S}])\*{1,3}/gu, '');
    s = s.replace(/(^|[\s（(\[【「『])\*{1,3}/g, '$1');
    s = s.replace(/\*{1,3}(?=$|[\s，。！？、；：）)\]】」』])/g, '');
    s = s.replace(/\*{2,}/g, '');
    s = s.replace(/(^|[^A-Za-z0-9_])__(?=\S)/g, '$1');
    s = s.replace(/__(?=$|[^A-Za-z0-9_])/g, '');
    return s;
  }

  function stripMarkdownEmphasis(text) {
    const store = createStore('M');
    let s = protectMathAsterisks(text, store);
    s = protectSnakeAndDunder(s, store);
    s = stripPairedEmphasis(s);
    s = stripStrayMarkers(s);
    s = store.restore(s);
    return s;
  }

  function spaceCjkSegment(segment) {
    return segment
      .replace(/([\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF])([A-Za-z0-9])/g, '$1 $2')
      .replace(/([A-Za-z0-9])([\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF])/g, '$1 $2');
  }

  function addCjkSpacing(text) {
    const spans = findUrls(text);
    if (!spans.length) return spaceCjkSegment(text);

    let out = '';
    let cursor = 0;
    spans.forEach(function (span) {
      let left = spaceCjkSegment(text.slice(cursor, span.start));
      if (left && CJK_CHAR.test(left.charAt(left.length - 1))) left += ' ';
      out += left + span.url;
      cursor = span.end;
      const next = text.charAt(cursor);
      if (next && CJK_CHAR.test(next)) out += ' ';
    });
    out += spaceCjkSegment(text.slice(cursor));
    return out;
  }

  function collapseInlineSpaces(line) {
    return line.replace(/[^\S\n]{2,}/g, ' ').replace(/[ \t]+$/g, '');
  }

  function isListLine(line) {
    return /^(\s*)(• |▸ |— |- |\* |\+ |\d+\.\s)/.test(line);
  }

  function joinSoftWrappedLines(lines) {
    if (!lines.length) return '';
    let acc = lines[0];
    for (let i = 1; i < lines.length; i++) {
      const next = lines[i];
      if (!acc) {
        acc = next;
        continue;
      }
      const last = acc.charAt(acc.length - 1);
      const first = next.charAt(0);
      const cjkJoin =
        CJK_CHAR.test(last) ||
        /[。！？，、；：）】」』]/.test(last) ||
        CJK_CHAR.test(first) ||
        /[（【「『]/.test(first);
      acc += (cjkJoin ? '' : ' ') + next;
    }
    return acc;
  }

  function countCjk(text) {
    return (text.match(CJK_CHAR_G) || []).length;
  }

  function splitDenseChinese(paragraph) {
    if (countCjk(paragraph) <= 140) return [paragraph];
    if (!/[。！？]/.test(paragraph)) return [paragraph];

    const sentences = paragraph
      .split(/(?<=[。！？])/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);

    if (sentences.length < 2) return [paragraph];

    const groups = [];
    let buf = '';
    let bufCjk = 0;

    sentences.forEach(function (sentence) {
      const c = countCjk(sentence);
      if (buf && bufCjk + c > 90) {
        groups.push(buf);
        buf = sentence;
        bufCjk = c;
      } else {
        buf += sentence;
        bufCjk += c;
      }
    });
    if (buf) groups.push(buf);
    return groups.length ? groups : [paragraph];
  }

  function splitBlocks(text) {
    return text.split(/\n{2,}/);
  }

  function normalizeBlockLines(block) {
    return block
      .split('\n')
      .map(function (line) { return collapseInlineSpaces(line).replace(/^\s+|\s+$/g, ''); })
      .filter(function (line, idx, arr) {
        if (line !== '') return true;
        return idx > 0 && idx < arr.length - 1;
      });
  }

  function formatBreath(text) {
    const rawBlocks = splitBlocks(text);
    const paragraphs = [];

    rawBlocks.forEach(function (block) {
      const lines = normalizeBlockLines(block).filter(Boolean);
      if (!lines.length) return;

      const listFlags = lines.map(isListLine);
      const allList = listFlags.every(Boolean);
      const someList = listFlags.some(Boolean);

      if (allList) {
        paragraphs.push(lines.join('\n'));
        return;
      }

      if (someList) {
        let buf = [];
        let bufIsList = isListLine(lines[0]);
        lines.forEach(function (line) {
          const list = isListLine(line);
          if (list !== bufIsList && buf.length) {
            paragraphs.push(bufIsList ? buf.join('\n') : joinSoftWrappedLines(buf));
            buf = [];
            bufIsList = list;
          }
          buf.push(line);
        });
        if (buf.length) {
          paragraphs.push(bufIsList ? buf.join('\n') : joinSoftWrappedLines(buf));
        }
        return;
      }

      const joined = joinSoftWrappedLines(lines);
      splitDenseChinese(joined).forEach(function (p) {
        paragraphs.push(p);
      });
    });

    return paragraphs.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function formatCompact(text) {
    const rawBlocks = splitBlocks(text);
    const sections = [];

    rawBlocks.forEach(function (block) {
      const lines = normalizeBlockLines(block).filter(Boolean);
      if (!lines.length) return;

      const rebuilt = [];
      let prose = [];

      function flushProse() {
        if (!prose.length) return;
        rebuilt.push(joinSoftWrappedLines(prose));
        prose = [];
      }

      lines.forEach(function (line) {
        if (isListLine(line)) {
          flushProse();
          rebuilt.push(line);
        } else {
          prose.push(line);
        }
      });
      flushProse();
      sections.push(rebuilt.join('\n'));
    });

    return sections.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function formatMinimal(text) {
    const lines = text.split('\n').map(function (line) {
      return collapseInlineSpaces(line);
    });
    let s = lines.join('\n');
    s = s.replace(/\n{3,}/g, '\n\n');
    return s.replace(/^\s+|\s+$/g, '');
  }

  function formatGentle(text) {
    const lines = String(text || '').split('\n').map(function (line) {
      return collapseInlineSpaces(line).replace(/[ \t]+$/g, '');
    });
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
  }

  function cleanMarkdown(text, options) {
    const opts = mergeOptions(options);
    const store = createStore('U');
    let s = normalizeNewlines(text);
    s = convertMarkdownLinks(s, opts.linkStyle, store);
    s = protectUrls(s, store);
    s = stripFencedCode(s);
    s = stripInlineCode(s);
    s = splitJammedMarkdown(s);
    s = processStructuralLines(s, opts);
    s = stripMarkdownEmphasis(s);
    s = store.restore(s);
    s = s
      .split('\n')
      .map(function (line) { return collapseInlineSpaces(line); })
      .join('\n');
    return s;
  }

  function formatText(text, options) {
    const opts = mergeOptions(options);
    let s = cleanMarkdown(text, opts);
    if (opts.cjkSpacing) {
      s = addCjkSpacing(s);
    }
    if (opts.preset === 'compact') {
      s = formatCompact(s);
    } else if (opts.preset === 'breath') {
      s = formatBreath(s);
    } else {
      s = formatGentle(s);
    }
    if (opts.cjkSpacing) {
      s = addCjkSpacing(s);
    }
    return s;
  }

  function codePointWeight(cp) {
    for (let i = 0; i < WEIGHT_ONE_RANGES.length; i++) {
      const range = WEIGHT_ONE_RANGES[i];
      if (cp >= range[0] && cp <= range[1]) return 1;
    }
    return 2;
  }

  function extractUrlSpans(text) {
    return findUrls(text);
  }

  function countWeightedSegment(text) {
    let total = 0;
    const chars = Array.from(text);
    for (let i = 0; i < chars.length; i++) {
      const cp = chars[i].codePointAt(0);
      if (cp === 0x200D) continue;
      if (cp >= 0xFE00 && cp <= 0xFE0F) continue;
      if (cp >= 0x1F3FB && cp <= 0x1F3FF) continue;
      total += codePointWeight(cp);
    }
    return total;
  }

  function countXChars(text) {
    const s = String(text || '').normalize('NFC');
    if (!s) return 0;
    const spans = extractUrlSpans(s);
    let total = 0;
    let cursor = 0;
    spans.forEach(function (span) {
      total += countWeightedSegment(s.slice(cursor, span.start));
      total += 23;
      cursor = span.end;
    });
    total += countWeightedSegment(s.slice(cursor));
    return total;
  }

  function charWeight(cp) {
    if (cp === 0x200D) return 0;
    if (cp >= 0xFE00 && cp <= 0xFE0F) return 0;
    if (cp >= 0x1F3FB && cp <= 0x1F3FF) return 0;
    return codePointWeight(cp);
  }

  function isEmojiJoiner(cp) {
    return cp === 0x200D || (cp >= 0xFE00 && cp <= 0xFE0F) || (cp >= 0x1F3FB && cp <= 0x1F3FF);
  }

  function readCluster(text, index) {
    const cp = text.codePointAt(index);
    const firstLen = cp > 0xFFFF ? 2 : 1;
    let end = index + firstLen;
    let weight = charWeight(cp);
    let prevWasZwj = cp === 0x200D;
    while (end < text.length) {
      const next = text.codePointAt(end);
      if (!(isEmojiJoiner(next) || prevWasZwj)) break;
      const len = next > 0xFFFF ? 2 : 1;
      weight += charWeight(next);
      end += len;
      prevWasZwj = next === 0x200D;
    }
    return { end: end, weight: weight };
  }

  function splitAtWeightedLimit(text, limit) {
    const s = String(text || '').normalize('NFC');
    const cap = typeof limit === 'number' ? limit : LIMITS.fold;
    const total = countXChars(s);
    if (!s || total <= cap) {
      return {
        visible: s,
        folded: '',
        foldIndex: s.length,
        weightedVisible: total,
        exceeded: false,
      };
    }

    const spans = extractUrlSpans(s);
    let cursor = 0;
    let spanIdx = 0;

    while (cursor < s.length) {
      let next;
      const span = spanIdx < spans.length ? spans[spanIdx] : null;
      if (span && cursor >= span.start && cursor < span.end) {
        next = span.end;
      } else {
        next = readCluster(s, cursor).end;
        if (span && next > span.start && cursor < span.start) next = span.start;
      }
      if (countXChars(s.slice(0, next)) > cap) break;
      if (span && next >= span.end) spanIdx += 1;
      cursor = next;
    }

    return {
      visible: s.slice(0, cursor),
      folded: s.slice(cursor),
      foldIndex: cursor,
      weightedVisible: countXChars(s.slice(0, cursor)),
      exceeded: cursor < s.length,
    };
  }

  function xCountBadge(count, accountMode) {
    const mode = accountMode === 'standard' ? 'standard' : 'premium';
    const n = Number(count) || 0;

    if (mode === 'standard') {
      if (n <= LIMITS.standard) {
        return {
          ok: true,
          tone: 'ok',
          mode: mode,
          label: '适合短推',
          text: '适合短推 · ' + n + '/280',
          count: n,
          limit: LIMITS.standard,
        };
      }
      return {
        ok: false,
        tone: 'over',
        mode: mode,
        label: '超出短推长度，建议精简或拆串',
        text: '超出短推长度，建议精简或拆串 · ' + n + '/280',
        count: n,
        limit: LIMITS.standard,
      };
    }

    if (n > LIMITS.premium) {
      return {
        ok: false,
        tone: 'danger',
        mode: mode,
        label: '超出 Premium 上限',
        text: '超出 Premium 上限 · ' + formatCount(n) + ' / 25,000',
        count: n,
        limit: LIMITS.premium,
      };
    }
    if (n <= LIMITS.fold) {
      return {
        ok: true,
        tone: 'ok',
        mode: mode,
        label: '首屏完整展示',
        text: '首屏完整展示 · ' + n + ' / 280（上限 25,000）',
        count: n,
        limit: LIMITS.premium,
      };
    }
    return {
      ok: true,
      tone: 'info',
      mode: mode,
      label: '长推',
      text: '长推 · 首屏显示前 280 字 · 共 ' + formatCount(n) + ' / 25,000',
      count: n,
      limit: LIMITS.premium,
    };
  }

  function buildPreviewParts(text, accountMode) {
    const copyText = String(text || '');
    const mode = accountMode === 'standard' ? 'standard' : 'premium';
    const normalized = copyText.normalize('NFC');
    const count = countXChars(normalized);
    if (mode === 'premium' && count > LIMITS.fold) {
      const split = splitAtWeightedLimit(normalized, LIMITS.fold);
      return {
        copyText: copyText,
        visible: split.visible,
        folded: split.folded,
        divider: FOLD_DIVIDER,
        showFold: true,
        weightedVisible: split.weightedVisible,
      };
    }
    return {
      copyText: copyText,
      visible: normalized,
      folded: '',
      divider: '',
      showFold: false,
      weightedVisible: count,
    };
  }

  function splitSentencesKeep(text) {
    const parts = text.split(/(?<=[。！？!?])/);
    return parts.map(function (p) { return p; }).filter(function (p) { return p.length; });
  }

  function hardSplitByWeight(text, limit) {
    const chunks = [];
    let buf = '';
    const chars = Array.from(text);
    for (let i = 0; i < chars.length; i++) {
      const next = buf + chars[i];
      if (countXChars(next) > limit && buf) {
        chunks.push(buf);
        buf = chars[i];
      } else {
        buf = next;
      }
    }
    if (buf) chunks.push(buf);
    return chunks;
  }

  function packUnits(units, limit) {
    const parts = [];
    let buf = '';

    function pushBuf() {
      if (buf) {
        parts.push(buf);
        buf = '';
      }
    }

    units.forEach(function (unit) {
      const piece = unit;
      if (!piece) return;
      if (countXChars(piece) > limit) {
        pushBuf();
        const sentences = splitSentencesKeep(piece);
        if (sentences.length > 1) {
          packUnits(sentences, limit).forEach(function (p) { parts.push(p); });
        } else {
          hardSplitByWeight(piece, limit).forEach(function (p) { parts.push(p); });
        }
        return;
      }
      const candidate = buf ? buf + '\n\n' + piece : piece;
      if (countXChars(candidate) <= limit) {
        buf = candidate;
      } else {
        pushBuf();
        buf = piece;
      }
    });
    pushBuf();
    return parts;
  }

  function splitThread(text, options) {
    const formatted = options && options.alreadyFormatted
      ? String(text || '')
      : formatText(text, options);
    const body = formatted.trim();
    if (!body) return [];
    if (countXChars(body) <= 280) return [body];

    let nGuess = Math.max(2, Math.ceil(countXChars(body) / 260));
    let parts = [];
    for (let i = 0; i < 6; i++) {
      const prefix = '1/' + nGuess + '\n';
      const overhead = countXChars(String(nGuess) + '/' + String(nGuess) + '\n');
      const units = body.split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean);
      parts = packUnits(units.length ? units : [body], Math.max(40, 280 - overhead));
      if (parts.length === nGuess) break;
      nGuess = parts.length;
    }

    const total = parts.length;
    return parts.map(function (part, idx) {
      return String(idx + 1) + '/' + String(total) + '\n' + part;
    });
  }

  return {
    DEFAULT_OPTIONS: DEFAULT_OPTIONS,
    DEMO_TEXT: DEMO_TEXT,
    PRESETS: PRESETS,
    formatText: formatText,
    formatGentle: formatGentle,
    cleanMarkdown: cleanMarkdown,
    addCjkSpacing: addCjkSpacing,
    LIMITS: LIMITS,
    FOLD_DIVIDER: FOLD_DIVIDER,
    countXChars: countXChars,
    xCountBadge: xCountBadge,
    splitAtWeightedLimit: splitAtWeightedLimit,
    buildPreviewParts: buildPreviewParts,
    splitThread: splitThread,
    mergeOptions: mergeOptions,
    migrateSettings: migrateSettings,
  };
});
