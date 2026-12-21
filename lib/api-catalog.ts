import { bucketLabel, buildAttention, matchesStatusWindow, placeCertDate, readUnitField, type AttentionBucket, type AttentionItem } from "@/lib/attention";
import { categoryById, categoryExpectsLines, categoryTracks, CERT_FIELDS, fieldLabel, type CategoryId } from "@/lib/categories";
import {
  listComponents,
  listDocuments,
  listUnits,
  type CertKind,
  type Component,
  type StoredDocument,
  type Unit,
} from "@/lib/db";
import { todayISO, type DateStatus } from "@/lib/dates";
import { componentsByUnit, unitMatchesQuery } from "@/lib/fleet";
import type { CertListQuery, StatusFilter, UnitListQuery } from "@/lib/api-query";

export const API_VERSION = 1;
export const API_TIMEZONE = "America/Chicago";

export type Lifecycle = "valid" | "expiring" | "expired" | "missing" | "review" | "na";

export type ApiAttachment = {
  id: string;
  unitId: string;
  componentId: string | null;
  certKind: CertKind;
  originalName: string;
  mime: string;
  sizeBytes: number;
  createdAt: string;
  path: string;
  url: string;
};

export type ApiCertification = {
  id: string;
  unitId: string;
  unitNumber: string;
  category: CategoryId;
  categoryLabel: string;
  kind: CertKind;
  label: string;
  applies: boolean;
  componentId: string | null;
  serial: string | null;
  size: string | null;
  notes: string | null;
  sortOrder: number | null;
  sourceRow: number | null;
  expiresOn: string | null;
  raw: string | null;
  dateStatus: DateStatus;
  note: string | null;
  bucket: AttentionBucket;
  lifecycle: Lifecycle;
  days: number | null;
  createdAt: string;
  updatedAt: string;
  attachments: ApiAttachment[];
};

export type ApiSummary = {
  bucket: AttentionBucket;
  lifecycle: Lifecycle;
  label: string;
  days: number | null;
  kind: AttentionItem["kind"];
  itemLabel: string;
};

export type ApiUnitSummary = {
  id: string;
  number: string;
  category: CategoryId;
  categoryLabel: string;
  plate: string | null;
  slickBack: boolean;
  notes: string;
  linesExpected: boolean;
  sourceSheet: string | null;
  sourceRow: number | null;
  createdAt: string;
  updatedAt: string;
  summary: ApiSummary | null;
  componentCount: number;
  attachmentCount: number;
};

export type ApiUnitDetail = ApiUnitSummary & {
  certifications: ApiCertification[];
};

type Catalog = {
  units: Unit[];
  components: Component[];
  documents: StoredDocument[];
  attention: AttentionItem[];
  linesByUnit: Map<string, Component[]>;
  origin: string;
  today: string;
};

export function lifecycleFor(dateStatus: DateStatus, bucket: AttentionBucket): Lifecycle {
  if (dateStatus === "unparsed" || dateStatus === "suspicious" || bucket === "review") return "review";
  switch (bucket) {
    case "ok":
      return "valid";
    case "d30":
    case "d60":
    case "d90":
      return "expiring";
    case "expired":
      return "expired";
    case "missing":
      return "missing";
    case "na":
      return "na";
    default: {
      const unreachable: never = bucket;
      return unreachable;
    }
  }
}

export function recordMatchesStatus(bucket: AttentionBucket, dateStatus: DateStatus, status: StatusFilter) {
  switch (status) {
    case "all":
      return true;
    case "na":
      return bucket === "na" || dateStatus === "na";
    case "expiring":
      return matchesStatusWindow(bucket, dateStatus, "d90");
    case "valid":
    case "current":
    case "ok":
      return matchesStatusWindow(bucket, dateStatus, "current");
    case "expired":
    case "d30":
    case "d60":
    case "d90":
    case "missing":
    case "review":
    case "urgent":
      return matchesStatusWindow(bucket, dateStatus, status);
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}

function loadCatalog(origin: string, today = todayISO()): Catalog {
  const units = listUnits().sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  const components = listComponents();
  const documents = listDocuments();
  return {
    units,
    components,
    documents,
    attention: buildAttention(units, components, today),
    linesByUnit: componentsByUnit(components),
    origin,
    today,
  };
}

function toAttachment(doc: StoredDocument, origin: string): ApiAttachment {
  const filePath = `/api/v1/files/${encodeURIComponent(doc.id)}`;
  return {
    id: doc.id,
    unitId: doc.unitId,
    componentId: doc.componentId,
    certKind: doc.certKind,
    originalName: doc.originalName,
    mime: doc.mime,
    sizeBytes: doc.sizeBytes,
    createdAt: doc.createdAt,
    path: filePath,
    url: `${origin}${filePath}`,
  };
}

function attachmentsFor(
  documents: StoredDocument[],
  unitId: string,
  componentId: string | null,
  kind: CertKind,
  origin: string,
) {
  return documents
    .filter((doc) => {
      if (doc.unitId !== unitId || doc.certKind !== kind) return false;
      return componentId ? doc.componentId === componentId : doc.componentId == null;
    })
    .map((doc) => toAttachment(doc, origin));
}

function categoryLabel(id: CategoryId) {
  return categoryById(id)?.label ?? id;
}

function fieldCertification(unit: Unit, field: (typeof CERT_FIELDS)[number]["id"], catalog: Catalog): ApiCertification {
  const record = readUnitField(unit, field);
  const placed = placeCertDate(record.status, record.exp, catalog.today);
  return {
    id: `${unit.id}:${field}`,
    unitId: unit.id,
    unitNumber: unit.number,
    category: unit.category,
    categoryLabel: categoryLabel(unit.category),
    kind: field,
    label: fieldLabel(field),
    applies: categoryTracks(unit.category, field),
    componentId: null,
    serial: null,
    size: null,
    notes: null,
    sortOrder: null,
    sourceRow: null,
    expiresOn: record.exp,
    raw: record.raw,
    dateStatus: record.status,
    note: record.note,
    bucket: placed.bucket,
    lifecycle: lifecycleFor(record.status, placed.bucket),
    days: placed.days,
    createdAt: unit.createdAt,
    updatedAt: unit.updatedAt,
    attachments: attachmentsFor(catalog.documents, unit.id, null, field, catalog.origin),
  };
}

function lineCertification(unit: Unit, line: Component, catalog: Catalog): ApiCertification {
  const placed = placeCertDate(line.expirationStatus, line.expiration, catalog.today);
  return {
    id: line.id,
    unitId: unit.id,
    unitNumber: unit.number,
    category: unit.category,
    categoryLabel: categoryLabel(unit.category),
    kind: "line",
    label: line.label,
    applies: true,
    componentId: line.id,
    serial: line.serial,
    size: line.size,
    notes: line.notes,
    sortOrder: line.sortOrder,
    sourceRow: line.sourceRow,
    expiresOn: line.expiration,
    raw: line.expirationRaw,
    dateStatus: line.expirationStatus,
    note: line.expirationNote,
    bucket: placed.bucket,
    lifecycle: lifecycleFor(line.expirationStatus, placed.bucket),
    days: placed.days,
    createdAt: line.createdAt,
    updatedAt: line.updatedAt,
    attachments: attachmentsFor(catalog.documents, unit.id, line.id, "line", catalog.origin),
  };
}

function certificationsFor(unit: Unit, catalog: Catalog) {
  const fields = CERT_FIELDS.map((field) => fieldCertification(unit, field.id, catalog));
  const lines = (catalog.linesByUnit.get(unit.id) ?? []).map((line) => lineCertification(unit, line, catalog));
  return [...fields, ...lines];
}

function summaryFor(items: AttentionItem[]): ApiSummary | null {
  const worst = items[0];
  if (!worst) return null;
  return {
    bucket: worst.bucket,
    lifecycle: lifecycleFor(worst.status, worst.bucket),
    label: worst.status === "unparsed" ? "Check" : bucketLabel(worst.bucket),
    days: worst.days,
    kind: worst.kind,
    itemLabel: worst.label,
  };
}

function unitSummary(unit: Unit, catalog: Catalog): ApiUnitSummary {
  const lines = catalog.linesByUnit.get(unit.id) ?? [];
  const attention = buildAttention([unit], lines, catalog.today);
  return {
    id: unit.id,
    number: unit.number,
    category: unit.category,
    categoryLabel: categoryLabel(unit.category),
    plate: unit.plate,
    slickBack: unit.slickBack,
    notes: unit.notes,
    linesExpected: categoryExpectsLines(unit.category),
    sourceSheet: unit.sourceSheet,
    sourceRow: unit.sourceRow,
    createdAt: unit.createdAt,
    updatedAt: unit.updatedAt,
    summary: summaryFor(attention),
    componentCount: lines.length,
    attachmentCount: catalog.documents.filter((doc) => doc.unitId === unit.id).length,
  };
}

function unitDetail(unit: Unit, catalog: Catalog): ApiUnitDetail {
  return { ...unitSummary(unit, catalog), certifications: certificationsFor(unit, catalog) };
}

function unitMatchesStatus(unit: Unit, catalog: Catalog, status: StatusFilter) {
  if (status === "all") return true;
  const certs = certificationsFor(unit, catalog);
  if (status === "na") {
    return certs.some((cert) => cert.applies && (cert.bucket === "na" || cert.dateStatus === "na"));
  }
  return catalog.attention
    .filter((item) => item.unitId === unit.id)
    .some((item) => recordMatchesStatus(item.bucket, item.status, status));
}

function filterUnits(catalog: Catalog, query: UnitListQuery) {
  return catalog.units.filter((unit) => {
    if (query.category && unit.category !== query.category) return false;
    if (query.number && unit.number.toLowerCase() !== query.number.toLowerCase()) return false;
    if (query.slickBack != null && unit.slickBack !== query.slickBack) return false;
    if (query.plate && !(unit.plate ?? "").toLowerCase().includes(query.plate.toLowerCase())) return false;
    if (!unitMatchesQuery(unit, catalog.linesByUnit.get(unit.id) ?? [], query.q)) return false;
    if (query.status && !unitMatchesStatus(unit, catalog, query.status)) return false;
    return true;
  });
}

function certMatchesQuery(unit: Unit, cert: ApiCertification, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    unit.number,
    unit.plate ?? "",
    unit.notes,
    cert.label,
    cert.serial ?? "",
    cert.size ?? "",
    cert.notes ?? "",
    cert.categoryLabel,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(q);
}

function envelope(today: string) {
  return { apiVersion: API_VERSION, today, timezone: API_TIMEZONE };
}

export function exportSnapshot(origin: string) {
  const catalog = loadCatalog(origin);
  const units = catalog.units.map((unit) => unitDetail(unit, catalog));
  const certifications = units.reduce((total, unit) => total + unit.certifications.length, 0);
  return {
    ...envelope(catalog.today),
    generatedAt: new Date().toISOString(),
    counts: {
      units: units.length,
      components: catalog.components.length,
      certifications,
      attachments: catalog.documents.length,
    },
    units,
  };
}

export function listUnitsPayload(query: UnitListQuery, origin: string) {
  const catalog = loadCatalog(origin);
  const units = filterUnits(catalog, query).map((unit) => unitSummary(unit, catalog));
  return { ...envelope(catalog.today), count: units.length, units };
}

export function unitPayload(id: string, origin: string) {
  const catalog = loadCatalog(origin);
  const unit = catalog.units.find((item) => item.id === id);
  if (!unit) return null;
  return { ...envelope(catalog.today), unit: unitDetail(unit, catalog) };
}

export function listCertificationsPayload(query: CertListQuery, origin: string) {
  const catalog = loadCatalog(origin);
  const certifications: ApiCertification[] = [];
  for (const unit of catalog.units) {
    if (query.unitId && unit.id !== query.unitId) continue;
    if (query.category && unit.category !== query.category) continue;
    for (const cert of certificationsFor(unit, catalog)) {
      if (!query.includeInapplicable && !cert.applies) continue;
      if (query.kind && cert.kind !== query.kind) continue;
      if (query.componentId && cert.componentId !== query.componentId) continue;
      if (query.status && !recordMatchesStatus(cert.bucket, cert.dateStatus, query.status)) continue;
      if ((query.expiresBefore || query.expiresAfter) && !cert.expiresOn) continue;
      if (query.expiresBefore && cert.expiresOn && cert.expiresOn > query.expiresBefore) continue;
      if (query.expiresAfter && cert.expiresOn && cert.expiresOn < query.expiresAfter) continue;
      if (!certMatchesQuery(unit, cert, query.q)) continue;
      certifications.push(cert);
    }
  }
  return { ...envelope(catalog.today), count: certifications.length, certifications };
}
