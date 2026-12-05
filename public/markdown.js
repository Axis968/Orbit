'use strict';
function createOrbitMarkdown(factory) {
  const parser = factory({html: false, breaks: true}).disable('image');
  parser.validateLink = href => /^https?:\/\//i.test(href);
  return parser;
}
if (typeof module !== 'undefined') module.exports = createOrbitMarkdown;
else window.orbitMarkdown = createOrbitMarkdown(window.markdownit);
