'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { splitMessage, truncate } = require('../src/split');

test('short text is one chunk', () => {
  assert.deepEqual(splitMessage('hello'), ['hello']);
  assert.deepEqual(splitMessage(''), []);
});

test('every chunk fits in 2000 characters', () => {
  const text = Array.from({ length: 400 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
  const chunks = splitMessage(text);
  assert.ok(chunks.length > 1);
  for (const c of chunks) assert.ok(c.length <= 2000, `chunk of ${c.length}`);
  assert.equal(chunks.join(' ').replace(/\s+/g, ' '), text);
});

test('prefers paragraph breaks', () => {
  const a = 'a'.repeat(1200);
  const b = 'b'.repeat(1200);
  assert.deepEqual(splitMessage(`${a}\n\n${b}`), [a, b]);
});

test('a long word with no space is still cut', () => {
  const chunks = splitMessage('x'.repeat(4500));
  assert.deepEqual(chunks.map((c) => c.length), [2000, 2000, 500]);
});

test('custom limit', () => {
  const chunks = splitMessage('one two three four five six', 12);
  for (const c of chunks) assert.ok(c.length <= 12);
  assert.equal(chunks.join(' '), 'one two three four five six');
});

test('a code block cut in two is closed and reopened with its language', () => {
  const code = Array.from({ length: 150 }, (_, i) => `console.log(${i}); // line ${i}`).join('\n');
  const chunks = splitMessage(`Here:\n\`\`\`js\n${code}\n\`\`\`\nDone.`);
  assert.ok(chunks.length >= 2);
  for (const c of chunks) {
    assert.ok(c.length <= 2000);
    const fences = c.match(/```/g) || [];
    assert.equal(fences.length % 2, 0, 'fences are balanced in every chunk');
  }
  assert.ok(chunks[1].startsWith('```js\n'));
  assert.ok(chunks[chunks.length - 1].endsWith('Done.'));
});

test('truncate cuts on a word and adds an ellipsis', () => {
  assert.equal(truncate('short', 10), 'short');
  const out = truncate('word '.repeat(100), 50);
  assert.ok(out.length <= 50);
  assert.ok(out.endsWith('…'));
  assert.equal(truncate('x'.repeat(30), 10), `${'x'.repeat(9)}…`);
});
