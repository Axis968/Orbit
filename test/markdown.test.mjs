import test from 'node:test';
import assert from 'node:assert/strict';
import MarkdownIt from 'markdown-it';
import createOrbitMarkdown from '../public/markdown.js';
const parser = createOrbitMarkdown(MarkdownIt);
test('messages render formatting, tables, code and safe links', () => {
  for (const [source,tag] of [['**bonjour**','strong'],['> citation','blockquote'],['| A |\n|---|\n| B |','table'],['`a < b`','code'],['[site](https://example.org)','a href']]) {
    assert.ok(parser.render(source).includes('<'+tag),source);
  }
  assert.match(parser.render("[web](https://example.org)"),/rel="noopener noreferrer"/);
  assert.doesNotMatch(parser.render('<img src=x> [file](file:///etc) ![photo](https://example.org/p)'), /<img|file:\/\/\/etc"/);
});
