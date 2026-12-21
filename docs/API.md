# Read-only API

`/api/v1` is a JSON API for another app to import Terminal 331 certification data. It does not use the yard login. It cannot create, edit, or delete anything.

Dates are evaluated on the America/Chicago calendar, the same clock as the yard board.

## Authentication

Set `API_KEY` in the environment. On Fly.io that is a secret:

```bash
fly secrets set API_KEY="$(openssl rand -base64 32)" -a riggingcerttracker
```

If `API_KEY` is unset or empty, every `/api/v1` route returns **503**:

```json
{ "error": "API key is not configured" }
```

Send the key on each request, either way:

```bash
curl -s -H "Authorization: Bearer $API_KEY" https://riggingcerttracker.fly.dev/api/v1/export
curl -s -H "X-API-Key: $API_KEY" https://riggingcerttracker.fly.dev/api/v1/units
```

A missing or wrong key returns **401** `{ "error": "Unauthorized" }`. The comparison is constant-time. A yard session cookie is not accepted. When both headers are sent, `Authorization: Bearer` is the one that is checked.

`/api/v1/*` is not redirected to the HTML login page. Every other path still requires the yard session.

Only `GET` and `HEAD` are implemented. Any other method returns **405**.

## Status fields

Each certification has two different status values:

| Field | Meaning |
| --- | --- |
| `dateStatus` | How the date was stored: `ok` (a real date), `missing`, `na`, `unparsed`, or `suspicious`. `ok` means the date parsed. It does not mean the certificate is current. |
| `bucket` | The yard board bucket for today: `expired`, `d30` (1–30 days), `d60` (31–60), `d90` (61–90), `ok` (more than 90 days), `missing`, `review`, `na`. |
| `lifecycle` | A coarser label for importers: `valid`, `expiring`, `expired`, `missing`, `review`, `na`. `expiring` covers `d30`, `d60`, and `d90`. An unreadable date (`unparsed`) is `review`. |

`days` is the number of days until `expiresOn`. Negative means overdue. `null` when there is no usable date.

A unit `summary` is the most urgent tracked item on that unit, including a missing-lines warning when the category expects lines and none are on file.

## Endpoints

### `GET /api/v1/export`

The whole fleet in one response: every unit, every certification (registration, state inspection, annual, and each line), and attachment metadata.

```bash
curl -s -H "Authorization: Bearer $API_KEY" https://riggingcerttracker.fly.dev/api/v1/export
```

```json
{
  "apiVersion": 1,
  "generatedAt": "2026-12-21T18:00:00.000Z",
  "today": "2026-12-21",
  "timezone": "America/Chicago",
  "counts": { "units": 2, "components": 1, "certifications": 7, "attachments": 1 },
  "units": [
    {
      "id": "…",
      "number": "101",
      "category": "winch_truck",
      "categoryLabel": "Winch trucks",
      "plate": "ABC123",
      "slickBack": true,
      "notes": "",
      "linesExpected": true,
      "sourceSheet": "Winch Trucks",
      "sourceRow": 2,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-01-01T00:00:00.000Z",
      "summary": {
        "bucket": "expired",
        "lifecycle": "expired",
        "label": "Overdue",
        "days": -10,
        "kind": "registration",
        "itemLabel": "Registration"
      },
      "componentCount": 1,
      "attachmentCount": 1,
      "certifications": []
    }
  ]
}
```

`category` is one of `winch_truck`, `crane`, `forklift`, `tandem_pole`, `pickup`, `trailer`.

A certification looks like this:

```json
{
  "id": "unit-id:registration",
  "unitId": "unit-id",
  "unitNumber": "101",
  "category": "winch_truck",
  "categoryLabel": "Winch trucks",
  "kind": "registration",
  "label": "Registration",
  "applies": true,
  "componentId": null,
  "serial": null,
  "size": null,
  "notes": null,
  "sortOrder": null,
  "sourceRow": null,
  "expiresOn": "2026-12-11",
  "raw": null,
  "dateStatus": "ok",
  "note": null,
  "bucket": "expired",
  "lifecycle": "expired",
  "days": -10,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z",
  "attachments": [
    {
      "id": "doc-id",
      "unitId": "unit-id",
      "componentId": null,
      "certKind": "registration",
      "originalName": "reg.jpg",
      "mime": "image/jpeg",
      "sizeBytes": 12034,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "path": "/api/v1/files/doc-id",
      "url": "https://riggingcerttracker.fly.dev/api/v1/files/doc-id"
    }
  ]
}
```

`kind` is `registration`, `state_inspection`, `annual`, or `line`. Line records use the component id as `id` and `componentId`, and carry `serial`, `size`, `notes`, and `sortOrder`. `applies` is false when that category does not track the field (a forklift has no registration). Export still includes those rows so a sync does not drop stored values.

`path` is the relative download path. `url` is absolute, using the request host and `X-Forwarded-Proto` when it is `http` or `https`.

### `GET /api/v1/units`

Unit list without the certification arrays. Same unit fields as export, plus `count`.

| Query | |
| --- | --- |
| `q` or `search` | Unit number, plate, notes, category, line label, serial, or size. |
| `category` | Category id, or `all`. |
| `status` | See below. A unit matches when any tracked item matches. |
| `number` | Exact unit number. |
| `plate` | Case-insensitive substring. |
| `slickBack` | `true` or `false`. |

`status` uses the yard board windows:

| Value | Matches |
| --- | --- |
| `expired` | Overdue. |
| `d30` | Due within 30 days. |
| `d60` | Due within 60 days, including the 30-day list. |
| `d90`, `expiring` | Due within 90 days, including the 30- and 60-day lists. |
| `valid`, `current`, `ok` | Current, more than 90 days out. |
| `missing` | No date, or a date that could not be read. |
| `review` | Unreadable or a suspicious year. |
| `urgent` | Overdue, due within 30 days, or unreadable. |
| `na` | A tracked field marked not applicable. |
| `all` | No status filter. |

```bash
curl -s -H "Authorization: Bearer $API_KEY" \
  "https://riggingcerttracker.fly.dev/api/v1/units?category=winch_truck&status=expired&q=101"
```

An unknown `category`, `status`, or `slickBack` returns **400** `{ "error": "…" }`.

### `GET /api/v1/units/{id}`

One unit, including `certifications` (the same objects as export). **404** `{ "error": "Not found" }` when the id is unknown.

```bash
curl -s -H "X-API-Key: $API_KEY" https://riggingcerttracker.fly.dev/api/v1/units/UNIT_ID
```

### `GET /api/v1/certifications`

Flat list of certification records. Fields the category does not track are omitted unless `includeInapplicable=1`.

| Query | |
| --- | --- |
| `unitId` or `unit` | One unit id. |
| `category` | Category id. |
| `kind` | `registration`, `state_inspection`, `annual`, or `line`. |
| `componentId` | One line id. |
| `status` | Same values as the unit list. Applied to each record. |
| `q` or `search` | Unit number, plate, notes, label, serial, or size. |
| `expiresBefore`, `expiresAfter` | Inclusive `YYYY-MM-DD`. Records with no date are left out. |
| `includeInapplicable` | `1` or `true` to include fields that category does not track. |

```bash
curl -s -H "Authorization: Bearer $API_KEY" \
  "https://riggingcerttracker.fly.dev/api/v1/certifications?status=expiring&kind=line"
```

### `GET /api/v1/files/{id}`

Streams the stored photo or PDF. `Content-Type` is the stored mime type. `Content-Disposition` is `inline`, or `attachment` when `download=1`.

```bash
curl -L -H "Authorization: Bearer $API_KEY" \
  -o cert.jpg \
  "https://riggingcerttracker.fly.dev/api/v1/files/DOC_ID?download=1"
```

The file is read from `DATA_DIR/uploads`. Names that leave that directory, including symlinks, return **404**. A known document whose file is gone returns **404** `{ "error": "File missing on disk" }`.

## Errors

| Status | When |
| --- | --- |
| 400 | A query parameter is not valid. |
| 401 | The API key is missing or wrong. |
| 404 | That unit, document, or file is not available. |
| 405 | The method is not GET or HEAD. |
| 503 | `API_KEY` is unset or empty. |

Responses are JSON except the file bytes. JSON responses send `Cache-Control: private, no-store`.
