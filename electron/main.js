"use strict";
const path = require("path");
const {app, BrowserWindow, ipcMain, dialog, Menu} = require("electron");
const {createApp} = require("../src/app");
let server, win, appUrl;
function startServer() {
  return new Promise((resolve,reject) => {
    server = createApp().listen(4179,"127.0.0.1",()=>{
      appUrl = "http://127.0.0.1:" + server.address().port;
      resolve();
    });
    server.once("error",reject);
  });
}
function createWindow() {
  win = new BrowserWindow({width:1380,height:900,minWidth:940,minHeight:620,backgroundColor:"#ffffff",title:"SourceTree Node",webPreferences:{preload:path.join(__dirname,"preload.js"),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  win.webContents.on("will-navigate",(event,url)=> {if(new URL(url).origin !== appUrl) event.preventDefault();});
  win.webContents.session.setPermissionRequestHandler((contents,permission,callback)=>callback(false));
  win.once("ready-to-show",()=>win.show());
  win.loadURL(appUrl);
  win.on("closed",()=>{win=null;});
}
ipcMain.handle("pick-folder",async event=>{
  if(!win || event.sender !== win.webContents || new URL(event.senderFrame.url).origin !== appUrl) throw new Error("Invalid sender");
  const result = await dialog.showOpenDialog(win,{title:"저장소 폴더 선택",properties:["openDirectory","createDirectory"]});
  return result.canceled ? null : result.filePaths[0] || null;
});
if(!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance",()=>{if(win){if(win.isMinimized()) win.restore();win.focus();}});
  app.whenReady().then(async()=>{
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {label:"파일",submenu:[{label:"새로고침",role:"reload"},{type:"separator"},{role:"quit",label:"종료"}]},
      {label:"편집",submenu:[{role:"undo"},{role:"redo"},{type:"separator"},{role:"cut"},{role:"copy"},{role:"paste"},{role:"selectAll"}]},
      {label:"보기",submenu:[{role:"resetZoom"},{role:"zoomIn"},{role:"zoomOut"},{role:"togglefullscreen"}]},
      {label:"도움말",submenu:[{label:"이 앱 정보",click:()=>dialog.showMessageBox(win,{type:"info",title:"SourceTree Node",message:"SourceTree 동작을 참고한 독립 Node.js 구현",detail:"Atlassian의 공식 SourceTree 앱이 아닙니다. 구현 범위와 검증 결과는 프로젝트 문서를 참고하세요."})}]}
    ]));
    await startServer();createWindow();
    app.on("activate",()=>{if(!win)createWindow();});
  }).catch(error=>{dialog.showErrorBox("앱 시작 실패",error.message);app.quit();});
  app.on("window-all-closed",()=>{if(process.platform!=="darwin")app.quit();});
  app.on("before-quit",()=>{if(server)server.close();});
}

