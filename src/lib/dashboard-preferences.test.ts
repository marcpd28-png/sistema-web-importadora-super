import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_DASHBOARD_PREFERENCES,
  DEFAULT_DASHBOARD_WIDGETS,
  parseDashboardPreferences,
} from "./dashboard-preferences";

test("missing or malformed preferences return independent widget defaults", () => {
  for (const raw of [null, "", "{", "null", "false", "42", '"text"']) {
    const result = parseDashboardPreferences(raw);
    assert.deepEqual(result, DEFAULT_DASHBOARD_PREFERENCES);
    assert.notStrictEqual(result.widgets, DEFAULT_DASHBOARD_WIDGETS);
    result.widgets.forEach((widget, index) => {
      assert.notStrictEqual(widget, DEFAULT_DASHBOARD_WIDGETS[index]);
    });
  }
});

test("saved widgets use the first match, retain defaults and renumber sorted positions", () => {
  const result = parseDashboardPreferences(JSON.stringify({
    version: 99,
    density: "compact",
    columns: "three",
    widgets: [
      null, false, 1, "qr_scans",
      { id: "unknown", enabled: false, order: -100 },
      { id: "top_quoted", enabled: false, order: -2 },
      { id: "qr_scans", enabled: false, order: 50 },
      { id: "qr_scans", enabled: true, order: -3 },
      { id: "quotes_total", enabled: "false", order: "-1" },
    ],
  }));
  assert.equal(result.version, 2);
  assert.equal(result.density, "compact");
  assert.equal(result.columns, "three");
  assert.deepEqual(result.widgets.map(({ id }) => id), [
    "top_quoted", "quotes_total", "top_scanned", "coupon_bar", "payment_donut",
    "influencer_donut", "discount_donut", "promo_table", "advanced_funnel",
    "advanced_category", "advanced_quotes_orders", "advanced_promoters",
    "advanced_heatmap", "qr_scans",
  ]);
  assert.deepEqual(result.widgets.map(({ order }) => order), Array.from({ length: 14 }, (_, i) => i));
  assert.equal(result.widgets[0].enabled, false);
  assert.equal(result.widgets[1].enabled, true);
  assert.equal(result.widgets[13].enabled, false);
});

test("legacy widgets load only when the current preference is not an object", () => {
  const legacy = JSON.stringify([{ id: "qr_scans", enabled: false }]);
  for (const raw of [null, "", "null", "false", "42"]) {
    assert.equal(parseDashboardPreferences(raw, legacy).widgets[0].enabled, false);
  }
  // Existing arrays count as objects; damaged JSON does not fall back to legacy.
  for (const raw of ["{}", "[]", "{"]) {
    assert.deepEqual(parseDashboardPreferences(raw, legacy), DEFAULT_DASHBOARD_PREFERENCES);
  }
});

test("layout values and malformed legacy data preserve the existing fallbacks", () => {
  for (const columns of ["auto", "two", "three"]) {
    assert.equal(parseDashboardPreferences(JSON.stringify({ columns })).columns, columns);
  }
  for (const raw of ['{"widgets":{},"density":"dense","columns":4}', "[]"]) {
    assert.deepEqual(parseDashboardPreferences(raw), DEFAULT_DASHBOARD_PREFERENCES);
  }
  for (const legacy of ["{", "{}", "null"]) {
    assert.deepEqual(parseDashboardPreferences(null, legacy), DEFAULT_DASHBOARD_PREFERENCES);
  }
});

test("equal order values keep the default relative order and do not mutate saved input", () => {
  const saved = DEFAULT_DASHBOARD_WIDGETS.map((widget) => ({ ...widget, order: 0 })).reverse();
  const raw = JSON.stringify({ widgets: saved });
  assert.deepEqual(parseDashboardPreferences(raw).widgets, DEFAULT_DASHBOARD_WIDGETS);
  assert.equal(JSON.stringify({ widgets: saved }), raw);
});
