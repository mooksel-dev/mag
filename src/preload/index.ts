import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Connectors } from '../shared/connectors.ts'
import type { Api, Ask, Schedule, Session, UpdateState, Workspace } from '../shared/types.ts'

const subscribe = <A extends readonly unknown[]>(channel: string, listener: (...args: A) => void) => {
  const wrapped = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...(args as unknown as A))
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.removeListener(channel, wrapped)
  }
}

const API: Api = {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  write: (id, data) => ipcRenderer.send('pty:input', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
  onData: (listener) => subscribe<[string, string]>('pty:data', listener),
  onSessions: (listener) => subscribe<[readonly Session[]]>('sessions:changed', listener),
  onTree: (listener) => subscribe<[Workspace]>('tree:changed', listener),
  onAsks: (listener) => subscribe<[readonly Ask[]]>('asks:changed', listener),
  onSchedules: (listener) => subscribe<[readonly Schedule[]]>('schedules:changed', listener),
  onConnectors: (listener) => subscribe<[Connectors]>('connectors:changed', listener),
  onNotice: (listener) => subscribe<[]>('notice', listener),
  onUpdate: (listener) => subscribe<[UpdateState]>('update:changed', listener),
}

contextBridge.exposeInMainWorld('mag', API)
