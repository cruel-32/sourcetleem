"use strict";
const path = require("path");
const fs = require("fs");
const {spawn} = require("child_process");
const {app, BrowserWindow, ipcMain, dialog, Menu, shell, safeStorage} = require("electron");
const {autoUpdater} = require("electron-updater");
const {createApp} = require("../src/app");
const store = require("../src/store");
const RELEASES_URL = "https://github.com/cruel-32/sourcetleem/releases/latest";
app.setName("SourceTleem");
app.setAppUserModelId("dev.sourcetleem.app");
let server, win, appUrl, webApp;
const popupMenus = new Map();
function startServer() {
  return new Promise((resolve,reject) => {
    webApp = createApp();
    server = webApp.listen(4179,"127.0.0.1",()=>{
      appUrl = "http://127.0.0.1:" + server.address().port;
      resolve();
    });
    server.once("error",reject);
  });
}
function createWindow() {
  win = new BrowserWindow({width:1380,height:900,minWidth:940,minHeight:620,backgroundColor:"#ffffff",title:"SourceTleem",icon:path.join(__dirname,"icon.png"),titleBarStyle:"hidden",titleBarOverlay:{color:"#0747a6",symbolColor:"#ffffff",height:24},autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,"preload.js"),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  win.webContents.on("will-navigate",(event,url)=> {if(new URL(url).origin !== appUrl) event.preventDefault();});
  win.webContents.session.setPermissionRequestHandler((contents,permission,callback)=>callback(false));
  win.once("ready-to-show",()=>win.show());
  win.loadURL(appUrl);
  win.on("closed",()=>{win=null;});
}
function validateSender(event) {
  if(!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || new URL(event.senderFrame.url).origin !== appUrl) throw new Error("Invalid sender");
}
ipcMain.handle("pick-folder",async event=>{
  validateSender(event);
  const result = await dialog.showOpenDialog(win,{title:"저장소 폴더 선택",properties:["openDirectory","createDirectory"]});
  return result.canceled ? null : result.filePaths[0] || null;
});
ipcMain.handle("open-repository-folder",async(event,repo)=>{
  validateSender(event);
  if(typeof repo !== "string" || !webApp.locals.isRegisteredRepository(repo)) throw new Error("먼저 앱에서 저장소를 열어 주세요.");
  const error = await shell.openPath(repo);
  if(error) throw new Error(error);
});
ipcMain.handle("open-terminal",async(event,repo)=>{
  validateSender(event);
  if(typeof repo !== "string" || !webApp.locals.isRegisteredRepository(repo)) throw new Error("먼저 앱에서 저장소를 열어 주세요.");
  const gitBash = ["C:\\Program Files\\Git\\git-bash.exe","C:\\Program Files (x86)\\Git\\git-bash.exe"].find(p=>fs.existsSync(p));
  let child;
  if(gitBash){
    child = spawn(gitBash,[`--cd=${repo}`],{cwd:repo,detached:true,stdio:"ignore"});
  }else if(process.platform === "win32"){
    child = spawn("powershell.exe",["-NoExit"],{cwd:repo,detached:true,stdio:"ignore"});
  }else{
    child = spawn(process.env.SHELL || "/bin/sh",[],{cwd:repo,detached:true,stdio:"ignore"});
  }
  child.on("error",()=>{});
  child.unref();
  return {opened:true};
});
ipcMain.handle("open-external-url",async(event,rawUrl)=>{
  validateSender(event);
  if(typeof rawUrl !== "string") throw new Error("Invalid URL");
  const parsed = new URL(rawUrl);
  if(!["https:","http:"].includes(parsed.protocol)) throw new Error("Only HTTP(S) URLs are allowed");
  await shell.openExternal(parsed.toString());
});
ipcMain.handle("show-menu",(event,name)=>{
  validateSender(event);
  if(!popupMenus.has(name)) throw new Error("Unknown menu");
  popupMenus.get(name).popup({window:win});
});
function sendUpdateStatus(payload){
  if(win && !win.isDestroyed()) win.webContents.send("update-status", payload);
}
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.on("checking-for-update",()=>sendUpdateStatus({state:"checking",currentVersion:app.getVersion()}));
autoUpdater.on("update-available",info=>sendUpdateStatus({state:"available",currentVersion:app.getVersion(),version:info.version,releaseNotes:typeof info.releaseNotes==="string"?info.releaseNotes:"",releasesUrl:RELEASES_URL}));
autoUpdater.on("update-not-available",()=>sendUpdateStatus({state:"up-to-date",currentVersion:app.getVersion()}));
autoUpdater.on("download-progress",p=>sendUpdateStatus({state:"downloading",percent:Math.round(p.percent||0),transferred:p.transferred||0,total:p.total||0}));
autoUpdater.on("update-downloaded",info=>sendUpdateStatus({state:"downloaded",version:info.version}));
autoUpdater.on("error",err=>sendUpdateStatus({state:"error",message:err?.message||String(err),releasesUrl:RELEASES_URL}));

ipcMain.handle("check-for-updates",async event=>{
  validateSender(event);
  if(!app.isPackaged){
    const payload = {state:"dev-mode",currentVersion:app.getVersion(),releasesUrl:RELEASES_URL,message:"개발/비설치 실행 모드에서는 자동 업데이트가 비활성화됩니다. GitHub Releases에서 설치 파일(Setup.exe)로 설치한 앱에서 자동 업데이트가 동작합니다."};
    sendUpdateStatus(payload);
    return payload;
  }
  const result = await autoUpdater.checkForUpdates();
  return {state:"checked",currentVersion:app.getVersion(),version:result?.updateInfo?.version||app.getVersion()};
});
ipcMain.handle("download-update",async event=>{
  validateSender(event);
  if(!app.isPackaged) throw new Error("설치 버전에서만 자동 다운로드를 지원합니다.");
  await autoUpdater.downloadUpdate();
  return {started:true};
});
ipcMain.handle("install-update",async event=>{
  validateSender(event);
  if(!app.isPackaged) throw new Error("설치 버전에서만 자동 설치를 지원합니다.");
  setImmediate(()=>autoUpdater.quitAndInstall(false,true));
  return {installing:true};
});
function command(label, name, accelerator) {
  return {label, ...(accelerator ? {accelerator} : {}), click:()=>win?.webContents.send("app-command",name)};
}
if(!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance",()=>{if(win){if(win.isMinimized()) win.restore();win.focus();}});
  app.whenReady().then(async()=>{
    const menuTemplate = [
      {label:"파일(&F)",submenu:[command("열기…","open","CmdOrCtrl+O"),command("복제…","clone"),command("새 저장소…","init"),{type:"separator"},{role:"quit",label:"종료"}]},
      {label:"편집",submenu:[{role:"undo"},{role:"redo"},{type:"separator"},{role:"cut"},{role:"copy"},{role:"paste"},{role:"selectAll"}]},
      {label:"보기(&V)",submenu:[command("파일 상태","status","CmdOrCtrl+1"),command("History","history","CmdOrCtrl+2"),command("Search","search","CmdOrCtrl+3"),{type:"separator"},command("새로 고침","refresh","F5"),{label:"화면 다시 불러오기",role:"reload"},{type:"separator"},{role:"resetZoom"},{role:"zoomIn"},{role:"zoomOut"},{role:"togglefullscreen"}]},
      {label:"저장소(&R)",submenu:[command("Pull…","pull"),command("Push…","push"),command("패치…","fetch"),{type:"separator"},command("Pull Request 만들기…","pr"),command("저장소 설정…","settings")]},
      {label:"액션(&A)",submenu:[command("커밋","commit"),command("브랜치…","branch"),command("병합…","merge"),command("Git Flow…","gitflow"),command("스태시…","stash"),command("태그…","tag"),{type:"separator"},command("패치 만들기 / 적용…","patch"),command("터미널 열기","terminal"),command("사용자 지정 액션…","custom-actions")]},
      {label:"도구",submenu:[command("옵션 (전역 설정)…","options"),command("사용자 지정 액션…","custom-actions"),command("호스팅 계정…","hosting"),command("SSH 키 관리…","ssh-keys"),{type:"separator"},command("저장소 설정…","settings")]},
      {label:"도움말",submenu:[command("업데이트 확인…","check-update"),{type:"separator"},{label:"이 앱 정보",click:()=>dialog.showMessageBox(win,{type:"info",title:"SourceTleem",message:"SourceTree 패러디 · 소스틀림",detail:"Atlassian의 공식 SourceTree 앱이 아닙니다. 구현 범위와 검증 결과는 프로젝트 문서를 참고하세요."})}]}
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));
    ['file','edit','view','repository','actions','tools','help'].forEach((name,index)=>popupMenus.set(name,Menu.buildFromTemplate(menuTemplate[index].submenu)));
    if(safeStorage?.isEncryptionAvailable?.()){
      store.setSecretCodec({
        encrypt: plain => safeStorage.encryptString(plain).toString("base64"),
        decrypt: b64 => safeStorage.decryptString(Buffer.from(b64,"base64"))
      });
    }
    await startServer();createWindow();
    if(app.isPackaged){
      setTimeout(()=>{ autoUpdater.checkForUpdates().catch(()=>{}); }, 5000);
    }
    app.on("activate",()=>{if(!win)createWindow();});
  }).catch(error=>{dialog.showErrorBox("앱 시작 실패",error.message);app.quit();});
  app.on("window-all-closed",()=>{if(process.platform!=="darwin")app.quit();});
  app.on("before-quit",()=>{if(server)server.close();});
}

