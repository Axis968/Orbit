import {chromium,expect} from '@playwright/test';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {join} from 'node:path';

export async function verifyDesktop(exe,scratch,password){
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(r=>probe.close(r));
  const child=spawn(exe,[],{windowsHide:true,stdio:'ignore',env:{...process.env,
    WEBVIEW2_USER_DATA_FOLDER:join(scratch,'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port='+port}});
  const exited=once(child,'exit');let browser;
  try{
    await expect.poll(async()=>{try{return (await fetch('http://127.0.0.1:'+port+'/json/version')).ok;}catch{return false;}},{timeout:20000}).toBe(true);
    browser=await chromium.connectOverCDP('http://127.0.0.1:'+port);
    const context=browser.contexts()[0];
    await expect.poll(()=>context.pages().length,{timeout:10000}).toBeGreaterThan(0);
    const page=context.pages()[0];await page.getByLabel('Pseudonyme').fill('alice');
    await page.getByLabel('Mot de passe').fill(password);await page.getByRole('button',{name:'Continuer'}).click();
    await expect(page.getByRole('heading',{name:'Studio'})).toBeVisible();
    await expect(page.locator('article p')).toHaveText('Bonjour');
    console.log('PASS installed Windows WebView2 application: launch, login, room history.');
  }finally{if(browser)await browser.close();if(child.exitCode===null)child.kill();await exited;}
}

