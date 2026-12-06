// The «Бой» tab as a turn screen: attacks mark the action, "Исп." spends resources and the bonus
// action, on-hit abilities come as chips in the attack roll, everything can be undone.
import { expect, test, type Page } from "@playwright/test";
import { expectNoGarbage, expectNoOverflow, seedCharacter, tab, waitRoll, watchErrors } from "./helpers";

const item = (uid: string, baseId: string) => ({ uid, baseId, magicId: null, custom: null, qty: 1, equipped: true, attuned: false });

const MONK = {
  id: "turn-monk",
  name: "Брат Ход",
  raceId: "human",
  subraceId: "variant-human",
  created: true,
  base: { str: 10, dex: 16, con: 13, int: 8, wis: 15, cha: 10 },
  classes: [{ classId: "monk", subclassId: "open-hand", level: 5, hpRolls: [] }],
  choices: { "variant-human-traits#0": ["dex", "wis"], "variant-human-traits#1": ["acrobatics"], "variant-human-traits#2": ["tough"] },
  hp: { current: 38, temp: 0, maxOverride: null },
};
const FIGHTER = {
  id: "turn-fighter",
  name: "Сэр Ход",
  raceId: "human",
  created: true,
  base: { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 10 },
  classes: [{ classId: "fighter", subclassId: "champion", level: 5, hpRolls: [] }],
  inventory: [item("i1", "longsword")],
  hp: { current: 44, temp: 0, maxOverride: null },
};
const ROGUE = {
  id: "turn-rogue",
  name: "Тень Ход",
  raceId: "human",
  created: true,
  base: { str: 8, dex: 16, con: 12, int: 10, wis: 12, cha: 14 },
  classes: [{ classId: "rogue", subclassId: "thief", level: 3, hpRolls: [] }],
  inventory: [item("i1", "rapier")],
  hp: { current: 20, temp: 0, maxOverride: null },
};

/** d20 always 13: no natural 1 hiding the chips, no crit changing the numbers */
async function steadyDice(page: Page) {
  // dice use crypto.getRandomValues: pin it (0.6 of the range → d20 = 13)
  await page.addInitScript(() => {
    crypto.getRandomValues = (<T extends ArrayBufferView | null>(a: T): T => {
      if (a instanceof Uint32Array) a.fill(Math.floor(0.6 * 2 ** 32));
      return a;
    }) as typeof crypto.getRandomValues;
    Math.random = () => 0.6;
  });
}

const slot = (page: Page, name: string) => page.locator(".turn-slot", { hasText: name });
const notice = (page: Page) => page.locator(".notice");

async function attackWith(page: Page, weapon: string) {
  await page.locator(".card", { has: page.locator("h2", { hasText: "Атаки" }) }).locator(".li.tap", { hasText: weapon }).click();
  return waitRoll(page);
}
async function closeRoll(page: Page) {
  await page.locator(".roll .box button", { hasText: "Закрыть" }).click();
  await expect(page.locator(".roll .box")).toHaveCount(0);
}
async function use(page: Page, key: string) {
  await page.locator(`.act-row[data-act="${key}"] button`).first().click();
}

test("monk: Attack ×2 → Flurry → Stunning Strike chip → new turn, with undo", async ({ page }) => {
  const errors = watchErrors(page);
  await steadyDice(page);
  await seedCharacter(page, MONK);
  await tab(page, "Бой");
  await expect(slot(page, "Действие")).toContainText("свободно");

  await attackWith(page, "Безоружный удар");
  await closeRoll(page);
  await expect(slot(page, "Действие")).toContainText("Атака 1/2");
  const box = await attackWith(page, "Безоружный удар");
  await expect(box).toContainText("Атака 2 из 2");
  // Open Hand Technique is only for Flurry strikes
  await expect(box.locator(".chip.rider", { hasText: "Ошеломляющий удар" })).toBeVisible();
  await expect(box.locator(".chip.rider", { hasText: "Ладонь" })).toHaveCount(0);
  await closeRoll(page);
  await expect(slot(page, "Действие")).toContainText("Атака 2/2");

  await use(page, "flurry-of-blows");
  await expect(notice(page)).toContainText("Шквал ударов · −1 ци · бонусное");
  await expect(slot(page, "Бонусное")).toContainText("Шквал ударов");
  await expect(page.locator(".turn .info-box")).toContainText("осталось 2 удара");
  await expect(page.locator('.act-row[data-act="flurry-of-blows"]')).toContainText("1 ци · 4/5");
  // the bonus action is spent: other bonus abilities are off and say why; the action is spent too
  const patient = page.locator('.act-row[data-act="patient-defense"]');
  await expect(patient.locator("button")).toBeDisabled();
  await expect(patient).toContainText("бонусное уже потрачено: Шквал ударов");
  await expect(page.locator('.act-row[data-act="flurry-of-blows"] button')).toBeDisabled();

  const flurry = await attackWith(page, "Безоружный удар");
  await expect(flurry).toContainText("Шквал ударов: бонусная атака");
  await flurry.locator(".chip.rider", { hasText: "Ошеломляющий удар" }).click();
  // Open Hand: three effects, one chip each, with the save they call for
  await expect(flurry.locator(".chip.rider", { hasText: "Ладонь: сбить с ног" })).toContainText("спас ЛОВ");
  await expect(flurry.locator(".chip.rider", { hasText: "Ладонь: оттолкнуть" })).toContainText("спас СИЛ");
  await expect(flurry.locator(".chip.rider", { hasText: "Ладонь: без реакций" })).toBeVisible();
  await flurry.locator(".chip.rider", { hasText: "Ладонь: оттолкнуть" }).click();
  await flurry.getByRole("button", { name: "Урон" }).click();
  const dmg = await waitRoll(page);
  await expect(dmg).toContainText("Урон: Безоружный удар");
  await expect(dmg).toContainText("спасбросок ТЕЛ Сл 14");
  await expect(dmg).toContainText("Ладонь: оттолкнуть: спасбросок СИЛ Сл 14 — провал: отталкиваете до 15 фт");
  await expect(notice(page)).toContainText("Ошеломляющий удар, Ладонь: оттолкнуть · −1 ци");
  await closeRoll(page);
  await expect(page.locator('.act-row[data-act="flurry-of-blows"]')).toContainText("1 ци · 3/5");
  await expect(page.locator(".turn .info-box")).toContainText("остался 1 удар");

  // reactions plate: Deflect Missiles is there
  await page.locator(".react-head").click();
  await expect(page.locator(".react-list")).toContainText("Отражение снарядов");
  await page.locator(".react-head").click();

  await page.locator(".turn button", { hasText: "Новый ход" }).click();
  for (const n of ["Действие", "Бонусное", "Реакция"]) await expect(slot(page, n)).toContainText("свободно");
  await notice(page).getByRole("button", { name: "Отменить" }).click();
  await expect(slot(page, "Бонусное")).toContainText("Шквал ударов");

  // on the Features tab an on-hit card explains where it is used instead of a dead button
  await tab(page, "Умения");
  await page.locator(".feat-filters .chip", { hasText: "По условию" }).click();
  const palm = page.locator(".act", { hasText: "Ладонь: сбить с ног" });
  await expect(palm).toContainText("Выбирается в броске атаки");
  await expect(palm.getByRole("button", { name: "Использовать" })).toHaveCount(0);
  await expect(palm.locator(".act-stat")).toContainText("Сл · спас ЛОВ");
  await expectNoOverflow(page, "combat turn");
  await expectNoGarbage(page, "combat turn");
  expect(errors).toEqual([]);
});

test("fighter: Attack ×2 → Action Surge → Attack again", async ({ page }) => {
  const errors = watchErrors(page);
  await steadyDice(page);
  await seedCharacter(page, FIGHTER);
  await tab(page, "Бой");
  await attackWith(page, "Длинный меч");
  await closeRoll(page);
  await attackWith(page, "Длинный меч");
  await closeRoll(page);
  await expect(slot(page, "Действие")).toContainText("Атака 2/2");
  await use(page, "action-surge-1-use");
  await expect(notice(page)).toContainText("Всплеск действий");
  await expect(slot(page, "Действие")).toContainText("Действие +1");
  const box = await attackWith(page, "Длинный меч");
  await expect(box).toContainText("Атака 1 из 2");
  await expect(box).not.toContainText("уже сделаны");
  await closeRoll(page);
  await expect(slot(page, "Действие")).toContainText("Атака ×2 1/2");
  // no surge left: the button is off
  await expect(page.locator('.act-row[data-act="action-surge-1-use"] button')).toBeDisabled();
  // Second Wind heals yourself with one more tap
  await use(page, "second-wind");
  const heal = await waitRoll(page);
  await expect(heal.getByRole("button", { name: /^Себе \+\d+ хитов$/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("rogue: Attack + Sneak Attack chip once per turn → Cunning Action", async ({ page }) => {
  const errors = watchErrors(page);
  await steadyDice(page);
  await seedCharacter(page, ROGUE);
  await tab(page, "Бой");
  const box = await attackWith(page, "Рапира");
  const sneak = box.locator(".chip.rider", { hasText: "Скрытая атака" });
  await expect(sneak).toContainText("2к6");
  await sneak.click();
  await box.getByRole("button", { name: "Урон" }).click();
  const dmg = await waitRoll(page);
  await expect(dmg).toContainText("Скрытая атака");
  await expect(dmg.locator(".faint").first()).toContainText("2к6");
  await closeRoll(page);
  // the second attack this turn: Sneak Attack already used
  const again = await attackWith(page, "Рапира");
  await expect(again.locator(".chip.rider", { hasText: "Скрытая атака" })).toBeDisabled();
  await expect(again).toContainText("уже сделаны");
  await closeRoll(page);

  await use(page, "cunning-action");
  await expect(slot(page, "Бонусное")).toContainText("Хитрое действие");

  // Features tab: filter to bonus actions, BG3-style cards with "Использовать"
  await tab(page, "Умения");
  await page.locator(".feat-filters .chip", { hasText: "Бонусное" }).click();
  const card = page.locator('.act[data-act="cunning-action"]');
  await expect(card).toContainText("Рывок, Отход или Засада");
  await expect(card.getByRole("button", { name: "Использовать" })).toBeVisible();
  await expect(card.locator(".act-book summary")).toContainText("Текст книги");
  await expectNoOverflow(page, "features filter");
  expect(errors).toEqual([]);
});
