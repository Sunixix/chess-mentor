const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("mentor", {
  list: () => ipcRenderer.invoke("library:list"),
  openFolder: (kind) => ipcRenderer.invoke("library:folder", kind),
  save: (kind, name, version) =>
    ipcRenderer.invoke("library:save", kind, name, version),
  contains: () => ipcRenderer.invoke("library:contains"),
  open: (kind, id, version) =>
    ipcRenderer.invoke("library:open", kind, id, version),
  onAction(callback) {
    ipcRenderer.on("board-action", (_, action, payload) =>
      callback(action, payload),
    );
  },
});
