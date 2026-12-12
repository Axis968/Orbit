import {chromium,expect} from '@playwright/test';
import {randomBytes} from 'node:crypto';
export async function verifyBrowser(base,archiveInvite) {
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
 const contexts=[];
 try{
  async function register(username){
   const context=await browser.newContext({permissions:['microphone','camera']});contexts.push(context);
   const p=await context.newPage();await p.goto(base);
   await p.getByRole('button',{name:'Créer un compte'}).click();
   await p.getByLabel('Pseudonyme').fill(username);await p.getByLabel('Mot de passe').fill(randomBytes(18).toString('hex'));
   await p.getByRole('button',{name:'Créer mon compte'}).click();await expect(p.getByText(username,{exact:true})).toBeVisible();
   return p;
  }
  const a=await register('ui_alice'),b=await register('ui_bruno');
  await a.getByRole('button',{name:'Créer un salon'}).click();
  await a.getByLabel('Nom du salon').fill('Lecture');await a.getByRole('button',{name:'Valider'}).click();
  await a.getByRole('button',{name:'Inviter',exact:true}).click();
  const code=await a.getByLabel(/Invitation à usage unique/).inputValue();
  await b.getByRole('button',{name:'Rejoindre'}).click();await b.getByLabel(/Code d.invitation/).fill(code);
  await b.getByRole('button',{name:'Valider'}).click();await expect(b.getByRole('status')).toHaveText('En direct');
  await a.getByLabel('Message',{exact:true}).fill('Orbit fonctionne');await a.getByRole('button',{name:'Envoyer'}).click();
  await expect(b.locator('article p')).toHaveText('Orbit fonctionne');
  await b.setViewportSize({width:390,height:700});
  await expect(b.getByLabel('Message',{exact:true})).toBeInViewport();
  await contexts[1].setOffline(true);await a.getByLabel('Message',{exact:true}).fill('Pendant la coupure');
  await a.getByRole('button',{name:'Envoyer'}).click();await contexts[1].setOffline(false);
  await expect(b.locator('article p').last()).toHaveText('Pendant la coupure',{timeout:30000});
  expect(await b.locator('article').count()).toBe(2);
  await b.getByRole('button',{name:'Enregistrer dans les favoris'}).first().click();
  await expect(b.locator('article button').first()).toHaveText('✓');
  await b.getByRole('button',{name:'Favoris',exact:true}).click();
  await expect(b.getByRole('dialog').locator('li p')).toHaveText('Orbit fonctionne');
  await b.getByRole('button',{name:'Retirer des favoris'}).click();await expect(b.getByText('Aucun favori enregistré.')).toBeVisible();
  // Reopen before the browser delivers the previous dialog's queued close event.
  await b.getByRole('button',{name:'Fermer',exact:true}).evaluate(button=>{
   button.click();window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}));
  });
  await b.getByLabel('Texte à rechercher').fill('coupure');await b.getByRole('button',{name:'Lancer la recherche'}).click();
  await expect(b.getByRole('dialog').locator('li p')).toHaveText('Pendant la coupure');await b.keyboard.press('Escape');
  await a.getByRole('button',{name:'Rejoindre le vocal'}).click();
  await expect(a.getByText('Salon vocal rejoint')).toBeVisible();
  await b.getByRole('button',{name:'Rejoindre le vocal'}).click();
  await expect(b.locator('figcaption')).toHaveText('ui_alice · Connecté',{timeout:15000});
  await a.getByRole('button',{name:'Activer la caméra'}).click();
  await expect.poll(()=>b.locator('video').evaluate(v=>v.getVideoPlaybackQuality().totalVideoFrames),{timeout:10000}).toBeGreaterThan(2);
  const samples=()=>b.locator('video').evaluate(async v=>{
   const ctx=new AudioContext(), meter=ctx.createAnalyser();
   try {
    ctx.createMediaStreamSource(new MediaStream(v.srcObject.getAudioTracks())).connect(meter);
    await ctx.resume();const values=new Float32Array(meter.fftSize);let max=0;
    for(let i=0;i<15;i++){await new Promise(r=>setTimeout(r,40));meter.getFloatTimeDomainData(values);for(const n of values)max=Math.max(max,Math.abs(n));}
    return max;
   }finally{await ctx.close();}
  });
  await expect.poll(samples,{timeout:10000}).toBeGreaterThan(.001);
  await a.getByRole('button',{name:'Couper le micro'}).click();
  await expect.poll(samples,{timeout:10000}).toBeLessThan(.001);
  const c=await register('ui_camille');
  await a.getByRole('button',{name:'Inviter',exact:true}).click();
  await expect(a.getByLabel(/Invitation à usage unique/)).not.toHaveValue(code);
  await c.getByRole('button',{name:'Rejoindre',exact:true}).click();
  await c.getByLabel(/Code d.invitation/).fill(await a.getByLabel(/Invitation à usage unique/).inputValue());
  await c.getByRole('button',{name:'Valider'}).click();
  await c.getByRole('button',{name:'Rejoindre le vocal'}).click();
  for(const participant of [a,b,c]){
   await expect(participant.locator('figcaption').filter({hasText:' · Connecté'})).toHaveCount(2,{timeout:20000});
  }
  const incoming=c.getByLabel('Appel avec ui_alice');
  await expect.poll(()=>incoming.evaluate(v=>v.getVideoPlaybackQuality().totalVideoFrames),{timeout:10000}).toBeGreaterThan(2);
  await b.getByRole('button',{name:'Activer la caméra'}).click();
  const secondIncoming=c.getByLabel('Appel avec ui_bruno');
  await expect.poll(()=>secondIncoming.evaluate(v=>v.getVideoPlaybackQuality().totalVideoFrames),{timeout:10000}).toBeGreaterThan(2);
  await c.getByRole('button',{name:'Raccrocher'}).click();
  await expect(b.locator('figcaption')).toHaveText('ui_alice · Connecté');
  console.log('PASS three authenticated WebRTC peers, simultaneous video decoding and group departure.');
  await a.getByRole('button',{name:'Raccrocher'}).click();
  await expect(b.locator('figcaption')).toHaveCount(0);
  if(archiveInvite){
   await a.getByRole('button',{name:'Rejoindre',exact:true}).click();
   await a.getByLabel(/Code d.invitation/).fill(archiveInvite);await a.getByRole('button',{name:'Valider'}).click();
   await expect(a.locator('article p').last()).toHaveText('Archive 100000');
   expect(await a.locator('article').count()).toBeLessThan(40);
   await a.getByRole('button',{name:'Messages précédents'}).click();
   await expect(a.locator('article p').first()).toHaveText('Archive 99801');
   await a.getByRole('button',{name:'Retour au direct'}).click();
   await expect(a.locator('article p').last()).toHaveText('Archive 100000');
   console.log('PASS 100,000 persisted messages: bounded DOM, prior page, return to live.');
  }
  console.log('PASS authenticated WebRTC audio samples, mute, decoded video frames and disconnect (Chromium test devices).');
  console.log('PASS two independent browser contexts, invitation, delivery, mobile layout and offline catch-up.');
 }finally{await browser.close();}
}
