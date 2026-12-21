import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { GET as getCertifications } from "../app/api/v1/certifications/route";
import { GET as getExport, HEAD as headExport } from "../app/api/v1/export/route";
import { GET as getFile } from "../app/api/v1/files/[id]/route";
import { GET as getUnit } from "../app/api/v1/units/[id]/route";
import { GET as getUnits } from "../app/api/v1/units/route";
import * as certificationRoute from "../app/api/v1/certifications/route";
import * as exportRoute from "../app/api/v1/export/route";
import * as fileRoute from "../app/api/v1/files/[id]/route";
import * as unitRoute from "../app/api/v1/units/[id]/route";
import * as unitsRoute from "../app/api/v1/units/route";
import { apiKeysMatch } from "../lib/api-auth";
import { closeDb, getDb } from "../lib/db";
import { todayISO } from "../lib/dates";
import { resolveStoredUpload } from "../lib/uploads";
import { proxy } from "../proxy";

const KEY = "test-api-key";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rr-api-"));
const previous = {
  DATA_DIR: process.env.DATA_DIR,
  API_KEY: process.env.API_KEY,
};

function restoreEnv(name: keyof typeof previous) {
  const value = previous[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function addDays(iso: string, days: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function request(url: string, headers?: Record<string, string>, method = "GET") {
  return new NextRequest(url, { method, headers });
}

function authed(url: string, extra?: Record<string, string>) {
  return request(url, { authorization: `Bearer ${KEY}`, ...extra });
}

async function readJson(response: Response) {
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("read-only cert API", { concurrency: false }, () => {
  const today = todayISO();
  const expiredOn = addDays(today, -10);
  const dueSoon = addDays(today, 15);
  const dueMid = addDays(today, 45);
  const currentOn = addDays(today, 200);

  before(() => {
    process.env.DATA_DIR = dir;
    process.env.API_KEY = KEY;
    closeDb();
    const db = getDb();
    const now = "2026-01-01T00:00:00.000Z";
    const insertUnit = db.prepare(`
      INSERT INTO units (
        id, number, category, plate, slick_back,
        registration_exp, registration_raw, registration_status, registration_note,
        state_inspection_exp, state_inspection_raw, state_inspection_status, state_inspection_note,
        annual_exp, annual_raw, annual_status, annual_note,
        notes, source_sheet, source_row, created_at, updated_at
      ) VALUES (
        @id, @number, @category, @plate, @slick_back,
        @registration_exp, @registration_raw, @registration_status, @registration_note,
        @state_inspection_exp, @state_inspection_raw, @state_inspection_status, @state_inspection_note,
        @annual_exp, @annual_raw, @annual_status, @annual_note,
        @notes, @source_sheet, @source_row, @created_at, @updated_at
      )
    `);
    insertUnit.run({
      id: "unit-101",
      number: "101",
      category: "winch_truck",
      plate: "ABC123",
      slick_back: 1,
      registration_exp: expiredOn,
      registration_raw: null,
      registration_status: "ok",
      registration_note: null,
      state_inspection_exp: dueSoon,
      state_inspection_raw: null,
      state_inspection_status: "ok",
      state_inspection_note: null,
      annual_exp: null,
      annual_raw: null,
      annual_status: "na",
      annual_note: null,
      notes: "yard winch",
      source_sheet: "Winch Trucks",
      source_row: 2,
      created_at: now,
      updated_at: now,
    });
    insertUnit.run({
      id: "unit-c1",
      number: "C1",
      category: "crane",
      plate: null,
      slick_back: 0,
      registration_exp: null,
      registration_raw: null,
      registration_status: "na",
      registration_note: null,
      state_inspection_exp: null,
      state_inspection_raw: null,
      state_inspection_status: "na",
      state_inspection_note: null,
      annual_exp: currentOn,
      annual_raw: null,
      annual_status: "ok",
      annual_note: null,
      notes: "",
      source_sheet: "Crane",
      source_row: 3,
      created_at: now,
      updated_at: now,
    });
    insertUnit.run({
      id: "unit-p1",
      number: "P1",
      category: "pickup",
      plate: "PK9",
      slick_back: 0,
      registration_exp: null,
      registration_raw: null,
      registration_status: "missing",
      registration_note: null,
      state_inspection_exp: null,
      state_inspection_raw: null,
      state_inspection_status: "missing",
      state_inspection_note: null,
      annual_exp: null,
      annual_raw: null,
      annual_status: "na",
      annual_note: null,
      notes: "",
      source_sheet: "Pickups",
      source_row: 4,
      created_at: now,
      updated_at: now,
    });
    db.prepare(`
      INSERT INTO components (
        id, unit_id, label, serial, size, expiration, expiration_raw, expiration_status,
        expiration_note, notes, sort_order, source_row, created_at, updated_at
      ) VALUES (
        'line-101', 'unit-101', 'Main line', 'SN-9', '5/8', @expiration, null, 'ok',
        null, '', 0, 5, @created_at, @updated_at
      )
    `).run({ expiration: dueMid, created_at: now, updated_at: now });

    const uploads = path.join(dir, "uploads");
    fs.writeFileSync(path.join(uploads, "doc-reg.jpg"), "cert-photo-bytes");
    fs.writeFileSync(path.join(uploads, "doc-line.pdf"), "%PDF-1.4 line");
    fs.writeFileSync(path.join(dir, "secret.txt"), "secret-outside");
    fs.symlinkSync(path.join(dir, "secret.txt"), path.join(uploads, "linked.jpg"));

    const insertDoc = db.prepare(`
      INSERT INTO documents (
        id, unit_id, component_id, cert_kind, original_name, stored_name, mime, size_bytes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertDoc.run("doc-reg", "unit-101", null, "registration", "reg\nphoto.jpg", "doc-reg.jpg", "image/jpeg", 16, now);
    insertDoc.run("doc-line", "unit-101", "line-101", "line", "line.pdf", "doc-line.pdf", "application/pdf", 12, now);
    insertDoc.run("doc-escape", "unit-101", null, "annual", "secret.txt", "../../secret.txt", "text/plain", 14, now);
    insertDoc.run("doc-link", "unit-101", null, "state_inspection", "linked.jpg", "linked.jpg", "image/jpeg", 14, now);
  });

  after(() => {
    closeDb();
    restoreEnv("DATA_DIR");
    restoreEnv("API_KEY");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("compares keys in constant time and accepts bearer or X-API-Key", () => {
    assert.equal(apiKeysMatch(KEY, KEY), true);
    assert.equal(apiKeysMatch("short", "a-much-longer-key"), false);
    assert.equal("POST" in exportRoute, false);
    assert.equal("PUT" in unitsRoute, false);
    assert.equal("DELETE" in unitRoute, false);
    assert.equal("PATCH" in certificationRoute, false);
    assert.equal("POST" in fileRoute, false);
    assert.equal(typeof exportRoute.GET, "function");
    assert.equal(typeof exportRoute.HEAD, "function");
  });

  test("proxy lets /api/v1 through and still guards the yard", () => {
    const api = proxy(request("https://yard.test/api/v1/export"));
    assert.equal(api.headers.get("location"), null);
    const file = proxy(request("https://yard.test/api/v1/files/doc-reg"));
    assert.equal(file.headers.get("location"), null);
    const yard = proxy(request("https://yard.test/units/unit-101"));
    assert.equal(new URL(yard.headers.get("location") ?? "", "https://yard.test").pathname, "/login");
    const lookalike = proxy(request("https://yard.test/api/v1-export"));
    assert.equal(new URL(lookalike.headers.get("location") ?? "", "https://yard.test").pathname, "/login");
  });

  test("fails closed when the key is missing, wrong, or unset", async () => {
    const missing = await readJson(await getExport(request("http://yard.test/api/v1/export")));
    assert.equal(missing.status, 401);
    assert.equal(missing.body.error, "Unauthorized");

    const wrong = await readJson(
      await getExport(request("http://yard.test/api/v1/export", { authorization: "Bearer nope" })),
    );
    assert.equal(wrong.status, 401);

    const headerWins = await readJson(
      await getExport(
        request("http://yard.test/api/v1/export", {
          authorization: "Bearer nope",
          "x-api-key": KEY,
        }),
      ),
    );
    assert.equal(headerWins.status, 401);

    const cookieOnly = await readJson(
      await getUnits(request("http://yard.test/api/v1/units", { cookie: "rr_session=not-a-session" })),
    );
    assert.equal(cookieOnly.status, 401);

    const saved = process.env.API_KEY;
    try {
      process.env.API_KEY = "";
      const empty = await readJson(await getExport(authed("http://yard.test/api/v1/export")));
      assert.equal(empty.status, 503);
      assert.equal(empty.body.error, "API key is not configured");
      delete process.env.API_KEY;
      const unset = await readJson(await getUnits(authed("http://yard.test/api/v1/units")));
      assert.equal(unset.status, 503);
    } finally {
      process.env.API_KEY = saved;
    }
  });

  test("export returns the fleet, computed status, and download paths", async () => {
    const { status, body } = await readJson(
      await getExport(
        authed("http://yard.test/api/v1/export", { "x-forwarded-proto": "https" }),
      ),
    );
    assert.equal(status, 200);
    assert.equal(body.apiVersion, 1);
    assert.equal(body.timezone, "America/Chicago");
    assert.equal(body.today, today);
    const counts = body.counts as { units: number; components: number; attachments: number };
    assert.equal(counts.units, 3);
    assert.equal(counts.components, 1);
    assert.equal(counts.attachments, 4);
    const units = body.units as Array<{
      id: string;
      summary: { lifecycle: string; bucket: string };
      certifications: Array<{
        kind: string;
        applies: boolean;
        lifecycle: string;
        dateStatus: string;
        expiresOn: string | null;
        attachments: Array<{ path: string; url: string; id: string }>;
      }>;
    }>;
    const winch = units.find((unit) => unit.id === "unit-101");
    assert.ok(winch);
    assert.equal(winch.summary.lifecycle, "expired");
    assert.equal(winch.summary.bucket, "expired");
    const registration = winch.certifications.find((cert) => cert.kind === "registration");
    assert.equal(registration?.lifecycle, "expired");
    assert.equal(registration?.dateStatus, "ok");
    assert.equal(registration?.expiresOn, expiredOn);
    assert.equal(registration?.attachments[0]?.path, "/api/v1/files/doc-reg");
    assert.equal(registration?.attachments[0]?.url, "https://yard.test/api/v1/files/doc-reg");
    const annual = winch.certifications.find((cert) => cert.kind === "annual");
    assert.equal(annual?.applies, false);
    const line = winch.certifications.find((cert) => cert.kind === "line");
    assert.equal(line?.lifecycle, "expiring");
    assert.equal(line?.attachments[0]?.path, "/api/v1/files/doc-line");

    const head = await headExport(request("http://yard.test/api/v1/export", { authorization: `Bearer ${KEY}` }, "HEAD"));
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    assert.match(head.headers.get("content-type") ?? "", /application\/json/);
  });

  test("lists and filters units, and returns one unit", async () => {
    const all = await readJson(await getUnits(authed("http://yard.test/api/v1/units")));
    assert.equal(all.status, 200);
    assert.equal(all.body.count, 3);

    const expired = await readJson(await getUnits(authed("http://yard.test/api/v1/units?status=expired")));
    assert.deepEqual((expired.body.units as Array<{ id: string }>).map((unit) => unit.id), ["unit-101"]);

    const valid = await readJson(await getUnits(authed("http://yard.test/api/v1/units?status=valid&category=crane")));
    assert.deepEqual((valid.body.units as Array<{ id: string }>).map((unit) => unit.id), ["unit-c1"]);

    const search = await readJson(await getUnits(authed("http://yard.test/api/v1/units?q=SN-9")));
    assert.equal((search.body.units as Array<{ number: string }>)[0]?.number, "101");

    const plate = await readJson(await getUnits(authed("http://yard.test/api/v1/units?plate=abc&slickBack=true&number=101")));
    assert.equal(plate.body.count, 1);

    const missing = await readJson(await getUnits(authed("http://yard.test/api/v1/units?status=missing&category=pickup")));
    assert.equal((missing.body.units as Array<{ id: string }>)[0]?.id, "unit-p1");

    const bad = await readJson(await getUnits(authed("http://yard.test/api/v1/units?status=nope&category=boat")));
    assert.equal(bad.status, 400);

    const xApi = await readJson(
      await getUnit(request("http://yard.test/api/v1/units/unit-c1", { "x-api-key": KEY }), {
        params: Promise.resolve({ id: "unit-c1" }),
      }),
    );
    assert.equal(xApi.status, 200);
    const unit = xApi.body.unit as { category: string; certifications: Array<{ kind: string; lifecycle: string }> };
    assert.equal(unit.category, "crane");
    assert.equal(unit.certifications.find((cert) => cert.kind === "annual")?.lifecycle, "valid");

    const absent = await readJson(
      await getUnit(authed("http://yard.test/api/v1/units/missing"), { params: Promise.resolve({ id: "missing" }) }),
    );
    assert.equal(absent.status, 404);
    assert.equal(absent.body.error, "Not found");
  });

  test("lists certification records with status and expiry filters", async () => {
    const lines = await readJson(await getCertifications(authed("http://yard.test/api/v1/certifications?kind=line&unitId=unit-101")));
    assert.equal(lines.status, 200);
    assert.equal(lines.body.count, 1);
    const line = (lines.body.certifications as Array<{ serial: string; bucket: string }>)[0];
    assert.equal(line.serial, "SN-9");
    assert.equal(line.bucket, "d60");

    const overdue = await readJson(
      await getCertifications(authed(`http://yard.test/api/v1/certifications?expiresBefore=${today}&status=expired`)),
    );
    assert.equal(overdue.body.count, 1);
    assert.equal((overdue.body.certifications as Array<{ id: string }>)[0]?.id, "unit-101:registration");

    const hidden = await readJson(
      await getCertifications(authed("http://yard.test/api/v1/certifications?kind=annual&category=winch_truck")),
    );
    assert.equal(hidden.body.count, 0);
    const shown = await readJson(
      await getCertifications(
        authed("http://yard.test/api/v1/certifications?kind=annual&category=winch_truck&includeInapplicable=1"),
      ),
    );
    assert.equal(shown.body.count, 1);
    assert.equal((shown.body.certifications as Array<{ applies: boolean }>)[0]?.applies, false);

    const badDate = await readJson(
      await getCertifications(authed("http://yard.test/api/v1/certifications?expiresAfter=2026-13-40")),
    );
    assert.equal(badDate.status, 400);
  });

  test("streams a stored file and refuses paths that leave the upload directory", async () => {
    assert.equal(resolveStoredUpload("../../secret.txt"), null);
    assert.equal(resolveStoredUpload("linked.jpg"), null);
    assert.ok(resolveStoredUpload("doc-reg.jpg")?.endsWith(`${path.sep}doc-reg.jpg`));

    const photo = await getFile(authed("http://yard.test/api/v1/files/doc-reg"), {
      params: Promise.resolve({ id: "doc-reg" }),
    });
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get("content-type"), "image/jpeg");
    assert.equal(Buffer.from(await photo.arrayBuffer()).toString(), "cert-photo-bytes");
    assert.match(photo.headers.get("content-disposition") ?? "", /inline;/);
    assert.doesNotMatch(photo.headers.get("content-disposition") ?? "", /\n/);

    const download = await getFile(authed("http://yard.test/api/v1/files/doc-line?download=1"), {
      params: Promise.resolve({ id: "doc-line" }),
    });
    assert.match(download.headers.get("content-disposition") ?? "", /attachment;/);
    assert.equal(Buffer.from(await download.arrayBuffer()).toString(), "%PDF-1.4 line");

    const escaped = await readJson(
      await getFile(authed("http://yard.test/api/v1/files/doc-escape"), {
        params: Promise.resolve({ id: "doc-escape" }),
      }),
    );
    assert.equal(escaped.status, 404);
    assert.equal(JSON.stringify(escaped.body).includes("secret-outside"), false);

    const linked = await readJson(
      await getFile(authed("http://yard.test/api/v1/files/doc-link"), {
        params: Promise.resolve({ id: "doc-link" }),
      }),
    );
    assert.equal(linked.status, 404);
    assert.equal(JSON.stringify(linked.body).includes("secret-outside"), false);

    const absent = await readJson(
      await getFile(authed("http://yard.test/api/v1/files/nope"), { params: Promise.resolve({ id: "nope" }) }),
    );
    assert.equal(absent.status, 404);
  });
});
