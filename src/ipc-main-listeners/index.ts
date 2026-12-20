import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { ZipArchive } from "archiver";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { unzipSync } from "fflate";
import * as XLSX from "xlsx";

import { getDataDirectory, getDatabase, validateDatabaseFile } from "../db/database";
import type { AppSettings, Item, ItemOption, Payer, Section } from "../types";

const itemSelect = `SELECT i.*, COALESCE(o.price,0) AS price, COALESCE(o.vendor_name,'') AS vendor_name,
  o.image_path FROM items i LEFT JOIN item_options o ON o.id=i.selected_option_id`;
const boolFields = new Set(["include_in_ayma", "is_chosen"]);
const itemFields = new Set(["title", "section", "sub_category", "payer", "groom_share_pct", "status", "include_in_ayma", "selected_option_id", "package_id", "planned_month", "notes"]);
const optionFields = new Set(["vendor_name", "brand_model", "price", "link_url", "image_path", "pros_cons_note", "is_chosen"]);
const months = (start: string, count: number) => Array.from({ length: count }, (_, index) => {
  const date = new Date(`${start}-01T12:00:00`);
  date.setMonth(date.getMonth() + index);
  return date.toISOString().slice(0, 7);
});

function cleanUpdate(data: Record<string, unknown>, fields: Set<string>) {
  return Object.fromEntries(Object.entries(data).filter(([key, value]) => fields.has(key) && value !== undefined).map(([key, value]) => [key, boolFields.has(key) ? Number(Boolean(value)) : value]));
}

function saveRow(table: string, id: number | undefined, data: Record<string, unknown>, fields: Set<string>) {
  const db = getDatabase();
  const values = cleanUpdate(data, fields);
  if (id) {
    const entries = Object.entries(values);
    if (entries.length) db.prepare(`UPDATE ${table} SET ${entries.map(([key]) => `${key}=?`).join(",")} WHERE id=?`).run(...entries.map(([, value]) => value), id);
    return id;
  }
  const entries = Object.entries(values);
  const result = db.prepare(`INSERT INTO ${table} (${entries.map(([key]) => key).join(",")}) VALUES (${entries.map(() => "?").join(",")})`).run(...entries.map(([, value]) => value));
  return Number(result.lastInsertRowid);
}

function itemFor(id: number): Item {
  return getDatabase().prepare(`${itemSelect} WHERE i.id=?`).get<Item>(id)!;
}

function settings(): AppSettings {
  const rows = getDatabase().prepare("SELECT key,value FROM app_settings").all<{ key: keyof AppSettings; value: string }>();
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  return {
    wedding_month: values.wedding_month || "2027-06",
    inflation_pct: Number(values.inflation_pct || 0),
    gold_price_per_gram: Number(values.gold_price_per_gram || 0),
    gold_masnaeya: Number(values.gold_masnaeya || 0),
    language: values.language === "ar" ? "ar" : "en",
  };
}

function monthIsActive(start: string, end: string | null, month: string) {
  return start <= month && (!end || end >= month);
}

function buildDashboard() {
  const db = getDatabase();
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const preferences = settings();
  const items = db.prepare(`${itemSelect} ORDER BY i.created_at DESC`).all<Item>();
  const packages = db.prepare("SELECT * FROM packages WHERE is_chosen=1").all<{ total_price: number; payer: Payer; groom_share_pct: number; created_at: string }>();
  const price = (item: Item) => item.status === "COVERED_BY_PACKAGE" ? 0 : item.price * (item.status === "BOUGHT" ? 1 : 1 + preferences.inflation_pct / 100);
  let groomTotal = 0;
  let brideTotal = 0;
  let sharedTotal = 0;
  for (const item of items) {
    const amount = price(item);
    if (item.payer === "GROOM") groomTotal += amount;
    else if (item.payer === "BRIDE") brideTotal += amount;
    else {
      groomTotal += amount * item.groom_share_pct / 100;
      brideTotal += amount * (100 - item.groom_share_pct) / 100;
      sharedTotal += amount;
    }
  }
  for (const pack of packages) {
    if (pack.payer === "GROOM") groomTotal += pack.total_price;
    else if (pack.payer === "BRIDE") brideTotal += pack.total_price;
    else {
      groomTotal += pack.total_price * pack.groom_share_pct / 100;
      brideTotal += pack.total_price * (100 - pack.groom_share_pct) / 100;
      sharedTotal += pack.total_price;
    }
  }
  const chosenSpend = items.reduce((sum, item) => sum + price(item), 0) + packages.reduce((sum, pack) => sum + Number(pack.total_price), 0);
  const purchasedSpend = items.filter((item) => item.status === "BOUGHT").reduce((sum, item) => sum + item.price, 0);
  const packageSpend = packages.reduce((sum, pack) => sum + Number(pack.total_price), 0);
  const incomes = db.prepare("SELECT * FROM income_sources").all<{ amount: number; start_month: string; end_month: string | null }>();
  const installments = db.prepare("SELECT * FROM installments").all<{ monthly_amount: number; remaining_months: number; start_month: string }>();
  const activeIncome = (month: string) => incomes.filter((source) => monthIsActive(source.start_month, source.end_month, month)).reduce((sum, source) => sum + Number(source.amount), 0);
  const monthIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
  const currentMonthIndex = monthIndex(currentMonth);
  const activeInstallments = (month: string) => installments.filter((installment) => {
    const remainingMonths = Math.max(0, Number(installment.remaining_months));
    const firstActiveMonth = Math.max(monthIndex(installment.start_month), currentMonthIndex);
    return remainingMonths > 0 && monthIndex(month) >= firstActiveMonth && monthIndex(month) < firstActiveMonth + remainingMonths;
  }).reduce((sum, installment) => sum + Number(installment.monthly_amount), 0);
  const forecast = months(currentMonth, 12).map((month) => {
    const income = activeIncome(month);
    const deduction = activeInstallments(month);
    const planned = items.filter((item) => item.planned_month === month && item.status !== "BOUGHT" && item.status !== "COVERED_BY_PACKAGE").reduce((sum, item) => sum + item.price * (1 + preferences.inflation_pct / 100), 0);
    return { month, income, installments: deduction, planned, free: income - deduction - planned };
  });
  return {
    itemCount: items.length,
    selectedSpend: chosenSpend,
    purchasedSpend,
    remainingSpend: Math.max(0, chosenSpend - purchasedSpend),
    packageSpend,
    groomTotal,
    brideTotal,
    sharedTotal,
    currentIncome: activeIncome(currentMonth),
    currentInstallments: activeInstallments(currentMonth),
    weddingMonth: preferences.wedding_month,
    forecast,
  };
}

function registerHandlers() {
  const db = getDatabase();
  ipcMain.handle("items:list", (_event, filter: { section?: Section; payer?: Payer; sub_category?: string } = {}) => {
    const conditions: string[] = [];
    const values: string[] = [];
    for (const key of ["section", "payer", "sub_category"] as const) if (filter[key]) { conditions.push(`i.${key}=?`); values.push(filter[key]!); }
    return db.prepare(`${itemSelect}${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""} ORDER BY i.created_at DESC, i.id DESC`).all(...values);
  });
  ipcMain.handle("items:create", (_event, data: Partial<Item>) => {
    const payer = data.payer ?? "SHARED";
    const share = data.groom_share_pct ?? (payer === "GROOM" ? 100 : payer === "BRIDE" ? 0 : 50);
    const id = saveRow("items", undefined, { ...data, payer, groom_share_pct: share }, itemFields);
    return itemFor(id);
  });
  ipcMain.handle("items:update", (_event, id: number, data: Partial<Item>) => {
    const current = db.prepare("SELECT payer,groom_share_pct FROM items WHERE id=?").get<{ payer: Payer; groom_share_pct: number }>(id);
    if (!current) throw new Error("Item no longer exists.");
    const change = { ...data };
    if (data.payer && data.groom_share_pct === undefined && data.payer !== current.payer) change.groom_share_pct = data.payer === "GROOM" ? 100 : data.payer === "BRIDE" ? 0 : 50;
    saveRow("items", id, change as Record<string, unknown>, itemFields);
    return itemFor(id);
  });
  ipcMain.handle("items:remove", (_event, id: number) => { db.prepare("DELETE FROM items WHERE id=?").run(id); });
  ipcMain.handle("items:bulk-update", (_event, ids: number[], data: Partial<Item>) => {
    const update = cleanUpdate(data as Record<string, unknown>, itemFields);
    if (!ids.length || !Object.keys(update).length) return;
    const statement = db.prepare(`UPDATE items SET ${Object.keys(update).map((key) => `${key}=?`).join(",")} WHERE id=?`);
    const transaction = db.transaction(() => ids.forEach((id) => statement.run(...Object.values(update), id)));
    transaction();
  });
  ipcMain.handle("options:list", (_event, itemId: number) => db.prepare("SELECT * FROM item_options WHERE item_id=? ORDER BY is_chosen DESC,id").all(itemId));
  ipcMain.handle("options:create", (_event, data: Partial<ItemOption> & { item_id: number }) => {
    const count = db.prepare("SELECT COUNT(*) AS count FROM item_options WHERE item_id=?").get<{ count: number }>(data.item_id)?.count ?? 0;
    const choose = count === 0 || data.is_chosen === true;
    const create = db.transaction(() => {
      const id = saveRow("item_options", undefined, { ...data, is_chosen: choose }, optionFields);
      if (choose) {
        db.prepare("UPDATE item_options SET is_chosen=0 WHERE item_id=?").run(data.item_id);
        db.prepare("UPDATE item_options SET is_chosen=1 WHERE id=?").run(id);
        db.prepare("UPDATE items SET selected_option_id=? WHERE id=?").run(id, data.item_id);
      }
      return id;
    });
    const id = create();
    return db.prepare("SELECT * FROM item_options WHERE id=?").get(id);
  });
  ipcMain.handle("options:update", (_event, id: number, data: Partial<ItemOption>) => {
    saveRow("item_options", id, data as Record<string, unknown>, optionFields);
    return db.prepare("SELECT * FROM item_options WHERE id=?").get(id);
  });
  ipcMain.handle("options:remove", (_event, id: number) => {
    const option = db.prepare("SELECT item_id,is_chosen FROM item_options WHERE id=?").get<{ item_id: number; is_chosen: number }>(id);
    if (!option) return;
    const remove = db.transaction(() => {
      db.prepare("DELETE FROM item_options WHERE id=?").run(id);
      if (!option.is_chosen) return;
      const next = db.prepare("SELECT id FROM item_options WHERE item_id=? ORDER BY id LIMIT 1").get<{ id: number }>(option.item_id);
      if (next) {
        db.prepare("UPDATE item_options SET is_chosen=0 WHERE item_id=?").run(option.item_id);
        db.prepare("UPDATE item_options SET is_chosen=1 WHERE id=?").run(next.id);
        db.prepare("UPDATE items SET selected_option_id=? WHERE id=?").run(next.id, option.item_id);
      } else {
        db.prepare("UPDATE items SET selected_option_id=NULL WHERE id=?").run(option.item_id);
      }
    });
    remove();
  });
  ipcMain.handle("options:choose", (_event, optionId: number) => {
    const option = db.prepare("SELECT item_id FROM item_options WHERE id=?").get<{ item_id: number }>(optionId);
    if (!option) throw new Error("Option no longer exists.");
    const transaction = db.transaction(() => {
      db.prepare("UPDATE item_options SET is_chosen=0 WHERE item_id=?").run(option.item_id);
      db.prepare("UPDATE item_options SET is_chosen=1 WHERE id=?").run(optionId);
      db.prepare("UPDATE items SET selected_option_id=? WHERE id=?").run(optionId, option.item_id);
    });
    transaction();
  });
  ipcMain.handle("packages:list", (_event, section?: Section) => db.prepare(`SELECT * FROM packages ${section ? "WHERE section=?" : ""} ORDER BY id DESC`).all(...(section ? [section] : [])));
  ipcMain.handle("packages:create", (_event, data: { title: string; section: Section; vendor_name?: string; total_price: number; payer: Payer; groom_share_pct?: number; notes?: string; itemIds: number[] }) => {
    const itemIds = [...new Set(data.itemIds)];
    if (itemIds.length < 2) throw new Error("Choose at least two items for a package.");
    const share = data.groom_share_pct ?? (data.payer === "GROOM" ? 100 : data.payer === "BRIDE" ? 0 : 50);
    const create = db.transaction(() => {
      const result = db.prepare("INSERT INTO packages(title,section,vendor_name,total_price,payer,groom_share_pct,notes) VALUES(?,?,?,?,?,?,?)").run(data.title, data.section, data.vendor_name ?? "", data.total_price, data.payer, share, data.notes ?? "");
      const id = Number(result.lastInsertRowid);
      const mark = db.prepare("UPDATE items SET package_id=?,status='COVERED_BY_PACKAGE' WHERE id=?");
      itemIds.forEach((itemId) => mark.run(id, itemId));
      return id;
    });
    const id = create();
    return db.prepare("SELECT * FROM packages WHERE id=?").get(id);
  });
  ipcMain.handle("packages:update", (_event, id: number, data: Record<string, unknown>) => {
    saveRow("packages", id, data, new Set(["title", "vendor_name", "total_price", "payer", "groom_share_pct", "notes", "is_chosen"]));
    return db.prepare("SELECT * FROM packages WHERE id=?").get(id);
  });
  ipcMain.handle("packages:remove", (_event, id: number) => db.transaction(() => { db.prepare("UPDATE items SET package_id=NULL,status='RESEARCHING' WHERE package_id=?").run(id); db.prepare("DELETE FROM packages WHERE id=?").run(id); })());
  ipcMain.handle("measurements:list", (_event, itemId: number) => db.prepare("SELECT * FROM finishing_measurements WHERE item_id=?").get(itemId) ?? null);
  ipcMain.handle("measurements:save", (_event, data: Record<string, unknown> & { item_id: number }) => {
    const existing = db.prepare("SELECT id FROM finishing_measurements WHERE item_id=?").get<{ id: number }>(data.item_id);
    const fields = new Set(["item_id", "area_sqm", "unit_price", "fabrication_cost", "paid_deposit", "contractor_name", "contractor_phone"]);
    const id = saveRow("finishing_measurements", existing?.id, data, fields);
    return db.prepare("SELECT * FROM finishing_measurements WHERE id=?").get(id);
  });
  ipcMain.handle("measurements:remove", (_event, itemId: number) => { db.prepare("DELETE FROM finishing_measurements WHERE item_id=?").run(itemId); });
  ipcMain.handle("finance:dashboard", () => buildDashboard());
  ipcMain.handle("finance:incomes", () => db.prepare("SELECT * FROM income_sources ORDER BY start_month DESC,id DESC").all());
  ipcMain.handle("finance:save-income", (_event, data: Partial<{ id: number; title: string; amount: number; type: string; start_month: string; end_month: string | null }>) => {
    const id = saveRow("income_sources", data.id, data as Record<string, unknown>, new Set(["title", "amount", "type", "start_month", "end_month"]));
    return db.prepare("SELECT * FROM income_sources WHERE id=?").get(id);
  });
  ipcMain.handle("finance:remove-income", (_event, id: number) => { db.prepare("DELETE FROM income_sources WHERE id=?").run(id); });
  ipcMain.handle("finance:installments", () => db.prepare("SELECT * FROM installments ORDER BY start_month DESC,id DESC").all());
  ipcMain.handle("finance:save-installment", (_event, data: Record<string, unknown> & { id?: number }) => {
    const id = saveRow("installments", data.id, data, new Set(["item_id", "title", "total_amount", "down_payment", "monthly_amount", "total_months", "remaining_months", "start_month"]));
    return db.prepare("SELECT * FROM installments WHERE id=?").get(id);
  });
  ipcMain.handle("finance:remove-installment", (_event, id: number) => { db.prepare("DELETE FROM installments WHERE id=?").run(id); });
  ipcMain.handle("settings:get", () => settings());
  ipcMain.handle("settings:save", (_event, data: Partial<AppSettings>) => {
    const update = db.prepare("INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
    for (const [key, value] of Object.entries(data)) update.run(key, String(value));
    return settings();
  });
  ipcMain.handle("seed:run", () => {
    const existingItems = db.prepare("SELECT COUNT(*) AS count FROM items").get<{ count: number }>()!;
    if (Number(existingItems.count) > 0) throw new Error("Starter items can only be added to an empty list.");
    const seedItems: Array<[string, Section, string, Payer, number, number]> = [
      ["Sofa set", "ROOM", "Living Room", "SHARED", 50, 0], ["Dining table", "ROOM", "Living Room", "SHARED", 50, 0], ["Television", "ROOM", "Living Room", "GROOM", 100, 0],
      ["Bed and mattress", "ROOM", "Master Bedroom", "SHARED", 50, 0], ["Wardrobe", "ROOM", "Master Bedroom", "SHARED", 50, 0], ["Kids room set", "ROOM", "Kids Room", "SHARED", 50, 0],
      ["Refrigerator", "ROOM", "Kitchen", "SHARED", 50, 0], ["Washing machine", "ROOM", "Kitchen", "SHARED", 50, 0], ["Carpets and curtains", "ROOM", "Carpets & Curtains", "SHARED", 50, 0],
      ["Chandeliers and lighting", "ROOM", "Lighting", "SHARED", 50, 0], ["Bathroom fittings", "ROOM", "Bathroom", "SHARED", 50, 0], ["Balcony seating", "ROOM", "Balcony", "SHARED", 50, 0],
      ["Wall paint and finish", "FINISHING", "Walls", "SHARED", 50, 0], ["Flooring", "FINISHING", "Flooring", "SHARED", 50, 0], ["Electrical work", "FINISHING", "Electricity", "SHARED", 50, 0],
      ["Plumbing", "FINISHING", "Plumbing", "SHARED", 50, 0], ["Marble and woodwork", "FINISHING", "Marble & Woodwork", "SHARED", 50, 0], ["Dabla & Mahbas", "ENGAGEMENT", "Rings & Shabka", "SHARED", 50, 1],
      ["Engagement dress", "ENGAGEMENT", "Bride Engagement Look", "BRIDE", 0, 0], ["Engagement suit", "ENGAGEMENT", "Groom Engagement Look", "GROOM", 0, 0], ["Engagement makeup & hair", "ENGAGEMENT", "Bride Engagement Look", "BRIDE", 0, 0],
      ["Venue / home decor", "ENGAGEMENT", "Venue & Setup", "SHARED", 50, 0], ["Catering & gateaux", "ENGAGEMENT", "Catering & Sweets", "SHARED", 50, 0], ["Engagement photographer", "ENGAGEMENT", "Photography & Video", "SHARED", 50, 0],
      ["Wedding venue", "WEDDING", "Venue", "SHARED", 50, 0], ["Catering", "WEDDING", "Catering", "SHARED", 50, 0], ["Wedding planner", "WEDDING", "Planner", "SHARED", 50, 0], ["Photographer", "WEDDING", "Photography", "SHARED", 50, 0], ["DJ and music", "WEDDING", "Entertainment", "SHARED", 50, 0],
      ["Groom suit", "GROOM_PERSONAL", "Clothing", "GROOM", 100, 0], ["Shoes and watch", "GROOM_PERSONAL", "Accessories", "GROOM", 100, 0], ["Barber and grooming", "GROOM_PERSONAL", "Grooming", "GROOM", 100, 0],
      ["Wedding dress", "BRIDE_PERSONAL", "Wedding Dress", "BRIDE", 0, 0], ["Soiree dress", "BRIDE_PERSONAL", "Soiree Dress", "BRIDE", 0, 0], ["Makeup artist", "BRIDE_PERSONAL", "Makeup Artist", "BRIDE", 0, 0], ["Hairstylist and skincare", "BRIDE_PERSONAL", "Beauty", "BRIDE", 0, 0],
    ];
    const insert = db.prepare("INSERT INTO items(title,section,sub_category,payer,groom_share_pct,include_in_ayma) VALUES(?,?,?,?,?,?)");
    const create = db.transaction(() => seedItems.forEach(([title, section, subCategory, payer, share, ayma]) => insert.run(title, section, subCategory, payer, share, ayma)));
    create();
    return { created: seedItems.length };
  });
  ipcMain.handle("images:save", async (_event, data: { fileName: string; mimeType: string; base64: string }) => {
    if (!data.mimeType.startsWith("image/")) throw new Error("Choose an image file.");
    const extension = path.extname(data.fileName).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 10) || ".png";
    const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${extension}`;
    fs.writeFileSync(path.join(getDataDirectory(), "images", fileName), Buffer.from(data.base64, "base64"));
    return `images/${fileName}`;
  });
  ipcMain.handle("images:url", (_event, relativePath: string) => {
    const base = path.resolve(getDataDirectory());
    const resolved = path.resolve(base, relativePath);
    if (!resolved.startsWith(`${base}${path.sep}`)) throw new Error("Invalid image path.");
    return pathToFileURL(resolved).toString();
  });
  ipcMain.handle("shell:open-external", async (_event, url: string) => {
    const parsed = new URL(url);
    if (!["https:", "http:"].includes(parsed.protocol)) throw new Error("Only web links can be opened.");
    await shell.openExternal(parsed.toString());
  });
  ipcMain.handle("export:run", async (event, format: "xlsx" | "pdf" | "backup" | "restore", filter: { section?: Section; payer?: Payer; sub_category?: string; ayma?: boolean } = {}) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner) throw new Error("The export window is no longer available.");
    if (format === "restore") {
      const chosen = await dialog.showOpenDialog(owner, { title: "Restore Our Future backup", filters: [{ name: "ZIP backup", extensions: ["zip"] }], properties: ["openFile"] });
      if (chosen.canceled || !chosen.filePaths[0]) return { canceled: true };
      const archive = unzipSync(fs.readFileSync(chosen.filePaths[0]));
      const databaseEntry = archive["marriage_planner.db"];
      if (!databaseEntry) throw new Error("This backup does not contain marriage_planner.db.");
      const dir = getDataDirectory();
      const restorePath = path.join(dir, "restore.db");
      fs.writeFileSync(restorePath, Buffer.from(databaseEntry));
      validateDatabaseFile(restorePath);
      for (const [entryPath, image] of Object.entries(archive)) {
        if (!entryPath.startsWith("images/") || entryPath.endsWith("/")) continue;
        const fileName = path.basename(entryPath);
        if (!fileName || fileName !== entryPath.split("/").at(-1)) continue;
        fs.writeFileSync(path.join(dir, "images", fileName), Buffer.from(image));
      }
      db.close();
      fs.copyFileSync(restorePath, path.join(dir, "marriage_planner.db"));
      fs.rmSync(restorePath, { force: true });
      app.relaunch(); app.exit(0);
      return { canceled: false, path: chosen.filePaths[0] };
    }
    const filters = format === "xlsx" ? [{ name: "Excel workbook", extensions: ["xlsx"] }] : format === "pdf" ? [{ name: "PDF document", extensions: ["pdf"] }] : [{ name: "ZIP backup", extensions: ["zip"] }];
    const result = await dialog.showSaveDialog(owner, { title: format === "backup" ? "Back up Our Future" : "Export Our Future", defaultPath: `our-future-${new Date().toISOString().slice(0, 10)}.${format}`, filters });
    if (result.canceled || !result.filePath) return { canceled: true };
    const filePath = result.filePath;
    if (format === "backup") {
      await new Promise<void>((resolve, reject) => {
        const output = fs.createWriteStream(filePath);
        const zip = new ZipArchive({ zlib: { level: 8 } });
        output.on("close", resolve); zip.on("error", reject); zip.pipe(output);
        zip.file(path.join(getDataDirectory(), "marriage_planner.db"), { name: "marriage_planner.db" });
        if (fs.existsSync(path.join(getDataDirectory(), "images"))) zip.directory(path.join(getDataDirectory(), "images"), "images");
        void zip.finalize();
      });
    } else {
      const conditions: string[] = [];
      const values: string[] = [];
      for (const key of ["section", "payer", "sub_category"] as const) if (filter[key]) { conditions.push(`i.${key}=?`); values.push(filter[key]!); }
      if (filter.ayma) conditions.push("i.include_in_ayma=1");
      const items = db.prepare(`${itemSelect}${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""} ORDER BY i.section,i.sub_category,i.title`).all<Item>(...values);
      const rows = items.map((item) => ({ Section: item.section, Category: item.sub_category, Item: item.title, Payer: item.payer, "Groom share %": item.groom_share_pct, Status: item.status, "Chosen price (EGP)": item.status === "COVERED_BY_PACKAGE" ? 0 : item.price, Vendor: item.vendor_name, "Include in Ayma": Boolean(item.include_in_ayma) }));
      if (format === "xlsx") {
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "Shopping list");
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(db.prepare("SELECT * FROM packages").all()), "Packages");
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(db.prepare("SELECT * FROM income_sources").all()), "Cash flow");
        XLSX.writeFile(workbook, filePath);
      } else {
        const safe = (value: string | number | boolean | null | undefined) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
        const html = `<!doctype html><html><meta charset="utf-8"><style>body{font:12px Arial;padding:24px;color:#1a2731}h1{font:26px Georgia}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}th{background:#eee}</style><h1>Our Future — Shopping List</h1><table><thead><tr><th>Item</th><th>Section</th><th>Category</th><th>Payer</th><th>Price (EGP)</th><th>Status</th></tr></thead><tbody>${items.map((item) => `<tr><td>${safe(item.title)}</td><td>${safe(item.section)}</td><td>${safe(item.sub_category)}</td><td>${safe(item.payer)}</td><td>${Number(item.price).toLocaleString()}</td><td>${safe(item.status)}</td></tr>`).join("")}</tbody></table></html>`;
        const printWindow = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
        await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
        const pdf = await printWindow.webContents.printToPDF({ printBackground: true, pageSize: "A4" });
        fs.writeFileSync(filePath, pdf); printWindow.destroy();
      }
    }
    return { canceled: false, path: filePath };
  });
}

export { registerHandlers };
