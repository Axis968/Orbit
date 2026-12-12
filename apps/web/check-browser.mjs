import {chromium,expect} from '@playwright/test';
import {randomBytes} from 'node:crypto';
export async function verifyBrowser(base) {
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
 const contexts=[];
 try{
  async function register(username){
   const context=await browser.newContext();contexts.push(context);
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
  console.log('PASS two independent browser contexts, invitation, delivery, mobile layout and offline catch-up.');
 }finally{await browser.close();}
}
