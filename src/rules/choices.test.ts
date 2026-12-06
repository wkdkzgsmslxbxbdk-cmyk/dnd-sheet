// "Sleeping" choices: picks of a race / subrace / class / feat the character no longer has.
import { describe, expect, it } from "vitest";
import { blankCharacter, type Character } from "./character";
import { derive } from "./derive";
import { choiceKey } from "./effects";
import { defaultSubrace, staleChoices, staleOwners } from "./choices";

const make = (p: Partial<Character>): Character => ({ ...blankCharacter(), ...p });
const prune = (c: Character) => {
  const stale = staleChoices(c, derive(c));
  for (const s of stale) delete c.choices[s.key];
  return stale;
};

describe("stale choices", () => {
  const variant = () =>
    make({
      raceId: "human",
      subraceId: "variant-human",
      classes: [{ classId: "monk", subclassId: "open-hand", level: 5, hpRolls: [] }],
      choices: {
        [choiceKey("variant-human-traits", 0)]: ["dex", "wis"],
        [choiceKey("variant-human-traits", 1)]: ["intimidation"],
        [choiceKey("variant-human-traits", 2)]: ["tavern-brawler"],
        [choiceKey("feat:tavern-brawler", 0)]: ["con"],
      },
    });

  it("an active variant human has nothing stale", () => {
    expect(staleChoices(variant(), derive(variant()))).toEqual([]);
  });

  it("variant → plain human → variant leaves no sleeping picks", () => {
    const c = variant();
    c.subraceId = null; // plain human
    const stale = prune(c);
    expect(stale.map((s) => s.key).sort()).toEqual(
      [choiceKey("feat:tavern-brawler", 0), choiceKey("variant-human-traits", 0), choiceKey("variant-human-traits", 1), choiceKey("variant-human-traits", 2)].sort(),
    );
    expect(staleOwners(stale)).toMatch(/Драчун/);
    expect(Object.keys(c.choices)).toEqual([]);
    // back to the variant: the old +1/+1, skill and feat don't come back on their own
    c.subraceId = "variant-human";
    const s = derive(c);
    expect(s.feats).toEqual([]);
    expect(s.skills.intimidation.prof).not.toBe("prof");
  });

  it("removing a class drops its feature picks and its Tasha toggles", () => {
    const c = make({
      classes: [
        { classId: "fighter", subclassId: null, level: 1, hpRolls: [] },
        { classId: "monk", subclassId: null, level: 3, hpRolls: [] },
      ],
      choices: { "fighter-fighting-style": ["fighter-fighting-style-defense"], "optional:monk": ["ki-fueled-attack"] },
    });
    expect(staleChoices(c, derive(c))).toEqual([]);
    c.classes = [c.classes[1]];
    expect(prune(c).map((s) => s.key)).toEqual(["fighter-fighting-style"]);
    expect(c.choices["optional:monk"]).toEqual(["ki-fueled-attack"]); // the monk is still there
  });

  it("keys the catalog doesn't know are kept (never delete what we can't explain)", () => {
    const c = make({ choices: { "something-from-an-old-version": ["x"] } });
    expect(staleChoices(c, derive(c))).toEqual([]);
  });
});

describe("default subrace", () => {
  it("is the SRD one, and none for a human (plain, not the variant)", () => {
    expect(defaultSubrace("human")).toBeNull();
    expect(defaultSubrace("dwarf")).toBe("hill-dwarf");
    expect(defaultSubrace("elf")).toBe("high-elf");
    expect(defaultSubrace("no-such-race")).toBeNull();
  });
});
