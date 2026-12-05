const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {checkUpdates}=require('./updates.cjs');
const {chooseDisplay}=require('./display-picker.cjs');
const { app, BrowserWindow, dialog, utilityProcess, desktopCapturer, shell } = require('electron');

if (!app.isPackaged) {
  const devUserData = path.join(__dirname, '..', '.cache', 'user-data');
  fs.mkdirSync(devUserData, { recursive: true });
  app.setPath('userData', devUserData);
}

let mainWindow;
let service;
let stopping = false;
let readyToQuit = false;
let serviceReady = false;
let startupTimer;
let allowedOrigin;
let logPath;
const lanMode = process.argv.includes('--host-lan') || app.commandLine.hasSwitch('host-lan');

function log(message, error) {
  const detail = error?.stack || error?.message || (error ? String(error) : '');
  const line = `${new Date().toISOString()} ${message}${detail ? `\n${detail}` : ''}\n`;
  try { if (logPath) fs.appendFileSync(logPath, line); } catch {}
  console.log(line.trimEnd());
}

logPath = path.join(os.tmpdir(), `orbit-launch-${process.pid}.log`);

function showFailure(message, error) {
  log(message, error);
  dialog.showErrorBox('Orbit — erreur au démarrage', `${message}${error ? `\n\n${error.message || error}` : ''}\n\nJournal : ${logPath || 'indisponible'}`);
}

function showLoading() {
  mainWindow = new BrowserWindow({
    width: 1280, height: 800, minWidth: 820, minHeight: 560,
    autoHideMenuBar: true, backgroundColor: '#111218', title: 'Orbit',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
    log(`Fenêtre: échec de chargement ${code} ${description} (${url})`);
  });
  const contents=mainWindow.webContents;
  let externalPrompt=false;
  contents.setWindowOpenHandler(({url})=>{
    if(!externalPrompt&&allowedOrigin&&new URL(contents.getURL()).origin===allowedOrigin){
      let link;
      try{link=new URL(url)}catch{return {action:'deny'}}
      if(['https:','http:'].includes(link.protocol)&&!link.username&&!link.password){
        externalPrompt=true;
        dialog.showMessageBox(mainWindow,{type:'question',title:'Lien externe',message:'Ouvrir '+link.host+' dans le navigateur ?',detail:link.href,buttons:['Annuler','Ouvrir'],cancelId:0,defaultId:0})
          .then(({response})=>{if(response===1)return shell.openExternal(link.href)})
          .catch(error=>log('Lien externe indisponible',error)).finally(()=>{externalPrompt=false});
      }
    }
    return {action:'deny'};
  });
  const html = '<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#111218;color:#e8e8ef;font:16px sans-serif;display:grid;place-items:center;height:100vh}main{text-align:center}i{display:block;width:24px;height:24px;margin:18px auto;border:3px solid #3b3d4a;border-top-color:#7c6cff;border-radius:50%;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}</style><main><h1>Orbit</h1><p>Démarrage sécurisé…</p><i></i></main>';
  mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  log('Fenêtre de démarrage créée.');
}

function showChat(url) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    allowedOrigin = new URL(url).origin;
    mainWindow.webContents.on('will-navigate', (event, destination) => {
      try { if (new URL(destination).origin !== allowedOrigin) event.preventDefault(); }
      catch { event.preventDefault(); }
    });
    const contents=mainWindow.webContents;
    require('./permissions.cjs').configurePermissions(contents,allowedOrigin);
    contents.session.setDisplayMediaRequestHandler(async(request,complete)=>{
      const trusted=()=>!contents.isDestroyed()&&request.frame===contents.mainFrame&&new URL(contents.getURL()).origin===allowedOrigin;
      try{
        if(!request.userGesture||!request.videoRequested||!trusted())return complete({});
        const sources=await desktopCapturer.getSources({types:['window','screen'],thumbnailSize:{width:0,height:0}});
        const source=await chooseDisplay(sources,options=>dialog.showMessageBox(mainWindow,options));
        if(!source||!trusted())return complete({});
        let audio;
        if(process.platform==='win32'&&request.audioRequested){
          const answer=await dialog.showMessageBox(mainWindow,{type:'question',title:'Son du système',message:'Partager également le son de toutes les applications de ce PC ?',buttons:['Image uniquement','Partager le son'],defaultId:0,cancelId:0});
          if(answer.response===1)audio='loopback';
        }
        complete(trusted()?{video:source,...(audio?{audio}:{})}:{});
      }catch(error){log('Partage indisponible',error);complete({})}
    });
    log(`Service prêt: ${url}`);
    mainWindow.loadURL(url).catch(error => showFailure('La fenêtre Orbit n’a pas pu ouvrir le chat.', error));
    if (lanMode) {
      const addresses = Object.values(os.networkInterfaces()).flatMap(items => items || [])
        .filter(item => item.family === 'IPv4' && !item.internal)
        .map(item => `http://${item.address}:3210`);
      const unique = [...new Set(addresses)];
      dialog.showMessageBox(mainWindow, {
        type: 'info', title: 'Orbit — hôte du réseau local', buttons: ['OK'],
        message: 'Les autres appareils connectés au même réseau peuvent rejoindre Orbit.',
        detail: `${unique.length ? unique.join('\n') : 'Aucune adresse réseau détectée.'}\n\nGarde Orbit ouvert sur ce PC. Les données restent sur ce PC. Le mode HTTP n’est pas chiffré : utilise uniquement un réseau Wi‑Fi de confiance. N’ouvre pas ce port sur Internet.`
      });
    }
  } catch (error) {
    showFailure('Le service a envoyé une adresse invalide.', error);
  }
}

function startService() {
  const serverPath = app.isPackaged
    ? path.join(process.resourcesPath, 'app', 'server.mjs')
    : path.join(__dirname, '..', 'server.mjs');
  log(`Lancement du service: ${serverPath}`);
  if (!fs.existsSync(serverPath)) throw new Error(`Fichier du service introuvable: ${serverPath}`);
  service = utilityProcess.fork(serverPath, [], {
    cwd: path.dirname(serverPath), serviceName: 'Orbit local chat service', stdio: 'pipe',
    env: { ...process.env, HOST: lanMode ? '0.0.0.0' : '127.0.0.1', PORT: lanMode ? '3210' : '0', LAN_MODE: lanMode ? '1' : '0', APP_DATA_DIR: app.getPath('userData'), NODE_ENV: 'development' }
  });
  service.on('message', message => {
    // utilityProcess emits the deserialized message itself. Accept a MessageEvent
    // wrapper too, so both shapes are handled across Electron versions.
    const data = message && typeof message === 'object' && 'data' in message ? message.data : message;
    log(`Message du service: ${JSON.stringify(data)}`);
    if (data?.type === 'ready') {
      serviceReady = true;
      clearTimeout(startupTimer);
      showChat(data.url);
    }
  });
  service.stdout?.on('data', chunk => log(`[service stdout] ${chunk.toString().trimEnd()}`));
  service.stderr?.on('data', chunk => log(`[service stderr] ${chunk.toString().trimEnd()}`));
  service.on('error', error => showFailure('Le service local n’a pas pu démarrer.', error));
  service.on('exit', code => {
    clearTimeout(startupTimer);
    log(`Le service local s’est arrêté (code ${code}).`);
    service = undefined;
    if (stopping) { readyToQuit = true; app.quit(); return; }
    if (!readyToQuit) dialog.showErrorBox('Orbit', `Le service local s’est arrêté (code ${code}).\n\nJournal : ${logPath}`);
  });
  startupTimer = setTimeout(() => {
    if (serviceReady || stopping) return;
    const error = new Error('Aucun signal de disponibilité reçu après 15 secondes.');
    showFailure('Le service local ne répond pas. Consulte le journal de démarrage.', error);
  }, 15_000);
  startupTimer.unref();
}

process.on('uncaughtException', error => showFailure('Erreur inattendue dans Orbit.', error));
process.on('unhandledRejection', error => showFailure('Erreur inattendue dans Orbit.', error));

app.whenReady().then(() => {
  try {
    logPath = path.join(app.getPath('userData'), 'orbit-launch.log');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
  } catch (error) {
    logPath = path.join(os.tmpdir(), `orbit-launch-${process.pid}.log`);
    log('Could not initialize the Orbit user-data log path.', error);
  }
  log(`Démarrage. Electron=${process.versions.electron}; Node=${process.versions.node}; packaged=${app.isPackaged}; lanMode=${lanMode}`);
  app.setAppUserModelId('com.orbit.chat');
  log('Création de la fenêtre de démarrage.');
  showLoading();
  log('Démarrage du service Node local.');
  startService();
  if(app.isPackaged)checkUpdates({app,dialog,shell,window:mainWindow}).catch(error=>log('Mise à jour indisponible',error));
}).catch(error => showFailure('Orbit n’a pas réussi à démarrer.', error));

app.on('window-all-closed', () => app.quit());
app.on('before-quit', event => {
  if (!service || readyToQuit) return;
  event.preventDefault();
  if (!stopping) {
    stopping = true;
    service.postMessage({ type: 'shutdown' });
    setTimeout(() => service?.kill(), 2500).unref();
  }
});
