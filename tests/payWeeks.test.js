const test = require("node:test");
const assert = require("node:assert/strict");
const { payWeeks, weekPlans } = require("../dist/services/payWeeks");
const { payMonthOf, startedWeeks, weekSales } = require("../dist/miniapp/pay");

const spans = (year, month) => payWeeks({ year, month }).map(({ from, to, workdays }) => `${from.slice(8)}-${to.slice(8)}:${workdays}`);

test("the pay weeks are those of the payroll sheet, with its working days", () => {
  const october = spans(2026, 10);
  assert.deepEqual(october.slice(0, 2), ["01-05:4", "06-12:6"]);
  assert.deepEqual(october, ["01-05:4", "06-12:6", "13-19:6", "20-26:6", "27-31:5"]);
  assert.deepEqual(spans(2026, 9), ["01-07:6", "08-14:6", "15-21:6", "22-30:8"]);
  assert.deepEqual(spans(2026, 12), ["01-07:6", "08-14:6", "15-21:6", "22-31:9"]);
});

test("every day of every month is in exactly one week, and none is a stub", () => {
  for (let year = 2024; year <= 2030; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      const weeks = payWeeks({ year, month });
      const days = weeks.map(({ from, to }) => Number(to.slice(8)) - Number(from.slice(8)) + 1);
      assert.equal(days.reduce((sum, count) => sum + count, 0), new Date(Date.UTC(year, month, 0)).getUTCDate());
      assert.ok(days.every((count) => count >= 4 && count <= 10), `${year}-${month}: ${days}`);
      weeks.slice(1).forEach((week, index) => assert.equal(Number(week.from.slice(8)), Number(weeks[index].to.slice(8)) + 1));
    }
  }
});

test("a month's plan is shared out by working days", () => {
  assert.deepEqual(weekPlans(270_000_000, payWeeks({ year: 2026, month: 10 })), [40_000_000, 60_000_000, 60_000_000, 60_000_000, 50_000_000]);
});

test("sales are the manager's own won deals, by the local day they were closed", () => {
  const deal = (id, closedAt, over = {}) => ({ id, name: null, pipelineId: 1, statusId: 142, price: 1_000_000, responsibleUserId: 5, updatedAt: new Date(), closedAt: closedAt && new Date(closedAt), ...over });
  const weeks = payWeeks({ year: 2026, month: 12 });
  const sales = weekSales([
    deal(1, "2026-12-07T18:59:00Z"),
    deal(2, "2026-12-07T19:01:00Z", { price: 2_000_000 }), // already the 8th in Almaty
    deal(2, "2026-12-07T19:01:00Z", { price: 2_000_000 }), // listed twice
    deal(3, "2026-12-23T10:00:00Z", { statusId: 143 }),
    deal(4, "2026-12-23T10:00:00Z", { responsibleUserId: 6 }),
    deal(5, "2026-12-23T10:00:00Z", { price: null }),
    deal(6, null),
  ], 5, weeks);
  assert.deepEqual(sales, [1_000_000, 2_000_000, 0, 0]);
});

test("only weeks that have begun are shown, and January looks back to December", () => {
  const weeks = payWeeks({ year: 2026, month: 12 });
  assert.equal(startedWeeks(weeks, new Date("2026-12-21T18:00:00Z")).length, 3);
  assert.equal(startedWeeks(weeks, new Date("2026-12-21T19:30:00Z")).length, 4, "midnight is Almaty's");
  assert.deepEqual(payMonthOf("previous", new Date("2027-01-01T05:00:00Z")), { year: 2026, month: 12 });
  assert.deepEqual(payMonthOf("current", new Date("2026-12-31T20:00:00Z")), { year: 2027, month: 1 });
});
