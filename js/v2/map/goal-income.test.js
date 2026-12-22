import test from "node:test";
import assert from "node:assert/strict";
import {
  annualGoal,
  formatYearlyIncomeRange,
  goalIncomeRange,
  readExistingIncomeRange,
  rolePayBand
} from "./goal-income.js";

test("yearly pay is always a range with /yr, never one number or per year", () => {
  const text = formatYearlyIncomeRange(55000, 55000, "$");
  assert.match(text, /–/);
  assert.match(text, /\/yr$/);
  assert.doesNotMatch(text, /per year/i);
  const [left, right] = text.replace("/yr", "").split("–");
  assert.notEqual(left, right);
});

test("dental assistant in a US city uses a dollar range", () => {
  const text = goalIncomeRange(
    { title: "Become a dental assistant" },
    { city: "Austin", region: "Texas", country: "United States" }
  );
  assert.equal(text, "$38k–$62k/yr");
});

test("the same role in London uses pounds and a city bump", () => {
  const text = goalIncomeRange({ title: "Dental assistant" }, { city: "London", country: "United Kingdom" });
  assert.match(text, /^£/);
  assert.match(text, /–/);
  assert.match(text, /\/yr$/);
  assert.notEqual(text, goalIncomeRange({ title: "Dental assistant" }, { country: "United Kingdom" }));
});

test("an existing yearly range on the path is kept and normalized", () => {
  assert.equal(readExistingIncomeRange("$55k-$75k a year"), "$55k–$75k/yr");
  assert.equal(goalIncomeRange({ title: "Nurse", income: "$55k–$75k per year" }, null), "$55k–$75k/yr");
});

test("source rates keep their unit while the goal shows annual earnings", () => {
  assert.equal(readExistingIncomeRange("$14-18/hr"), "$14–$18/hr");
  assert.equal(readExistingIncomeRange("$13-16/hr"), "$13–$16/hr");
  assert.equal(readExistingIncomeRange("$400-$800/mo"), "$400–$800/mo");
  assert.equal(readExistingIncomeRange("$18–$22 per hour"), "$18–$22/hr");
  assert.equal(readExistingIncomeRange("$15-$20 an hour"), "$15–$20/hr");
  assert.equal(readExistingIncomeRange("$2500-$3200/month"), "$2,500–$3,200/mo");
  assert.equal(goalIncomeRange({ title: "Cashier", income: "$14-18/hr" }, null), "$29.1k–$37.4k/yr");
});

test("the goal annualizes the selected rate and states the assumed schedule", () => {
  assert.deepEqual(annualGoal({ income: "$15–$17/hour to start" }), { amount: "$31.2k–$35.4k/yr", basis: "40 hr/wk" });
  assert.deepEqual(annualGoal({ income: "$60–$100/day cash" }), { amount: "$15.6k–$26k/yr", basis: "5 days/wk" });
  assert.deepEqual(annualGoal({ income: "$15–$17/hr at 20 hrs/week" }), { amount: "$15.6k–$17.7k/yr", basis: "20 hr/wk" });
  assert.equal(goalIncomeRange({ income: "£2,500/month" }), "£30k/yr");
  assert.equal(goalIncomeRange({ income: "€500/week" }), "€26k/yr");
  assert.equal(goalIncomeRange({ income: "$55,000/year" }), "$55k/yr");
});

test("a mission without pay does not get an invented salary", () => {
  for (const income of ["", "Stability first", "10–20 weeks", "$0", "$200/mo savings", "$100 per project"]) {
    assert.equal(annualGoal({ title: "Secure housing", income }), null);
  }
  assert.equal(annualGoal({ title: "Visit the dentist", ideaType: "Stability" }), null);
});

test("comma amounts parse as full dollars and render with commas", () => {
  assert.equal(readExistingIncomeRange("$2,000-$3,000/mo"), "$2,000–$3,000/mo");
  assert.equal(readExistingIncomeRange("$2,000 to $3,000/mo"), "$2,000–$3,000/mo");
  assert.equal(readExistingIncomeRange("$1,200–$1,800/wk"), "$1,200–$1,800/wk");
});

test("bare word hours does not turn a weekly amount into hourly", () => {
  assert.equal(readExistingIncomeRange("$400/wk for 10 hours"), "$400/wk");
  assert.equal(readExistingIncomeRange("$400-$600/wk (~20 hours)"), "$400–$600/wk");
});

test("dollar rate wins over a leading hours count", () => {
  assert.equal(readExistingIncomeRange("20 hours/week at $18/hr"), "$18/hr");
  assert.equal(readExistingIncomeRange("20 hours a week at $15-$20 an hour"), "$15–$20/hr");
});

test("role bands stay ordered low to high", () => {
  const band = rolePayBand("software engineer");
  assert.ok(band.low < band.high);
});
