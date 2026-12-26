'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('qq', {
  minimize: () => ipcRenderer.invoke('win:minimize'),
  close: () => ipcRenderer.invoke('win:close'),
  quitApp: () => ipcRenderer.invoke('win:quit'),
  loggedIn: () => ipcRenderer.invoke('win:panel'),
  panelSize: () => ipcRenderer.invoke('win:panel'),
  chatSize: () => ipcRenderer.invoke('win:chat'),
  info: () => ipcRenderer.invoke('app:info'),
  saveHistory: (h) => ipcRenderer.invoke('history:save', h),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  agentReply: (payload) => ipcRenderer.invoke('agent:reply', payload),
  openPrivate: (agentId, meName) => ipcRenderer.invoke('private:open', { agentId, meName }),
  privateHistory: (agentId) => ipcRenderer.invoke('private:history', agentId),
  privateSave: (agentId, messages) => ipcRenderer.invoke('private:save', { agentId, messages }),
  privateClear: (agentId) => ipcRenderer.invoke('private:clear', agentId),
  openProject: (meName) => ipcRenderer.invoke('project:open', { meName }),
  projectList: () => ipcRenderer.invoke('project:list'),
  projectCreate: (payload) => ipcRenderer.invoke('project:create', payload),
  projectLoad: (id) => ipcRenderer.invoke('project:load', id),
  projectSaveFile: (payload) => ipcRenderer.invoke('project:saveFile', payload),
  projectAddFile: (payload) => ipcRenderer.invoke('project:addFile', payload),
  projectSaveMeta: (payload) => ipcRenderer.invoke('project:saveMeta', payload),
  projectDelete: (id) => ipcRenderer.invoke('project:delete', id),
  projectRun: (payload) => ipcRenderer.invoke('project:run', payload),
  openSpace: (meName) => ipcRenderer.invoke('space:open', { meName }),
  spaceLoad: () => ipcRenderer.invoke('space:load'),
  spaceSetActive: (topicId) => ipcRenderer.invoke('space:setActive', topicId),
  spaceCreateTopic: (payload) => ipcRenderer.invoke('space:createTopic', payload),
  spaceGenerateLesson: (payload) => ipcRenderer.invoke('space:generateLesson', payload),
  spaceCompleteLesson: (payload) => ipcRenderer.invoke('space:completeLesson', payload),
  spaceDeleteTopic: (topicId) => ipcRenderer.invoke('space:deleteTopic', topicId),
  spaceAsk: (payload) => ipcRenderer.invoke('space:ask', payload),
  onSpaceAsk: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('space:ask', handler);
    return () => ipcRenderer.removeListener('space:ask', handler);
  },
  onDelta: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('agent:delta', handler);
    return () => ipcRenderer.removeListener('agent:delta', handler);
  },
});
