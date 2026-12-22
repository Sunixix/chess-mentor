const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("mentor", {
  onAction(callback) {
    ipcRenderer.on("board-action", (_, action, payload) =>
      callback(action, payload),
    );
  },
});
