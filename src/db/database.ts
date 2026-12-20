import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { app } from "electron";
import type initSqlJsType from "sql.js";

const loadSqlJs = createRequire(import.meta.url)("sql.js/dist/sql-wasm-inline.js") as typeof initSqlJsType;
type SqlJsModule = Awaited<ReturnType<typeof loadSqlJs>>;
type RawDatabase = InstanceType<SqlJsModule["Database"]>;
type RawStatement = ReturnType<RawDatabase["prepare"]>;
type BindParams = Parameters<RawStatement["bind"]>[0];
type Row = Record<string, unknown>;

function bind(statement: RawStatement, values: unknown[]) {
  if (values.length === 0) return;
  let params: unknown[] | Record<string, unknown> = values;
  if (values.length === 1 && Array.isArray(values[0])) params = values[0];
  else if (values.length === 1 && values[0] !== null && typeof values[0] === "object") params = values[0] as Record<string, unknown>;
  statement.bind(params as BindParams);
}

class LocalStatement {
  private readonly raw: RawDatabase;
  private readonly sql: string;
  private readonly persist: () => void;

  constructor(
    raw: RawDatabase,
    sql: string,
    persist: () => void,
  ) {
    this.raw = raw;
    this.sql = sql;
    this.persist = persist;
  }

  get<T = Row>(...values: unknown[]): T | undefined {
    const statement = this.raw.prepare(this.sql);
    try {
      bind(statement, values);
      return statement.step() ? statement.getAsObject() as unknown as T : undefined;
    } finally {
      statement.free();
    }
  }

  all<T = Row>(...values: unknown[]): T[] {
    const statement = this.raw.prepare(this.sql);
    const rows: T[] = [];
    try {
      bind(statement, values);
      while (statement.step()) rows.push(statement.getAsObject() as unknown as T);
      return rows;
    } finally {
      statement.free();
    }
  }

  run(...values: unknown[]): { changes: number; lastInsertRowid: number } {
    const params = values.length === 0
      ? undefined
      : values.length === 1 && Array.isArray(values[0])
        ? values[0] as BindParams
        : values.length === 1 && values[0] !== null && typeof values[0] === "object"
          ? values[0] as BindParams
          : values as BindParams;
    if (params === undefined) this.raw.run(this.sql);
    else this.raw.run(this.sql, params);
    const changes = this.raw.getRowsModified();
    const id = this.raw.exec("SELECT last_insert_rowid() AS id")[0]?.values[0]?.[0];
    this.persist();
    return { changes, lastInsertRowid: Number(id ?? 0) };
  }
}

class LocalDatabase {
  private transactionDepth = 0;
  private readonly raw: RawDatabase;
  private readonly filePath: string;

  constructor(
    raw: RawDatabase,
    filePath: string,
  ) {
    this.raw = raw;
    this.filePath = filePath;
  }

  prepare(sql: string): LocalStatement {
    return new LocalStatement(this.raw, sql, () => this.flush());
  }

  exec(sql: string) {
    this.raw.exec(sql);
    this.flush();
  }

  pragma(source: string) {
    const statement = source.trim().replace(/^PRAGMA\s+/i, "");
    if (/^(journal_mode|wal_checkpoint)\b/i.test(statement)) return [];
    return this.raw.exec("PRAGMA " + statement);
  }

  transaction<T>(callback: () => T): () => T {
    return () => {
      this.raw.run("BEGIN");
      this.transactionDepth += 1;
      try {
        const result = callback();
        this.raw.run("COMMIT");
        this.transactionDepth -= 1;
        this.flush();
        return result;
      } catch (error) {
        this.raw.run("ROLLBACK");
        this.transactionDepth -= 1;
        throw error;
      }
    };
  }

  close() {
    this.flush();
    this.raw.close();
  }

  private flush() {
    if (this.transactionDepth > 0) return;
    fs.writeFileSync(this.filePath, Buffer.from(this.raw.export()));
  }
}

let sqlModule: SqlJsModule | null = null;
let connection: LocalDatabase | null = null;
let dataDirectory = "";

export async function initializeDatabase(): Promise<LocalDatabase> {
  dataDirectory = path.join(app.getPath("userData"), "app_data");
  fs.mkdirSync(path.join(dataDirectory, "images"), { recursive: true });
  const databasePath = path.join(dataDirectory, "marriage_planner.db");
  sqlModule = await loadSqlJs();
  const existingData = fs.existsSync(databasePath) ? fs.readFileSync(databasePath) : undefined;
  const raw = existingData ? new sqlModule.Database(new Uint8Array(existingData)) : new sqlModule.Database();
  raw.run("PRAGMA foreign_keys = ON");
  const database = new LocalDatabase(raw, databasePath);
  connection = database;
  database.exec(`
    CREATE TABLE IF NOT EXISTS packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      section TEXT NOT NULL CHECK(section IN ('ROOM','FINISHING','ENGAGEMENT','WEDDING','GROOM_PERSONAL','BRIDE_PERSONAL')),
      vendor_name TEXT NOT NULL DEFAULT '',
      total_price REAL NOT NULL DEFAULT 0 CHECK(total_price >= 0),
      payer TEXT NOT NULL DEFAULT 'SHARED' CHECK(payer IN ('GROOM','BRIDE','SHARED')),
      groom_share_pct REAL NOT NULL DEFAULT 50 CHECK(groom_share_pct BETWEEN 0 AND 100),
      notes TEXT NOT NULL DEFAULT '',
      is_chosen INTEGER NOT NULL DEFAULT 1 CHECK(is_chosen IN (0,1)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      section TEXT NOT NULL CHECK(section IN ('ROOM','FINISHING','ENGAGEMENT','WEDDING','GROOM_PERSONAL','BRIDE_PERSONAL')),
      sub_category TEXT NOT NULL DEFAULT '',
      payer TEXT NOT NULL DEFAULT 'SHARED' CHECK(payer IN ('GROOM','BRIDE','SHARED')),
      groom_share_pct REAL NOT NULL DEFAULT 50 CHECK(groom_share_pct BETWEEN 0 AND 100),
      status TEXT NOT NULL DEFAULT 'RESEARCHING' CHECK(status IN ('RESEARCHING','DEPOSIT_PAID','INSTALLMENTS','BOUGHT','COVERED_BY_PACKAGE')),
      include_in_ayma INTEGER NOT NULL DEFAULT 0 CHECK(include_in_ayma IN (0,1)),
      selected_option_id INTEGER,
      package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
      planned_month TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS item_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      vendor_name TEXT NOT NULL DEFAULT '',
      brand_model TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0 CHECK(price >= 0),
      link_url TEXT NOT NULL DEFAULT '',
      image_path TEXT,
      pros_cons_note TEXT NOT NULL DEFAULT '',
      is_chosen INTEGER NOT NULL DEFAULT 0 CHECK(is_chosen IN (0,1)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS finishing_measurements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL UNIQUE REFERENCES items(id) ON DELETE CASCADE,
      area_sqm REAL NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL DEFAULT 0,
      fabrication_cost REAL NOT NULL DEFAULT 0,
      paid_deposit REAL NOT NULL DEFAULT 0,
      contractor_name TEXT NOT NULL DEFAULT '',
      contractor_phone TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS income_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      amount REAL NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('SALARY','CUSTOM_INCOME','RECURRING_EXPENSE','GAMEYA')),
      start_month TEXT NOT NULL,
      end_month TEXT
    );
    CREATE TABLE IF NOT EXISTS installments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      total_amount REAL NOT NULL DEFAULT 0,
      down_payment REAL NOT NULL DEFAULT 0,
      monthly_amount REAL NOT NULL DEFAULT 0,
      total_months INTEGER NOT NULL DEFAULT 1,
      remaining_months INTEGER NOT NULL DEFAULT 1,
      start_month TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_items_section ON items(section);
    CREATE INDEX IF NOT EXISTS idx_items_payer ON items(payer);
    CREATE INDEX IF NOT EXISTS idx_items_package ON items(package_id);
    CREATE INDEX IF NOT EXISTS idx_items_planned_month ON items(planned_month);
    CREATE INDEX IF NOT EXISTS idx_options_item ON item_options(item_id);
  `);
  const missingSelections = database.prepare(`
    SELECT i.id AS item_id,
      (SELECT o.id FROM item_options o WHERE o.item_id=i.id ORDER BY o.id LIMIT 1) AS option_id
    FROM items i
    WHERE i.selected_option_id IS NULL
      AND EXISTS (SELECT 1 FROM item_options o WHERE o.item_id=i.id)
  `).all<{ item_id: number; option_id: number }>();
  if (missingSelections.length) {
    const repairSelections = database.transaction(() => {
      const clearChosen = database.prepare("UPDATE item_options SET is_chosen=0 WHERE item_id=?");
      const chooseOption = database.prepare("UPDATE item_options SET is_chosen=1 WHERE id=?");
      const selectOption = database.prepare("UPDATE items SET selected_option_id=? WHERE id=?");
      for (const row of missingSelections) {
        clearChosen.run(row.item_id);
        chooseOption.run(row.option_id);
        selectOption.run(row.option_id, row.item_id);
      }
    });
    repairSelections();
  }
  const defaults: Record<string, string> = {
    wedding_month: "2027-06",
    inflation_pct: "0",
    gold_price_per_gram: "0",
    gold_masnaeya: "0",
    language: "en",
  };
  const addSetting = database.prepare("INSERT OR IGNORE INTO app_settings(key,value) VALUES(?,?)");
  for (const [key, value] of Object.entries(defaults)) addSetting.run(key, value);
  return database;
}

export function getDatabase(): LocalDatabase {
  if (!connection) throw new Error("Database has not been initialized.");
  return connection;
}

export function validateDatabaseFile(filePath: string) {
  if (!sqlModule) throw new Error("SQLite is not initialized.");
  const raw = new sqlModule.Database(new Uint8Array(fs.readFileSync(filePath)));
  try {
    const result = raw.exec("PRAGMA integrity_check")[0]?.values[0]?.[0];
    if (result !== "ok") throw new Error("The backup database failed its integrity check.");
  } finally {
    raw.close();
  }
}

export function getDataDirectory(): string {
  return dataDirectory;
}
