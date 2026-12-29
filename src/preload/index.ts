import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import type { Api, PushChannels } from "../shared/types.ts";

const subscribe = <K extends keyof PushChannels>(channel: K, listener: (...args: PushChannels[K]) => void) => {
  const wrapped = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...(args as unknown as PushChannels[K]));
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
};

const API: Api = {
  pathOf(file) {
    return webUtils.getPathForFile(file);
  },
  invoke(channel, ...args) {
    return ipcRenderer.invoke(channel, ...args);
  },
  write(id, data) {
    return ipcRenderer.send("pty:input", id, data);
  },
  resize(id, cols, rows) {
    return ipcRenderer.send("pty:resize", id, cols, rows);
  },
  onData(listener) {
    return subscribe("pty:data", listener);
  },
  onSessions(listener) {
    return subscribe("sessions:changed", listener);
  },
  onTree(listener) {
    return subscribe("tree:changed", listener);
  },
  onAsks(listener) {
    return subscribe("asks:changed", listener);
  },
  onSchedules(listener) {
    return subscribe("schedules:changed", listener);
  },
  onConnectors(listener) {
    return subscribe("connectors:changed", listener);
  },
  onChat(listener) {
    return subscribe("chat:changed", listener);
  },
  onAgents(listener) {
    return subscribe("agents:changed", listener);
  },
  onNotice(listener) {
    return subscribe("notice", listener);
  },
  onUpdate(listener) {
    return subscribe("update:changed", listener);
  },
};

contextBridge.exposeInMainWorld("mag", API);
