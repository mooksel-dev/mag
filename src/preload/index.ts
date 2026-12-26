import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Connectors } from "../shared/connectors.ts";
import type { Api, Ask, Schedule, Session, UpdateState, Workspace } from "../shared/types.ts";

const subscribe = <A extends readonly unknown[]>(channel: string, listener: (...args: A) => void) => {
  const wrapped = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...(args as unknown as A));
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
};

const API: Api = {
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
    return subscribe<[string, string]>("pty:data", listener);
  },
  onSessions(listener) {
    return subscribe<[readonly Session[]]>("sessions:changed", listener);
  },
  onTree(listener) {
    return subscribe<[Workspace]>("tree:changed", listener);
  },
  onAsks(listener) {
    return subscribe<[readonly Ask[]]>("asks:changed", listener);
  },
  onSchedules(listener) {
    return subscribe<[readonly Schedule[]]>("schedules:changed", listener);
  },
  onConnectors(listener) {
    return subscribe<[Connectors]>("connectors:changed", listener);
  },
  onNotice(listener) {
    return subscribe<[]>("notice", listener);
  },
  onUpdate(listener) {
    return subscribe<[UpdateState]>("update:changed", listener);
  },
};

contextBridge.exposeInMainWorld("mag", API);
