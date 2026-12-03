import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { credentialsMatch } from "../lib/auth";
import { proxy } from "../proxy";
import {
  authSecret,
  readSession,
  renewedSessionToken,
  SESSION_COOKIE,
  SESSION_MAX_AGE_MS,
  SESSION_MAX_AGE_SECONDS,
  sessionCookieOptions,
  sessionNeedsRefresh,
  sessionUserAllowed,
  signSession,
} from "../lib/session";

const TEN_YEARS_MS = 1000 * 60 * 60 * 24 * 365 * 10;
const DAY_MS = 1000 * 60 * 60 * 24;
const ORIGINAL_ENV = {
  APP_USER: process.env.APP_USER,
  APP_PASSWORD: process.env.APP_PASSWORD,
  AUTH_SECRET: process.env.AUTH_SECRET,
};

function restoreEnv(name: keyof typeof ORIGINAL_ENV) {
  const value = ORIGINAL_ENV[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function signLegacy(username: string, exp: number) {
  const payload = Buffer.from(JSON.stringify({ u: username, exp })).toString("base64url");
  const sig = createHmac("sha256", authSecret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

describe("yard session", { concurrency: false }, () => {
  before(() => {
    process.env.APP_USER = "Terminal";
    process.env.APP_PASSWORD = "yard-secret";
    process.env.AUTH_SECRET = "test-secret-fixed-across-restarts";
  });

  after(() => {
    restoreEnv("APP_USER");
    restoreEnv("APP_PASSWORD");
    restoreEnv("AUTH_SECRET");
  });

  test("signed session lasts 10 years and refreshes after a day", () => {
    assert.equal(SESSION_MAX_AGE_MS, TEN_YEARS_MS);
    assert.equal(SESSION_MAX_AGE_SECONDS, TEN_YEARS_MS / 1000);
    assert.equal(sessionCookieOptions().maxAge, SESSION_MAX_AGE_SECONDS);

    const now = Date.UTC(2026, 0, 15);
    const token = signSession("Terminal", now);
    const session = readSession(token, now);
    assert.ok(session);
    assert.equal(session.exp, now + TEN_YEARS_MS);
    assert.equal(sessionNeedsRefresh(session, now), false);
    assert.equal(sessionNeedsRefresh(session, now + DAY_MS - 1), false);
    assert.equal(renewedSessionToken(session, now + DAY_MS - 1), null);

    assert.equal(sessionNeedsRefresh(session, now + DAY_MS), true);
    const renewed = renewedSessionToken(session, now + DAY_MS);
    assert.ok(renewed);
    assert.notEqual(renewed, token);
    const next = readSession(renewed, now + DAY_MS);
    assert.equal(next?.u, "Terminal");
    assert.equal(next?.exp, now + DAY_MS + TEN_YEARS_MS);
    assert.equal(sessionNeedsRefresh(next!, now + DAY_MS), false);

    assert.equal(readSession(token, now + TEN_YEARS_MS)?.u, "Terminal");
    assert.equal(readSession(token, now + TEN_YEARS_MS + 1), null);
  });

  test("a previous 30-day token stays valid and is renewed to 10 years", () => {
    const now = Date.UTC(2026, 5, 1);
    const legacy = signLegacy("Terminal", now + 20 * DAY_MS);
    const session = readSession(legacy, now);
    assert.equal(session?.u, "Terminal");
    assert.equal(sessionNeedsRefresh(session!, now), true);
    const renewed = renewedSessionToken(session!, now);
    assert.equal(readSession(renewed!, now)?.exp, now + TEN_YEARS_MS);
  });

  test("a bad signature is rejected", () => {
    const now = Date.UTC(2026, 0, 15);
    const token = signSession("Terminal", now);
    const dot = token.lastIndexOf(".");
    const flipped = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
    assert.notEqual(flipped.slice(dot + 1), token.slice(dot + 1));
    assert.equal(readSession(flipped, now), null);
    assert.equal(readSession(token, now)?.u, "Terminal");
  });

  test("the same secret still verifies the cookie after the secret helper is read again", () => {
    const token = signSession("Terminal", Date.UTC(2026, 2, 1));
    assert.equal(authSecret(), "test-secret-fixed-across-restarts");
    assert.equal(readSession(token, Date.UTC(2026, 2, 1))?.u, "Terminal");
  });

  test("username match ignores case and surrounding space", () => {
    assert.equal(credentialsMatch("terminal", "yard-secret"), true);
    assert.equal(credentialsMatch("TERMINAL", "yard-secret"), true);
    assert.equal(credentialsMatch("  Terminal  ", "yard-secret"), true);
    assert.equal(credentialsMatch("terminal", "Yard-secret"), false);
    assert.equal(credentialsMatch("someone", "yard-secret"), false);
    assert.equal(sessionUserAllowed("terminal", "Terminal"), true);
    assert.equal(sessionUserAllowed("other", "Terminal"), false);
  });

  test("proxy keeps a fresh session and renews one that is a day old", () => {
    const fresh = signSession("terminal");
    const freshRes = proxy(
      new NextRequest("https://yard.test/units", {
        headers: { cookie: `${SESSION_COOKIE}=${fresh}` },
      }),
    );
    assert.equal(freshRes.headers.get("location"), null);
    assert.equal(freshRes.cookies.get(SESSION_COOKIE), undefined);

    const stale = signSession("Terminal", Date.now() - DAY_MS - 1000);
    const staleRes = proxy(
      new NextRequest("https://yard.test/", {
        headers: { cookie: `${SESSION_COOKIE}=${stale}` },
      }),
    );
    const renewed = staleRes.cookies.get(SESSION_COOKIE);
    assert.ok(renewed);
    assert.notEqual(renewed.value, stale);
    const parsed = readSession(renewed.value);
    assert.equal(parsed?.u, "Terminal");
    assert.equal(sessionNeedsRefresh(parsed!), false);
    const setCookie = staleRes.headers.get("set-cookie") ?? "";
    assert.match(setCookie, new RegExp(`Max-Age=${SESSION_MAX_AGE_SECONDS}`, "i"));
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.doesNotMatch(setCookie, /Secure/i);
  });

  test("proxy sends an unknown user to login and lets the login page through", () => {
    const missing = proxy(new NextRequest("https://yard.test/units/abc"));
    const missingUrl = new URL(missing.headers.get("location") ?? "", "https://yard.test");
    assert.equal(missingUrl.pathname, "/login");
    assert.equal(missingUrl.searchParams.get("next"), "/units/abc");

    const intruder = signSession("intruder");
    const rejected = proxy(
      new NextRequest("https://yard.test/units", {
        headers: { cookie: `${SESSION_COOKIE}=${intruder}` },
      }),
    );
    assert.equal(new URL(rejected.headers.get("location") ?? "", "https://yard.test").pathname, "/login");

    const login = proxy(new NextRequest("https://yard.test/login"));
    assert.equal(login.headers.get("location"), null);
    assert.equal(login.cookies.get(SESSION_COOKIE), undefined);
  });
});
