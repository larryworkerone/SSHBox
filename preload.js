'use strict';

const { contextBridge, ipcRenderer } = require('electron');

let nextSshEventSubscriptionId = 1;
const sshEventSubscriptions = new Map();

contextBridge.exposeInMainWorld('sshbox', {
  listConnections: () => ipcRenderer.invoke('conn:list'),
  saveConnection: (conn) => ipcRenderer.invoke('conn:save', conn),
  deleteConnection: (id) => ipcRenderer.invoke('conn:delete', id),
  showConnectionMenu: (id) => ipcRenderer.invoke('conn:contextMenu', id),
  onConnectionAction: (handler) => ipcRenderer.on('conn:action', (_event, payload) => handler(payload)),
  pickKey: () => ipcRenderer.invoke('dialog:pickKey'),
  connect: (params) => ipcRenderer.invoke('ssh:connect', params),
  testConnection: (params) => ipcRenderer.invoke('ssh:test', params),
  disconnect: (sessionId) => ipcRenderer.send('ssh:disconnect', sessionId),
  sendData: (sessionId, data) => ipcRenderer.send('ssh:data', { sessionId, data }),
  resize: (sessionId, cols, rows) => ipcRenderer.send('ssh:resize', { sessionId, cols, rows }),
  onEvent: (cb) => {
    const listener = (_e, ev) => cb(ev);
    const subscriptionId = nextSshEventSubscriptionId++;
    sshEventSubscriptions.set(subscriptionId, listener);
    ipcRenderer.on('ssh:event', listener);
    return subscriptionId;
  },
  offEvent: (subscriptionId) => {
    const listener = sshEventSubscriptions.get(subscriptionId);
    if (!listener) return;
    ipcRenderer.removeListener('ssh:event', listener);
    sshEventSubscriptions.delete(subscriptionId);
  },
  copyText: (text) => ipcRenderer.invoke('app:copy', text),
  listForwards: () => ipcRenderer.invoke('forward:list'),
  saveForward: (fwd) => ipcRenderer.invoke('forward:save', fwd),
  deleteForward: (id) => ipcRenderer.invoke('forward:delete', id),
  toggleForward: (id, enabled) => ipcRenderer.invoke('forward:toggle', { id, enabled }),
  listKeys: () => ipcRenderer.invoke('key:list'),
  importKey: () => ipcRenderer.invoke('key:import'),
  deleteKey: (id) => ipcRenderer.invoke('key:delete', id),
});