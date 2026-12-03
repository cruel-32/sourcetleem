"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  openRepositoryFolder: repo => ipcRenderer.invoke("open-repository-folder", repo),
  openTerminal: repo => ipcRenderer.invoke("open-terminal", repo),
  openExternalUrl: url => ipcRenderer.invoke("open-external-url", url),
  showMenu: name => ipcRenderer.invoke("show-menu", name),
  onCommand: callback => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on("app-command", listener);
    return () => ipcRenderer.removeListener("app-command", listener);
  },
});
