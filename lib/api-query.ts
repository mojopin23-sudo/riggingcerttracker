import { CATEGORIES, categoryById, type CategoryId, type CertField } from "@/lib/categories";
import type { CertKind } from "@/lib/db";

export const STATUS_FILTERS = [
  "expired",
  "expiring",
  "valid",
  "current",
  "ok",
  "missing",
  "review",
  "na",
  "urgent",
  "d30",
  "d60",
  "d90",
  "all",
] as const;

export type StatusFilter = (typeof STATUS_FILTERS)[number];

const CERT_KINDS = ["registration", "state_inspection", "annual", "line"] as const;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export type UnitListQuery = {
  q: string;
  category: CategoryId | null;
  status: StatusFilter | null;
  plate: string | null;
  number: string | null;
  slickBack: boolean | null;
};

export type CertListQuery = {
  q: string;
  category: CategoryId | null;
  status: StatusFilter | null;
  unitId: string | null;
  kind: CertKind | null;
  componentId: string | null;
  expiresBefore: string | null;
  expiresAfter: string | null;
  includeInapplicable: boolean;
};

function clip(value: string) {
  return value.length > 40 ? `${value.slice(0, 40)}…` : value;
}

function parseIsoDate(value: string | null, label: string): Parsed<string | null> {
  if (!value) return { ok: true, value: null };
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return { ok: false, error: `${label} must be YYYY-MM-DD.` };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  const valid =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!valid) return { ok: false, error: `${label} must be a real calendar date.` };
  return { ok: true, value };
}

function parseBoolean(value: string | null, label: string): Parsed<boolean | null> {
  if (value == null || value === "") return { ok: true, value: null };
  const lowered = value.toLowerCase();
  if (lowered === "1" || lowered === "true" || lowered === "yes") return { ok: true, value: true };
  if (lowered === "0" || lowered === "false" || lowered === "no") return { ok: true, value: false };
  return { ok: false, error: `${label} must be true or false.` };
}

function parseStatus(value: string | null): Parsed<StatusFilter | null> {
  if (!value) return { ok: true, value: null };
  const lowered = value.toLowerCase();
  if ((STATUS_FILTERS as readonly string[]).includes(lowered)) {
    return { ok: true, value: lowered as StatusFilter };
  }
  return {
    ok: false,
    error: `Unknown status "${clip(value)}". Use ${STATUS_FILTERS.join(", ")}.`,
  };
}

function parseCategory(value: string | null): Parsed<CategoryId | null> {
  if (!value || value === "all") return { ok: true, value: null };
  const category = categoryById(value);
  if (!category) {
    return {
      ok: false,
      error: `Unknown category "${clip(value)}". Use ${CATEGORIES.map((item) => item.id).join(", ")}.`,
    };
  }
  return { ok: true, value: category.id };
}

function parseKind(value: string | null): Parsed<CertKind | null> {
  if (!value) return { ok: true, value: null };
  if ((CERT_KINDS as readonly string[]).includes(value)) {
    return { ok: true, value: value as CertField | "line" };
  }
  return { ok: false, error: `Unknown kind "${clip(value)}". Use ${CERT_KINDS.join(", ")}.` };
}

export function parseUnitListQuery(params: URLSearchParams): Parsed<UnitListQuery> {
  const category = parseCategory(params.get("category"));
  if (!category.ok) return category;
  const status = parseStatus(params.get("status"));
  if (!status.ok) return status;
  const slickBack = parseBoolean(params.get("slickBack"), "slickBack");
  if (!slickBack.ok) return slickBack;
  return {
    ok: true,
    value: {
      q: (params.get("q") ?? params.get("search") ?? "").trim(),
      category: category.value,
      status: status.value,
      plate: params.get("plate")?.trim() || null,
      number: params.get("number")?.trim() || null,
      slickBack: slickBack.value,
    },
  };
}

export function parseCertListQuery(params: URLSearchParams): Parsed<CertListQuery> {
  const category = parseCategory(params.get("category"));
  if (!category.ok) return category;
  const status = parseStatus(params.get("status"));
  if (!status.ok) return status;
  const kind = parseKind(params.get("kind"));
  if (!kind.ok) return kind;
  const expiresBefore = parseIsoDate(params.get("expiresBefore"), "expiresBefore");
  if (!expiresBefore.ok) return expiresBefore;
  const expiresAfter = parseIsoDate(params.get("expiresAfter"), "expiresAfter");
  if (!expiresAfter.ok) return expiresAfter;
  const include = parseBoolean(params.get("includeInapplicable"), "includeInapplicable");
  if (!include.ok) return include;
  return {
    ok: true,
    value: {
      q: (params.get("q") ?? params.get("search") ?? "").trim(),
      category: category.value,
      status: status.value,
      unitId: params.get("unitId")?.trim() || params.get("unit")?.trim() || null,
      kind: kind.value,
      componentId: params.get("componentId")?.trim() || null,
      expiresBefore: expiresBefore.value,
      expiresAfter: expiresAfter.value,
      includeInapplicable: include.value === true,
    },
  };
}
