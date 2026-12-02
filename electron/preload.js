"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  openRepositoryFolder: repo => ipcRenderer.invoke("open-repository-folder", repo),
  showMenu: name => ipcRenderer.invoke("show-menu", name),
  onCommand: callback => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on("app-command", listener);
    return () => ipcRenderer.removeListener("app-command", listener);
  },
});
