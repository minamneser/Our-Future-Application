import { contextBridge, ipcRenderer } from "electron";
import type { AppSettings, FinishingMeasurement, IncomeSource, Installment, Item, ItemOption, Package, Payer, Section } from "./types";

const api = {
  items: {
    list: (filter?: { section?: Section; payer?: Payer; sub_category?: string }) => ipcRenderer.invoke("items:list", filter) as Promise<Item[]>,
    create: (data: Partial<Item>) => ipcRenderer.invoke("items:create", data) as Promise<Item>,
    update: (id: number, data: Partial<Item>) => ipcRenderer.invoke("items:update", id, data) as Promise<Item>,
    remove: (id: number) => ipcRenderer.invoke("items:remove", id) as Promise<void>,
    bulkUpdate: (ids: number[], data: Partial<Item>) => ipcRenderer.invoke("items:bulk-update", ids, data) as Promise<void>,
  },
  options: {
    list: (itemId: number) => ipcRenderer.invoke("options:list", itemId) as Promise<ItemOption[]>,
    create: (data: Partial<ItemOption> & { item_id: number }) => ipcRenderer.invoke("options:create", data) as Promise<ItemOption>,
    update: (id: number, data: Partial<ItemOption>) => ipcRenderer.invoke("options:update", id, data) as Promise<ItemOption>,
    remove: (id: number) => ipcRenderer.invoke("options:remove", id) as Promise<void>,
    choose: (id: number) => ipcRenderer.invoke("options:choose", id) as Promise<void>,
  },
  packages: {
    list: (section?: Section) => ipcRenderer.invoke("packages:list", section) as Promise<Package[]>,
    create: (data: Partial<Package> & { itemIds: number[] }) => ipcRenderer.invoke("packages:create", data) as Promise<Package>,
    update: (id: number, data: Partial<Package>) => ipcRenderer.invoke("packages:update", id, data) as Promise<Package>,
    remove: (id: number) => ipcRenderer.invoke("packages:remove", id) as Promise<void>,
  },
  measurements: {
    list: (itemId: number) => ipcRenderer.invoke("measurements:list", itemId) as Promise<FinishingMeasurement | null>,
    save: (data: Partial<FinishingMeasurement> & { item_id: number }) => ipcRenderer.invoke("measurements:save", data) as Promise<FinishingMeasurement>,
    remove: (itemId: number) => ipcRenderer.invoke("measurements:remove", itemId),
  },
  finance: {
    dashboard: () => ipcRenderer.invoke("finance:dashboard"),
    incomes: () => ipcRenderer.invoke("finance:incomes") as Promise<IncomeSource[]>,
    saveIncome: (data: Partial<IncomeSource>) => ipcRenderer.invoke("finance:save-income", data) as Promise<IncomeSource>,
    removeIncome: (id: number) => ipcRenderer.invoke("finance:remove-income", id) as Promise<void>,
    installments: () => ipcRenderer.invoke("finance:installments") as Promise<Installment[]>,
    saveInstallment: (data: Partial<Installment>) => ipcRenderer.invoke("finance:save-installment", data) as Promise<Installment>,
    removeInstallment: (id: number) => ipcRenderer.invoke("finance:remove-installment", id) as Promise<void>,
  },
  settings: { get: () => ipcRenderer.invoke("settings:get") as Promise<AppSettings>, save: (data: Partial<AppSettings>) => ipcRenderer.invoke("settings:save", data) as Promise<AppSettings> },
  seed: () => ipcRenderer.invoke("seed:run") as Promise<{ created: number }>,
  saveImage: (data: { fileName: string; mimeType: string; base64: string }) => ipcRenderer.invoke("images:save", data) as Promise<string>,
  getImageUrl: (relativePath: string) => ipcRenderer.invoke("images:url", relativePath) as Promise<string>,
  openExternal: (url: string) => ipcRenderer.invoke("shell:open-external", url) as Promise<void>,
  export: (format: "xlsx" | "pdf" | "backup" | "restore", filter?: { section?: Section; payer?: Payer; sub_category?: string; ayma?: boolean }) => ipcRenderer.invoke("export:run", format, filter) as Promise<{ canceled: boolean; path?: string }>,
};

contextBridge.exposeInMainWorld("marriage", api);
