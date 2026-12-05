(()=>{
  const by=id=>document.getElementById(id),dialog=by('workspaceDialog'),content=by('workspaceContent');
  const feedback=message=>{by('workspaceFeedback').textContent=message};
  function element(tag,text){const item=document.createElement(tag);if(text)item.textContent=text;return item}
  function button(label,action){const item=element('button',label);item.type='button';item.onclick=async()=>{try{await action()}catch(error){feedback(error.message)}};return item}
  let expiryTimer;
  dialog.addEventListener('close',()=>{if(!dialog.open)clearTimeout(expiryTimer)});
  function open(title){clearTimeout(expiryTimer);content.onkeydown=null;content.replaceChildren();feedback('');by('workspaceTitle').textContent=title;if(!dialog.open)dialog.showModal()}
  by('closeWorkspace').onclick=()=>dialog.close();
  window.openCreateChannel=community=>{
    open('Créer un salon');
    const form=element('form');form.className='channel-settings';
    function field(title,control){const label=element('label',title);label.append(control);form.append(label);return control}
    const name=field('Nom du salon',element('input'));name.required=true;name.maxLength=48;name.id='channelNameInput';
    const category=field('Catégorie',element('input'));category.maxLength=48;category.id='channelCategory';
    const kind=field('Type',element('select'));
    for(const [value,title] of [['text','Discussion'],['forum','Forum']]){const opt=element('option',title);opt.value=value;kind.append(opt)}
    const restricted=field('Salon privé · accès sur autorisation de rôle',element('input'));restricted.type='checkbox';
    const submit=element('button','Créer');submit.type='submit';submit.id='saveChannel';form.append(submit);
    form.onsubmit=async event=>{
      event.preventDefault();submit.disabled=true;
      try{const result=await request('/api/servers/'+community.id+'/channels',{name:name.value,category:category.value,kind:kind.value,private:restricted.checked});
        if(server?.id===community.id){server.channels.push(result.channel);renderChannels();selectChannel(result.channel)}dialog.close()
      }catch(error){feedback(error.message)}finally{submit.disabled=false}
    };
    content.append(form);name.focus();
  };
  function commands(){
    open('Aller à…');
    const input=element('input'),list=element('div');input.type='search';input.placeholder='Salon, communauté ou conversation';input.setAttribute('aria-label',input.placeholder);
    list.className='command-list';content.append(input,list);
    const entries=[];
    for(const space of servers)for(const room of space.channels)entries.push(['# '+room.name+' · '+space.name,()=>{selectServer(space);selectChannel(room)}]);
    for(const dm of conversations)entries.push(['@ '+dm.label,()=>selectConversation(dm)]);
    entries.push(['Sessions du compte',sessions],['Mon carnet',()=>by('openNotes').click()],['Tâches de la communauté',()=>by('openTasks').click()],['Apparence',()=>by('openAppearance').click()]);
    function draw(){list.replaceChildren();for(const [name,act] of entries.filter(([name])=>name.toLocaleLowerCase().includes(input.value.toLocaleLowerCase())).slice(0,40))list.append(button(name,()=>{dialog.close();act()}));feedback(list.childElementCount?'':'Aucun résultat.')}
    input.oninput=draw;input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();list.firstElementChild?.click()}};
    content.onkeydown=e=>{if(!['ArrowDown','ArrowUp'].includes(e.key))return;e.preventDefault();const buttons=[...list.children],index=buttons.indexOf(document.activeElement);buttons[(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus()};
    draw();input.focus();
  }
  dialog.addEventListener('close',()=>{if(!dialog.open){content.onkeydown=null;content.replaceChildren()}});
  document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&activeUser&&!document.querySelector('dialog[open]')){e.preventDefault();commands()}});
  by('openCommands').onclick=commands;
  by('openNotes').onclick=async()=>{
    open('Mon carnet');const area=element('textarea');area.maxLength=2500;area.setAttribute('aria-label','Note personnelle');area.disabled=true;content.append(area);feedback('Chargement…');
    try{let note=await request('/api/notebook');if(!area.isConnected)return;area.value=note.body;area.disabled=false;feedback('');area.focus();
      const save=button('Enregistrer',async()=>{save.disabled=true;try{note=await request('/api/notebook',{body:area.value,revision:note.revision},'PUT');feedback('Note enregistrée.')}finally{save.disabled=false}});content.append(save);
    }catch(error){feedback(error.message)}
  };
  by('openTasks').onclick=async()=>{
    if(!server)return;const base='/api/servers/'+server.id+'/tasks';
    open('Tâches · '+server.name);const form=element('form'),input=element('input'),add=element('button','Ajouter'),list=element('div');input.placeholder='Nouvelle tâche';input.setAttribute('aria-label',input.placeholder);input.required=true;input.maxLength=160;
    form.append(input,add);content.append(form,list);list.className='task-list';
    function row(task){const label=element('label'),check=element('input');check.type='checkbox';check.checked=!!task.done;check.onchange=async()=>{check.disabled=true;try{await request(base+'/'+task.id,{done:check.checked},'PUT')}catch(e){check.checked=!check.checked;feedback(e.message)}finally{check.disabled=false}};label.append(check,element('span',task.title));return label}
    add.disabled=true;
    try{const data=await request(base);if(!list.isConnected)return;list.replaceChildren(...data.tasks.map(row));add.disabled=false}catch(e){feedback(e.message)}
    form.onsubmit=async e=>{e.preventDefault();if(add.disabled)return;add.disabled=true;try{list.prepend(row(await request(base,{title:input.value})));input.value='';input.focus()}catch(error){feedback(error.message)}finally{add.disabled=false}};
  };
  window.openDiscussion=async id=>{
    open('Fil du message');const panel=element('div'),form=element('form'),input=element('input');panel.dataset.thread=id;
    input.placeholder='Répondre au message';input.setAttribute('aria-label',input.placeholder);input.maxLength=2000;input.required=true;
    form.append(input,element('button','Répondre'));content.append(panel,form);
    const url='/api/discussion?id='+encodeURIComponent(id);
    let revision=0;
    async function refresh(){
      const current=++revision;
      try{
        const data=await request(url);if(!panel.isConnected||current!==revision)return;
        const original=element('blockquote');original.className='markdown';window.renderOrbitText(original,data.message);panel.replaceChildren(original);
        for(const emoji of ['👍','❤️','🎉','👀','✅']){
          const info=data.reactions.find(item=>item.emoji===emoji),item=button(emoji+' '+(info?.total||0),async()=>{await request(url,{action:'react',emoji,enabled:!info?.mine});await refresh()});
          item.setAttribute('aria-pressed',String(!!info?.mine));panel.append(item);
        }
        if(data.manage)panel.append(button(data.pinned?'Désépingler':'Épingler',async()=>{await request(url,{action:'pin',enabled:!data.pinned});await refresh()}));
        for(const reply of data.replies){const row=element('article'),body=element('div');body.className='markdown';window.renderOrbitText(body,reply.body);row.append(element('strong',reply.username),body);panel.append(row)}
      }catch(e){if(panel.isConnected)feedback(e.message)}
    }
    panel.onrefresh=refresh;
    form.onsubmit=async e=>{e.preventDefault();const text=input.value;try{await request(url,{action:'reply',text});if(input.value===text)input.value='';await refresh()}catch(error){feedback(error.message)}};
    await refresh();
  };
  document.addEventListener('orbit-discussion',event=>{const panel=content.firstElementChild;if(dialog.open&&panel?.dataset.thread===event.detail)panel.onrefresh()});
  by('openHistorySearch').onclick=()=>{
    const room=currentRoom();if(!room)return;open('Rechercher dans la conversation');
    const form=element('form'),query=element('input'),author=element('input'),pins=element('input'),label=element('label','Messages épinglés '),list=element('div');
    pins.type='checkbox';label.append(pins);query.placeholder='Texte du message';author.placeholder='Pseudonyme exact';for(const input of [query,author])input.setAttribute('aria-label',input.placeholder);
    const media=element('select');media.setAttribute('aria-label','Type de pièce jointe');
    for(const [key,name] of [['','Tous les messages'],['any','Avec pièce jointe'],['image','Images et GIF'],['video','Vidéos'],['audio','Messages vocaux']])media.add(new Option(name,key));
    form.className='history-filters';
    form.append(query,author,media,label,element('button','Rechercher'));content.append(form,list);
    let version=0;form.onsubmit=async e=>{e.preventDefault();const current=++version;
      try{const data=await request('/api/discussion?'+new URLSearchParams({...room,q:query.value,author:author.value,media:media.value,pins:pins.checked?'1':'0'}));
        if(!list.isConnected||current!==version)return;list.replaceChildren(...data.rows.map(row=>button(row.username+' · '+row.body,()=>window.openDiscussion(row.id))));
        feedback(data.rows.length?data.rows.length+' résultat(s), maximum 100.':'Aucun résultat.');
      }catch(error){feedback(error.message)}
    };query.focus();
  };
  window.openAdmin=async(id)=>{
    open('Administration');const area=element('section'),search=element('input'),form=element('form'),list=element('div');
    search.type='search';search.placeholder='Rechercher dans le journal';search.setAttribute('aria-label',search.placeholder);
    form.append(search,element('button','Rechercher'));area.append(form,list);content.append(area);
    const url='/api/admin?server='+encodeURIComponent(id);let revision=0;
    async function redraw(){
      const current=++revision;feedback('Chargement…');
      try{
        const {audit,reports}=await request(url+'&q='+encodeURIComponent(search.value));
        if(!area.isConnected||current!==revision)return;
        list.replaceChildren(element('h3','Signalements ouverts'));feedback('');
        if(!reports.length)list.append(element('p','Aucun signalement ouvert.'));
        for(const report of reports){const row=element('p',report.username+' · '+report.reason+' ');row.append(button('Marquer comme traité',async()=>{await request(url,{action:'resolve',id:report.id});await redraw()}));list.append(row)}
        list.append(element('h3','Journal de la communauté'));
        if(!audit.length)list.append(element('p','Aucun événement correspondant.'));
        for(const event of audit)list.append(element('p',new Date(event.created).toLocaleString()+' · '+event.action+' · '+event.detail));
      }catch(error){if(area.isConnected)feedback(error.message)}
    }
    const sanction=element('form');sanction.className='channel-settings';
    const target=element('input'),reason=element('input'),minutes=element('input'),kind=element('select');
    for(const [field,title] of [[target,'Nom du membre'],[reason,'Motif de modération'],[minutes,'Durée en minutes'],[kind,'Mesure']]){
      const label=element('label',title);label.append(field);sanction.append(label)
    }
    for(const [value,title] of [['timeout','Lecture seule temporaire'],['kick','Expulser'],['ban','Bannir'],['lift','Lever une sanction']]){
      const option=element('option',title);option.value=value;kind.append(option)
    }
    target.required=reason.required=true;reason.maxLength=300;minutes.type='number';minutes.min=1;minutes.max=40320;minutes.value=10;
    kind.onchange=()=>{minutes.disabled=kind.value!=='timeout'};
    const submit=element('button','Appliquer la mesure');sanction.append(submit);area.append(sanction);
    sanction.onsubmit=async e=>{e.preventDefault();submit.disabled=true;
      try{await request(url,{action:'moderate',kind:kind.value,minutes:Number(minutes.value),username:target.value.trim(),reason:reason.value});await redraw();feedback('Mesure enregistrée.')}
      catch(error){feedback(error.message)}finally{submit.disabled=false}
    };
    form.onsubmit=e=>{e.preventDefault();redraw()};await redraw();
  };
  window.openMemberProfile=async(username,serverId)=>{
    open('Profil');const card=element('section');content.append(card);feedback('Chargement…');
    try{
      const data=await request('/api/profile?username='+encodeURIComponent(username));
      if(!card.isConnected||!dialog.open)return;feedback('');
      card.className='orbit-card banner-'+data.banner;
      card.append(element('h2',data.username));
      for(const badge of data.badges)card.append(element('small',badge));
      if(!data.own){
        const statusText=element('p',data.status);
        card.append(statusText,element('p',data.bio));
        if(data.expires)expiryTimer=setTimeout(()=>statusText.remove(),Math.max(0,data.expires-Date.now()));
        if(serverId)card.append(button('Signaler à la modération',async()=>{
          const reason=element('textarea');reason.maxLength=500;reason.setAttribute('aria-label','Motif du signalement');card.replaceChildren(reason,button('Transmettre le signalement',async()=>{
            await request('/api/admin?server='+encodeURIComponent(serverId),{action:'report',username,reason:reason.value});card.replaceChildren(element('p','Signalement transmis à la modération.'));
          }));reason.focus();
        }));return;
      }
      const field=(title,control)=>{const label=element('label',title);label.append(control);card.append(label);return control};
      const bio=field('Biographie',element('textarea'));bio.maxLength=320;bio.value=data.bio;
      const status=field('Statut',element('input'));status.maxLength=80;status.value=data.status;
      const hours=field('Durée du statut',element('select')),banner=field('Bannière',element('select'));
      for(const [key,label] of [[0,'Sans expiration'],[1,'Une heure'],[8,'Huit heures'],[24,'Un jour']])hours.add(new Option(label,key));
      if(data.expires){hours.add(new Option('Conserver l’échéance','keep'));hours.value='keep'}
      if(data.expires)expiryTimer=setTimeout(()=>{
        if(hours.value==='keep'){status.value='';hours.value='0'}
        hours.querySelector('option[value="keep"]')?.remove();
      },Math.max(0,data.expires-Date.now()));
      status.oninput=()=>{if(hours.value==='keep'&&status.value!==data.status)hours.value='1'};
      for(const [key,label] of [['violet','Aurore'],['ocean','Océan'],['ambre','Ambre']])banner.add(new Option(label,key));
      banner.value=data.banner;
      banner.onchange=()=>{card.className='orbit-card banner-'+banner.value};
      card.append(button('Enregistrer',async()=>{await request('/api/profile',{bio:bio.value,status:status.value,banner:banner.value,hours:hours.value==='keep'?null:Number(hours.value)},'PUT');if(card.isConnected&&dialog.open){await window.openMemberProfile(username,serverId);feedback('Profil enregistré.')}}));
    }catch(error){if(card.isConnected)feedback(error.message)}
  };
  async function contacts(){
    open('Contacts et confidentialité');
    const list=element('div');content.append(list);feedback('Chargement…');
    const data=await request('/api/contacts');if(!list.isConnected)return;feedback('');
    const form=element('form'),input=element('input');input.placeholder='Pseudonyme';input.required=true;input.setAttribute('aria-label','Pseudonyme à inviter');
    form.append(input,element('button','Demander en ami'));list.append(form);
    const change=async(action,username)=>{await request('/api/contacts',{action,username});await contacts()};
    form.append(button('Bloquer',()=>change('block',input.value)));
    for(const entry of data.blocks){const row=element('p',entry.username+' · Bloqué ');row.append(button('Débloquer',()=>change('unblock',entry.username)));list.append(row)}
    form.onsubmit=async event=>{event.preventDefault();try{await change('request',input.value)}catch(e){feedback(e.message)}};
    const label=element('label'),check=element('input');check.type='checkbox';check.checked=data.friendsOnly;
    check.onchange=async()=>{try{await request('/api/contacts',{action:'privacy',friendsOnly:check.checked})}catch(e){check.checked=!check.checked;feedback(e.message)}};
    label.append(check,document.createTextNode(' Seuls mes amis peuvent créer une nouvelle conversation avec moi'));list.append(label);
    for(const entry of data.contacts){
      const row=element('p',entry.username+' · '+(entry.accepted?'Ami':entry.outgoing?'Demande envoyée':'Demande reçue'));
      if(!entry.accepted&&!entry.outgoing)row.append(button('Accepter',()=>change('accept',entry.username)));
      row.append(button(entry.accepted?'Retirer':entry.outgoing?'Annuler':'Refuser',()=>change('remove',entry.username)));list.append(row);
    }
    if(!data.contacts.length)list.append(element('p','Aucun contact pour le moment.'));
  }
  by('openContacts').onclick=()=>contacts().catch(e=>feedback(e.message));
  async function factors(){
    open('Double authentification');const section=element('div');content.append(section);
    const {enabled}=await request('/api/factor');if(!section.isConnected)return;
    const password=element('input'),code=element('input');
    password.type='password';password.autocomplete='current-password';password.placeholder='Mot de passe actuel';
    code.placeholder='Code de vérification';code.autocomplete='one-time-code';for(const field of [password,code])field.setAttribute('aria-label',field.placeholder);
    section.append(password);
    if(enabled){
      section.append(code,button('Désactiver',async()=>{await request('/api/factor',{action:'disable',password:password.value,code:code.value});await factors()}));
    }else{
      const start=button('Configurer',async()=>{
        const {secret}=await request('/api/factor',{action:'start',password:password.value});
        section.replaceChildren(element('p','Ajoute cette clé dans ton application d’authentification, puis saisis son code à six chiffres.'),element('code',secret),password,code,button('Activer',async()=>{
          const {codes}=await request('/api/factor',{action:'confirm',password:password.value,code:code.value});
          section.replaceChildren(element('p','Conserve ces codes de récupération dans un endroit privé. Chaque code fonctionne une fois.'),element('pre',codes.join('\n')));
        }));
      });section.append(start);
    }
  }
  async function sessions(){
    open('Sessions du compte');
    const list=element('div');content.append(list);
    const result=await request('/api/sessions');
    if(!list.isConnected)return;
    for(const session of result.sessions){
      const row=element('p');
      row.append(element('strong',session.current?'Cet appareil':'Autre session'),element('small',' · Expire le '+new Date(session.expiresAt).toLocaleString()));
      if(!session.current)row.append(button('Révoquer',async()=>{await request('/api/sessions',{id:session.id},'DELETE');row.remove();feedback('Session fermée.')}));
      list.append(row);
    }
  }
  const cookie=name=>document.cookie.split('; ').find(x=>x.startsWith(name+'='))?.slice(name.length+1);
  function preference(key,value){document.cookie=key+'='+value+'; Path=/; Max-Age=31536000; SameSite=Strict'}
  function setWidth(raw){
    const value=Number(raw);
    if(Number.isFinite(value)&&value>=190&&value<=350)document.documentElement.style.setProperty('--nav-width',value+'px');
  }
  setWidth(cookie('orbit_nav'));document.body.classList.toggle('orbit-focus',cookie('orbit_focus')==='1');
  function accent(color){if(/^#[0-9a-f]{6}$/i.test(color))document.documentElement.style.setProperty('--accent',color)}
  accent(cookie('orbit_accent'));document.documentElement.classList.toggle('amoled',cookie('orbit_black')==='1');
  function setReadingSize(value){
    const size=Number(value)||14;
    document.documentElement.style.setProperty('--reading-size',Math.min(24,Math.max(12,size))+'px');
  }
  setReadingSize(cookie('orbit_reading_size'));
  document.body.classList.toggle('compact-messages',cookie('orbit_compact')==='1');
  by('openAppearance').onclick=()=>{
    open('Réglages');const choices=element('div');choices.className='theme-choices';
    for(const [label,key] of [['Sombre','dark'],['Clair','light'],['AMOLED','black']])choices.append(button(label,()=>{
      document.documentElement.dataset.theme=key==='light'?'light':'dark';document.documentElement.classList.toggle('amoled',key==='black');preference('orbit_black',key==='black'?'1':'0');preference('orbit_theme',key==='light'?'light':'dark');updateThemeButton();feedback('Thème appliqué.');
    }));
    const color=element('input'),label=element('label','Couleur d’accent');color.type='color';color.value=cookie('orbit_accent')||'#9282ff';color.oninput=()=>{accent(color.value);preference('orbit_accent',color.value)};label.append(color);
    const width=element('input'),sizing=element('label','Largeur de navigation');width.type='range';width.min=190;width.max=350;width.value=cookie('orbit_nav')||240;
    width.oninput=()=>{setWidth(width.value);preference('orbit_nav',width.value)};sizing.append(width);
    const font=element('input'),fontLabel=element('label','Taille du texte des messages');
    font.id='readingSize';font.type='range';font.min=12;font.max=24;font.value=cookie('orbit_reading_size')||14;
    const sizeValue=element('output',font.value+' px');fontLabel.append(font,sizeValue);
    font.oninput=()=>{setReadingSize(font.value);sizeValue.value=font.value+' px';preference('orbit_reading_size',font.value)};
    const compact=element('input'),compactLabel=element('label','Espacement compact');
    compact.id='compactMessages';compact.type='checkbox';compact.checked=document.body.classList.contains('compact-messages');
    compact.onchange=()=>{document.body.classList.toggle('compact-messages',compact.checked);preference('orbit_compact',compact.checked?'1':'0')};
    compactLabel.append(compact);
    const nav=element('nav'),panel=element('section');
    nav.className='settings-nav';nav.setAttribute('aria-label','Rubriques des réglages');panel.className='settings-panel';
    const sections={
      Apparence:[choices,label,sizing,fontLabel,compactLabel,button('Basculer le mode concentration',()=>{document.body.classList.toggle('orbit-focus');preference('orbit_focus',document.body.classList.contains('orbit-focus')?'1':'0');dialog.close()})],
      Compte:[button('Mon profil',()=>window.openMemberProfile(activeUser.username)),button('Sessions du compte',sessions),button('Double authentification',factors),button('Confidentialité et contacts',contacts)],
      Audio:[button('Configurer mes périphériques',()=>{dialog.close();by('callOptions').open=true;by('voiceInput').focus()})]
    };
    function section(name){
      panel.replaceChildren(...sections[name]);panel.setAttribute('aria-label',name);
      for(const item of nav.children)item.setAttribute('aria-pressed',String(item.textContent===name));
    }
    for(const name of Object.keys(sections))nav.append(button(name,()=>section(name)));
    content.append(nav,panel);section('Apparence');
  };
})();
