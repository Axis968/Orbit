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
else {
  let parser,loading;
  const waiting=new Map();
  function loadParser(){
    if(loading)return;
    const script=document.createElement('script');script.src='/markdown-it.js';loading=true;
    script.onload=()=>{
      parser=createOrbitMarkdown(window.markdownit);
      for(const [target,body] of waiting)if(target.isConnected)target.innerHTML=parser.render(body);
      waiting.clear();script.remove();
    };
    script.onerror=()=>{waiting.clear();loading=false;script.remove()};
    document.head.append(script);
  }
  window.renderOrbitText=(target,text)=>{
    if(parser){target.innerHTML=parser.render(text);return}
    const line=document.createElement('p');line.textContent=text;target.replaceChildren(line);
    waiting.set(target,text);loadParser();
  };
}
