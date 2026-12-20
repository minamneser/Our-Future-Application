export type Section = "ROOM" | "FINISHING" | "ENGAGEMENT" | "WEDDING" | "GROOM_PERSONAL" | "BRIDE_PERSONAL";
export type Payer = "GROOM" | "BRIDE" | "SHARED";
export type ItemStatus = "RESEARCHING" | "DEPOSIT_PAID" | "INSTALLMENTS" | "BOUGHT" | "COVERED_BY_PACKAGE";

export interface ItemOption {
  id: number;
  item_id: number;
  vendor_name: string;
  brand_model: string;
  price: number;
  link_url: string;
  image_path: string | null;
  pros_cons_note: string;
  is_chosen: boolean;
}

export interface Item {
  id: number;
  title: string;
  section: Section;
  sub_category: string;
  payer: Payer;
  groom_share_pct: number;
  status: ItemStatus;
  include_in_ayma: boolean;
  selected_option_id: number | null;
  package_id: number | null;
  planned_month?: string | null;
  notes: string;
  created_at: string;
  price: number;
  vendor_name: string;
  image_path: string | null;
}

export interface Package {
  id: number;
  title: string;
  section: Section;
  vendor_name: string;
  total_price: number;
  payer: Payer;
  groom_share_pct: number;
  notes: string;
  is_chosen: boolean;
}

export interface FinishingMeasurement {
  id: number;
  item_id: number;
  area_sqm: number;
  unit_price: number;
  fabrication_cost: number;
  paid_deposit: number;
  contractor_name: string;
  contractor_phone: string;
}

export interface IncomeSource {
  id: number;
  title: string;
  amount: number;
  type: "SALARY" | "CUSTOM_INCOME" | "RECURRING_EXPENSE" | "GAMEYA";
  start_month: string;
  end_month: string | null;
}

export interface Installment {
  id: number;
  item_id: number | null;
  title: string;
  total_amount: number;
  down_payment: number;
  monthly_amount: number;
  total_months: number;
  remaining_months: number;
  start_month: string;
}

export interface DashboardData {
  itemCount: number;
  selectedSpend: number;
  purchasedSpend: number;
  remainingSpend: number;
  packageSpend: number;
  groomTotal: number;
  brideTotal: number;
  sharedTotal: number;
  currentIncome: number;
  currentInstallments: number;
  weddingMonth: string;
  forecast: Array<{ month: string; income: number; installments: number; planned: number; free: number }>;
}

export interface AppSettings {
  wedding_month: string;
  inflation_pct: number;
  gold_price_per_gram: number;
  gold_masnaeya: number;
  language: "en" | "ar";
}

export interface ExportFilter {
  section?: Section;
  payer?: Payer;
  sub_category?: string;
  ayma?: boolean;
}

export interface MarriageApi {
  items: {
    list: (filter?: { section?: Section; payer?: Payer; sub_category?: string }) => Promise<Item[]>;
    create: (data: Partial<Item>) => Promise<Item>;
    update: (id: number, data: Partial<Item>) => Promise<Item>;
    remove: (id: number) => Promise<void>;
    bulkUpdate: (ids: number[], data: Partial<Item>) => Promise<void>;
  };
  options: {
    list: (itemId: number) => Promise<ItemOption[]>;
    create: (data: Partial<ItemOption> & { item_id: number }) => Promise<ItemOption>;
    update: (id: number, data: Partial<ItemOption>) => Promise<ItemOption>;
    remove: (id: number) => Promise<void>;
    choose: (id: number) => Promise<void>;
  };
  packages: {
    list: (section?: Section) => Promise<Package[]>;
    create: (data: Partial<Package> & { itemIds: number[] }) => Promise<Package>;
    update: (id: number, data: Partial<Package>) => Promise<Package>;
    remove: (id: number) => Promise<void>;
  };
  measurements: {
    list: (itemId: number) => Promise<FinishingMeasurement | null>;
    save: (data: Partial<FinishingMeasurement> & { item_id: number }) => Promise<FinishingMeasurement>;
    remove: (itemId: number) => Promise<void>;
  };
  finance: {
    dashboard: () => Promise<DashboardData>;
    incomes: () => Promise<IncomeSource[]>;
    saveIncome: (data: Partial<IncomeSource>) => Promise<IncomeSource>;
    removeIncome: (id: number) => Promise<void>;
    installments: () => Promise<Installment[]>;
    saveInstallment: (data: Partial<Installment>) => Promise<Installment>;
    removeInstallment: (id: number) => Promise<void>;
  };
  settings: { get: () => Promise<AppSettings>; save: (data: Partial<AppSettings>) => Promise<AppSettings> };
  seed: () => Promise<{ created: number }>;
  saveImage: (data: { fileName: string; mimeType: string; base64: string }) => Promise<string>;
  getImageUrl: (relativePath: string) => Promise<string>;
  openExternal: (url: string) => Promise<void>;
  export: (format: "xlsx" | "pdf" | "backup" | "restore", filter?: ExportFilter) => Promise<{ canceled: boolean; path?: string }>;
}
