async function chooseDisplay(sources, ask) {
  let first=0;
  while(first<sources.length){
    const page=sources.slice(first,first+4),more=first+4<sources.length;
    const buttons=['Annuler',...page.map(source=>source.name)];
    if(more)buttons.push('Suivants');
    if(first)buttons.push('Précédents');
    const {response}=await ask({title:'Partager un écran ou une fenêtre',message:'Quelle source veux-tu rendre visible aux participants ?',buttons,cancelId:0,defaultId:0,noLink:true});
    if(response<1)return null;
    if(response<=page.length)return page[response-1];
    if(more&&response===page.length+1)first+=4;
    else if(first)first-=4;
    else return null;
  }
  return null;
}
module.exports={chooseDisplay};
