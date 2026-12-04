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
  win = new BrowserWindow({width:1080,height:700,minWidth:840,minHeight:540,backgroundColor:"#ffffff",title:"SourceTleem",icon:path.join(__dirname,"icon.png"),titleBarStyle:"hidden",titleBarOverlay:{color:"#0747a6",symbolColor:"#ffffff",height:24},autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,"preload.js"),contextIsolation:true,nodeIntegration:false,sandbox:true}});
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
const os = require("os");
const PORTABLE_EXE = process.env.PORTABLE_EXECUTABLE_FILE || "";
let portableUpdateInfo = null;
let portableDownloadPath = "";

function compareSemver(a, b){
  const pa = String(a||"").replace(/^v/,"").split(".").map(n=>parseInt(n,10)||0);
  const pb = String(b||"").replace(/^v/,"").split(".").map(n=>parseInt(n,10)||0);
  for(let i=0;i<3;i++){ if((pa[i]||0)!==(pb[i]||0)) return (pa[i]||0)-(pb[i]||0); }
  return 0;
}

async function checkPortableUpdate(){
  const currentVersion = app.getVersion();
  sendUpdateStatus({state:"checking",currentVersion,portable:true});
  const res = await fetch("https://api.github.com/repos/cruel-32/sourcetleem/releases/latest",{headers:{Accept:"application/vnd.github+json","User-Agent":`SourceTleem/${currentVersion}`},signal:AbortSignal.timeout(15000)});
  if(!res.ok) throw new Error(`GitHub Releases 응답 오류 (${res.status})`);
  const data = await res.json();
  const latestVersion = String(data.tag_name||"").replace(/^v/,"").trim();
  const asset = (data.assets||[]).find(a=>/portable.*\.exe$/i.test(a.name));
  if(latestVersion && compareSemver(latestVersion, currentVersion) > 0 && asset?.browser_download_url){
    portableUpdateInfo = {version:latestVersion,downloadUrl:asset.browser_download_url,size:asset.size||0};
    const payload = {state:"available",currentVersion,version:latestVersion,portable:true,releasesUrl:RELEASES_URL};
    sendUpdateStatus(payload);
    return payload;
  }
  const payload = {state:"up-to-date",currentVersion,portable:true};
  sendUpdateStatus(payload);
  return payload;
}

async function downloadPortableUpdate(){
  if(!portableUpdateInfo?.downloadUrl) throw new Error("다운로드할 포터블 업데이트 정보가 없습니다.");
  const target = PORTABLE_EXE + ".new";
  const res = await fetch(portableUpdateInfo.downloadUrl,{headers:{"User-Agent":`SourceTleem/${app.getVersion()}`},redirect:"follow"});
  if(!res.ok || !res.body) throw new Error(`포터블 업데이트 다운로드 실패 (${res.status})`);
  const total = Number(res.headers.get("content-length") || portableUpdateInfo.size || 0);
  let transferred = 0;
  const writer = fs.createWriteStream(target);
  const reader = res.body.getReader();
  try {
    while(true){
      const {done, value} = await reader.read();
      if(done) break;
      transferred += value.length;
      writer.write(Buffer.from(value));
      const percent = total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 0;
      sendUpdateStatus({state:"downloading",percent,transferred,total,portable:true});
    }
    await new Promise((resolve, reject)=>{ writer.end(); writer.on("finish", resolve); writer.on("error", reject); });
  } catch (err) {
    writer.destroy();
    try { fs.unlinkSync(target); } catch {}
    throw err;
  }
  portableDownloadPath = target;
  sendUpdateStatus({state:"downloaded",version:portableUpdateInfo.version,portable:true});
  return {started:true,portable:true};
}

function installPortableUpdate(){
  if(!PORTABLE_EXE || !portableDownloadPath || !fs.existsSync(portableDownloadPath)) {
    throw new Error("다운로드된 포터블 업데이트 파일을 찾을 수 없습니다.");
  }
  const scriptPath = path.join(os.tmpdir(), `sourcetleem-portable-update-${process.pid}.ps1`);
  const esc = s => String(s).replace(/'/g, "''");
  const ps = [
    `$pidToWait = ${process.pid}`,
    `for ($i = 0; $i -lt 60; $i++) { if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 300 }`,
    `Start-Sleep -Milliseconds 500`,
    `$dst = '${esc(PORTABLE_EXE)}'`,
    `$src = '${esc(portableDownloadPath)}'`,
    `for ($i = 0; $i -lt 20; $i++) { try { Move-Item -LiteralPath $src -Destination $dst -Force; break } catch { Start-Sleep -Milliseconds 400 } }`,
    `Start-Process -FilePath $dst`,
    `Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue`
  ].join("\r\n");
  fs.writeFileSync(scriptPath, ps, "utf8");
  const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", scriptPath], {detached:true,stdio:"ignore",windowsHide:true});
  child.unref();
  setImmediate(()=>app.quit());
  return {installing:true,portable:true};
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
  if(PORTABLE_EXE){
    try { return await checkPortableUpdate(); }
    catch(err){ sendUpdateStatus({state:"error",message:err?.message||String(err),releasesUrl:RELEASES_URL,portable:true}); throw err; }
  }
  if(!app.isPackaged){
    const payload = {state:"dev-mode",currentVersion:app.getVersion(),releasesUrl:RELEASES_URL,message:"개발 실행 모드에서는 자동 업데이트가 비활성화됩니다. GitHub Releases에서 배포된 설치 파일(Setup.exe) 또는 포터블(Portable.exe)에서 자동 업데이트가 동작합니다."};
    sendUpdateStatus(payload);
    return payload;
  }
  const result = await autoUpdater.checkForUpdates();
  return {state:"checked",currentVersion:app.getVersion(),version:result?.updateInfo?.version||app.getVersion()};
});
ipcMain.handle("download-update",async event=>{
  validateSender(event);
  if(PORTABLE_EXE) return downloadPortableUpdate();
  if(!app.isPackaged) throw new Error("배포 버전에서만 자동 다운로드를 지원합니다.");
  await autoUpdater.downloadUpdate();
  return {started:true};
});
ipcMain.handle("install-update",async event=>{
  validateSender(event);
  if(PORTABLE_EXE) return installPortableUpdate();
  if(!app.isPackaged) throw new Error("배포 버전에서만 자동 설치를 지원합니다.");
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
      {label:"액션(&A)",submenu:[command("커밋","commit"),command("마지막 커밋 취소 (Undo Last Commit)","undo-last-commit"),command("브랜치…","branch"),command("병합…","merge"),command("Git Flow…","gitflow"),command("스태시…","stash"),command("태그…","tag"),{type:"separator"},command("패치 만들기 / 적용…","patch"),command("터미널 열기","terminal"),command("사용자 지정 액션…","custom-actions")]},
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
    if(PORTABLE_EXE){
      setTimeout(()=>{ checkPortableUpdate().catch(()=>{}); }, 5000);
    }else if(app.isPackaged){
      setTimeout(()=>{ autoUpdater.checkForUpdates().catch(()=>{}); }, 5000);
    }
    app.on("activate",()=>{if(!win)createWindow();});
  }).catch(error=>{dialog.showErrorBox("앱 시작 실패",error.message);app.quit();});
  app.on("window-all-closed",()=>{if(process.platform!=="darwin")app.quit();});
  app.on("before-quit",()=>{if(server)server.close();});
}

