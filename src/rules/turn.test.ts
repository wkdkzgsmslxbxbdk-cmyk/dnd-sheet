import { describe, expect, it } from "vitest";
import { addAction, attackStep, economyBlocked, spendEconomy, type Turn } from "./turn";

describe("turn economy", () => {
  it("a spent slot blocks the same economy until a new turn", () => {
    const t: Turn = {};
    expect(economyBlocked(t, "bonus")).toBeNull();
    spendEconomy(t, "bonus", "Шквал ударов");
    expect(economyBlocked(t, "bonus")).toBe("бонусное уже потрачено: Шквал ударов");
    expect(economyBlocked(t, "action")).toBeNull();
    expect(economyBlocked(t, "reaction")).toBeNull();
    expect(economyBlocked(t, "none")).toBeNull();
    spendEconomy(t, "reaction", "Отражение снарядов");
    expect(economyBlocked(t, "reaction")).toMatch(/^реакция уже потрачена/);
  });

  it("Action Surge gives one more action, then it is spent again", () => {
    const t: Turn = {};
    attackStep(t, 2);
    attackStep(t, 2);
    expect(economyBlocked(t, "action")).toMatch(/^действие уже потрачено/);
    addAction(t);
    expect(economyBlocked(t, "action")).toBeNull();
    spendEconomy(t, "action", "Рывок");
    expect(economyBlocked(t, "action")).toMatch(/Атака, Рывок/);
  });

  it("attacks after the action is spent don't count in the turn", () => {
    const t: Turn = {};
    spendEconomy(t, "action", "Уклонение");
    const s = attackStep(t, 2);
    expect(s.from).toBe("none");
    expect(t.attacks).toBeUndefined();
    expect(t.action).toBe("Уклонение");
  });

  it("granted attacks (Flurry) still roll after the Attack action is over", () => {
    const t: Turn = {};
    attackStep(t, 1);
    t.pool = { label: "Шквал ударов", left: 2 };
    expect(attackStep(t, 1).from).toBe("pool");
    expect(attackStep(t, 1).from).toBe("pool");
    expect(attackStep(t, 1).from).toBe("none");
  });
});