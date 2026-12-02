import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import postcss, { type Container } from 'postcss';

const sheet = postcss.parse(readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8'));
const preferences = '(prefers-reduced-transparency: reduce), (prefers-contrast: more)';

function properties(parent: Container, selector: string) {
  const values = new Map<string, string>();
  parent.each(rule => {
    if (rule.type === 'rule' && rule.selectors.includes(selector)) {
      rule.walkDecls(d => { values.set(d.prop, d.value); });
    }
  });
  return values;
}

test('floating instruments share optical tokens', () => {
  const tokens = properties(sheet, ':root');
  for (const token of ['--glass-bg', '--glass-blur', '--glass-shadow']) {
    assert.ok(tokens.has(token), token);
    let used = false;
    sheet.walkDecls(d => { if (!d.prop.startsWith('--') && d.value.includes(`var(${token}`)) used = true; });
    assert.ok(used, `unused token: ${token}`);
  }
});

test('both opt-outs supply opaque surfaces and stop the filters', () => {
  const media = sheet.nodes.find(n => n.type === 'atrule' && n.name === 'media' && n.params === preferences);
  assert.ok(media?.type === 'atrule');
  for (const values of [properties(media, ':root'), properties(sheet, '[data-glass="off"]')]) {
    for (const token of ['--glass-bg', '--glass-bg-elevated', '--glass-bg-warn']) {
      assert.equal(values.get(token), '#fbfaf6', token);
    }
    assert.equal(values.get('--glass-bg-dark'), '#1f2824');
    for (const token of ['--glass-blur', '--glass-blur-strong', '--scrim-blur']) {
      assert.equal(values.get(token), 'none', token);
    }
  }
});

test('dense panels never own a backdrop filter', () => {
  sheet.walkRules(rule => {
    if (!rule.selectors.some(s => /(?:^|\s)\.(?:header|sidebar|room-sidebar|inspector-shell|dialog)$/.test(s))) return;
    rule.walkDecls(/backdrop-filter$/, d => { assert.equal(d.value, 'none', rule.selector); });
  });
});

test('surface labels stay on one line and active viewpoints use white ink on pine', () => {
  assert.equal(properties(sheet, '.surface-tabs button').get('white-space'), 'nowrap');
  const active = properties(sheet, '.viewpoint-tools .fit-view.active-tool');
  assert.equal(active.get('background'), 'var(--accent)');
  assert.equal(active.get('color'), '#fff');
});
