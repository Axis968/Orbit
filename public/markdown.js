'use strict';
function createOrbitMarkdown(factory) {
  const parser = factory({html: false, breaks: true}).disable('image');
  parser.validateLink = href => /^https?:\/\//i.test(href);
  parser.renderer.rules.link_open=(tokens,index,options,env,renderer)=>{
    tokens[index].attrSet('target','_blank');tokens[index].attrSet('rel','noopener noreferrer');
    return renderer.renderToken(tokens,index,options);
  };
  return parser;
}
if (typeof module !== 'undefined') module.exports = createOrbitMarkdown;
else window.orbitMarkdown = createOrbitMarkdown(window.markdownit);
