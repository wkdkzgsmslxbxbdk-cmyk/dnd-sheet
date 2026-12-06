import { useMemo, useState } from "react";
import { actCards, ECONOMY_RU, type ActCard, type Economy } from "../../rules/acts";
import { ACTS } from "../../data/acts";
import { AbilityLine, ActCardView, CardsBlock, EcoBadge, mainEconomy } from "../Acts";
import type { Character } from "../../rules/character";
import { optionalKey, type Sheet } from "../../rules/derive";
import { ABILITIES, type Feature } from "../../rules/types";
import { catalog, skillById } from "../../data/catalog";
import { CHOICE_KINDS, choiceKey, countAt, type Effect, type EffectOwner } from "../../rules/effects";
import { useStore } from "../../state/store";
import { Sheet as Modal, RulesText, srcLabel, UntranslatedBadge } from "../common";

/** Features whose title is only a pointer ("Path feature", "Ability Score Improvement") are folded */
const isStub = (f: Feature) => /improvement-\d$|ability-score-improvement/.test(f.id) || /feature$/i.test(f.en);
const ABILITY_RU: Record<string, string> = { str: "СИЛ", dex: "ЛОВ", con: "ТЕЛ", int: "ИНТ", wis: "МДР", cha: "ХАР" };
const BOOK_RU: Record<string, string> = { srd: "SRD", phb: "КИ", xge: "Занатар", tce: "Таша", scag: "ППМ", eepc: "СЗ", vgm: "Воло", mtf: "Морденкайнен", dmg: "РМ" };
export const bookLabel = (s?: string) => (s ? BOOK_RU[s] ?? s : "");

/** What the race itself gives, so a race without traits (plain human) doesn't show an empty card */
export function raceSummary(c: Character): string[] {
  const race = catalog.races[c.raceId];
  if (!race) return [];
  const sub = c.subraceId ? catalog.subraces[c.subraceId] : null;
  const b: Partial<Record<string, number>> = { ...(sub?.replaceBonuses ? {} : race.bonuses) };
  for (const [k, v] of Object.entries(sub?.bonuses ?? {})) b[k] = (b[k] ?? 0) + (v ?? 0);
  if (race.bonusChoice) for (const a of c.raceBonusChoice) b[a] = (b[a] ?? 0) + race.bonusChoice.bonus;
  // picks made inside a trait (variant human: +1 to two abilities of your choice)
  const removed = new Set(sub?.removeTraits ?? []);
  for (const tid of [...race.traits.filter((t) => !removed.has(t)), ...(sub?.traits ?? [])])
    (catalog.traits[tid]?.effects ?? []).forEach((e, i) => {
      if (e.k === "abilityChoice") for (const a of c.choices[choiceKey(tid, i)] ?? []) b[a] = (b[a] ?? 0) + e.value;
    });
  const entries = ABILITIES.filter((a) => b[a]).map((a) => [a, b[a]!] as const);
  const out: string[] = [];
  if (entries.length === 6 && entries.every(([, v]) => v === entries[0][1])) out.push(`+${entries[0][1]} ко всем характеристикам`);
  else if (entries.length) out.push(entries.map(([a, v]) => `${ABILITY_RU[a]} ${v > 0 ? "+" : ""}${v}`).join(", "));
  if (race.bonusChoice && c.raceBonusChoice.length < race.bonusChoice.n) out.push(`ещё +${race.bonusChoice.bonus} к ${race.bonusChoice.n - c.raceBonusChoice.length} на выбор`);
  out.push(`скорость ${sub?.speed ?? race.speed} фт`);
  if (race.size) out.push(`размер: ${race.size.toLowerCase()}`);
  const langs = race.languages.map((l) => catalog.ref.languages.find((x) => x.id === l)?.name ?? l);
  const extra = (race.languageChoice?.n ?? 0) + (sub?.languageChoice?.n ?? 0);
  if (langs.length || extra) out.push(`языки: ${[...langs, ...(extra ? [`ещё ${extra} на выбор`] : [])].join(", ").toLowerCase()}`);
  return out;
}

const clevelOf = (c: Character, classId: string) => c.classes.find((e) => e.classId === classId)?.level ?? 0;

/** How many option picks are still missing on an owner (feature / trait / feat / background) */
export function pendingChoices(owner: { id: string; effects?: Effect[] }, c: Character): number {
  return (owner.effects ?? []).reduce((s, e, i) => (CHOICE_KINDS.has(e.k) ? s + Math.max(0, (e as { n: number }).n - (c.choices[choiceKey(owner.id, i)] ?? []).length) : s), 0);
}

export function FeaturesTab({ c, sheet }: { c: Character; sheet: Sheet }) {
  const update = useStore((s) => s.update);
  const [open, setOpen] = useState<{ f: Feature; classId: string } | null>(null);
  const [traitOpen, setTraitOpen] = useState<string | null>(null);
  const [featOpen, setFeatOpen] = useState<string | null>(null);
  const setChoice = (id: string, values: string[]) => update(c.id, (x) => (x.choices[id] = values));
  const [flt, setFlt] = useState<Filter>("all");
  const cards = useMemo(() => actCards(c, sheet, ACTS).filter((k) => !k.key.startsWith("base:")), [c, sheet]);
  const byKey = useMemo(() => {
    const m = new Map<string, ActCard[]>();
    for (const k of cards) m.set(k.key, [...(m.get(k.key) ?? []), k]);
    return m;
  }, [cards]);
  const of = (key: string) => byKey.get(key) ?? [];

  const optionIds = new Set(sheet.features.flatMap((f) => c.choices[f.feature.id] ?? []));  const visible = sheet.features.filter((f) => !optionIds.has(f.feature.id) && !isStub(f.feature));
  const byClass = new Map<string, typeof visible>();
  for (const f of visible) byClass.set(f.classId, [...(byClass.get(f.classId) ?? []), f]);

  const race = catalog.races[c.raceId];
  const bg = c.backgroundId ? catalog.backgrounds[c.backgroundId] : null;

  return (
    <>
      {sheet.toggles.length > 0 && (
        <div className="card">
          <h2>Состояния умений</h2>
          {sheet.toggles.map((t) => (
            <label key={t.id} className="li row" style={{ margin: 0 }}>
              <input type="checkbox" checked={!!c.toggles[t.id]} onChange={(e) => update(c.id, (x) => (x.toggles[t.id] = e.target.checked))} />
              <span className="grow">{t.name} <span className="faint">{t.source}</span></span>
            </label>
          ))}
          <div className="faint">Включите, когда умение активно, и его бонусы учтутся в листе.</div>
        </div>
      )}

      <FilterBar cards={cards} flt={flt} setFlt={setFlt} />
      {flt !== "all" && (
        <div className="card" data-filter={flt}>
          {(() => {
            const list = cards.filter((k) => inFilter(k.economy, flt));
            if (!list.length) return <div className="faint">Нет таких умений.</div>;
            return list.map((k) => <ActCardView key={k.id} card={k} c={c} sheet={sheet} />);
          })()}
        </div>
      )}
      {flt === "all" && (<>      {[...byClass.entries()].map(([classId, list]) => (
        <div className="card" key={classId}>
          <h2>{catalog.classes[classId]?.name}</h2>
          {(() => {
            const sorted = list.sort((a, b) => a.feature.level - b.feature.level);
            const row = ({ feature: f }: (typeof list)[number]) => {
              const picked = c.choices[f.id] ?? [];
              const need = needCount(f, c) - picked.length + pendingChoices(f, c);
              return (
                <AbilityLine
                  key={f.id}
                  name={f.name}
                  cards={of(f.id)}
                  lead={<span className="pill" style={{ marginRight: 6 }}>{f.level}</span>}
                  onClick={() => setOpen({ f, classId })}
                  after={
                    <>
                      {!f.tr && <UntranslatedBadge tr={false} />}
                      {picked.length > 0 && <span className="faint" style={{ maxWidth: 90, textAlign: "right" }}>{picked.map((p) => optionName(p)).join(", ")}</span>}
                      {need > 0 && <span className="pill warn">выбрать</span>}
                    </>
                  }
                />
              );
            };
            const isPassive = (f: Feature) => (mainEconomy(of(f.id)) ?? "passive") === "passive" && !(needCount(f, c) - (c.choices[f.id] ?? []).length + pendingChoices(f, c) > 0);
            const active = sorted.filter((x) => !isPassive(x.feature));
            const passive = sorted.filter((x) => isPassive(x.feature));
            return (
              <>
                <div className="list">{active.map(row)}</div>
                {passive.length > 0 && (
                  <details className="act-more">
                    <summary>Пассивные · {passive.length}</summary>
                    <div className="list">{passive.map(row)}</div>
                  </details>
                )}
              </>
            );
          })()}
          <OptionalFeatures classId={classId} c={c} />
        </div>
      ))}

      <div className="card">
        <h2>Раса: {race?.name}{c.subraceId ? `, ${catalog.subraces[c.subraceId]?.name}` : ""}</h2>
        {race && <div className="chips" style={{ marginBottom: 6 }}>{raceSummary(c).map((s) => <span key={s} className="pill">{s}</span>)}</div>}
        <div className="list">
          {sheet.traits.filter((t) => !t.parent).map((t) => {
            const needs = Boolean(t.options || t.spellOptions || t.profChoice);
            const picked = c.choices[t.id] ?? [];
            const pending = (needs && !picked.length ? 1 : 0) + pendingChoices(t, c);
            return (
              <AbilityLine
                key={t.id}
                name={t.name}
                cards={of(`trait:${t.id}`)}
                onClick={() => setTraitOpen(t.id)}
                after={
                  <>
                    {picked.length > 0 && <span className="faint" style={{ maxWidth: 110, textAlign: "right" }}>{picked.map((p) => catalog.traits[p]?.name ?? catalog.spells[p]?.name ?? p).join(", ")}</span>}
                    {pending > 0 && <span className="pill warn">выбрать</span>}
                  </>
                }
              />
            );
          })}
        </div>
        {(sheet.senses.length > 0 || sheet.resists.length > 0 || Object.keys(sheet.otherSpeeds).length > 0) && (
          <div className="faint" style={{ marginTop: 6 }}>
            {sheet.senses.map((s) => `${s.name} ${s.range} фт`).join(", ")}
            {sheet.resists.length > 0 && ` · сопротивление: ${sheet.resists.map((r) => catalog.ref.damageTypes.find((d) => d.id === r)?.name ?? r).join(", ")}`}
            {Object.entries(sheet.otherSpeeds).map(([m, v]) => ` · ${({ fly: "полёт", swim: "плавание", climb: "лазание", burrow: "копание" } as Record<string, string>)[m] ?? m} ${v} фт`).join("")}
          </div>
        )}
        {sheet.breath && (
          <div className="info-box" style={{ marginTop: 8 }}>
            Оружие дыхания: {sheet.breath.dice.replace("d", "к")} · спасбросок {ABILITY_RU[sheet.breath.save]} Сл {sheet.breath.dc.value} · бросок на вкладке «Бой».
          </div>
        )}
      </div>

      {sheet.feats.length > 0 && (
        <div className="card">
          <h2>Черты</h2>
          <div className="list">
            {sheet.feats.map((f) => (
              <AbilityLine
                key={f.id}
                name={f.name}
                cards={of(`feat:${f.id}`)}
                onClick={() => setFeatOpen(f.id)}
                after={pendingChoices({ id: `feat:${f.id}`, effects: f.effects }, c) > 0 ? <span className="pill warn">выбрать</span> : null}
              />
            ))}
          </div>
        </div>
      )}

      {bg && (
        <div className="card">
          <h2>Предыстория: {bg.name}</h2>
          {bg.effects?.length ? <EffectChoices owner={{ id: bg.id, name: bg.name, effects: bg.effects }} c={c} sheet={sheet} /> : null}
          <b>{bg.feature.name}</b>
          <RulesText paras={bg.feature.desc} />
        </div>
      )}

      </>)}
      {open && <FeatureSheet f={open.f} classId={open.classId} c={c} sheet={sheet} cards={of(open.f.id)} onClose={() => setOpen(null)} setChoice={setChoice} />}
      {traitOpen && <TraitSheet id={traitOpen} c={c} sheet={sheet} cards={of(`trait:${traitOpen}`)} onClose={() => setTraitOpen(null)} setChoice={setChoice} />}
      {featOpen && (
        <Modal open onClose={() => setFeatOpen(null)} title={catalog.feats[featOpen]?.name}>
          {catalog.feats[featOpen]?.prereqText && <div className="faint">Требование: {catalog.feats[featOpen].prereqText}</div>}
          <CardsBlock cards={of(`feat:${featOpen}`)} c={c} sheet={sheet} />
          {!of(`feat:${featOpen}`).length && <RulesText paras={catalog.feats[featOpen]?.desc} />}
          <EffectChoices owner={{ id: `feat:${featOpen}`, name: catalog.feats[featOpen]?.name ?? "", effects: catalog.feats[featOpen]?.effects ?? [] }} c={c} sheet={sheet} />
          <div className="faint">{srcLabel(catalog.feats[featOpen]?.src as string | undefined)}</div>
        </Modal>
      )}
    </>
  );
}

type Filter = "all" | "action" | "bonus" | "reaction" | "none" | "passive";
const FILTERS: { id: Filter; label: string; eco?: Economy }[] = [
  { id: "all", label: "Все" },
  { id: "action", label: "Действие", eco: "action" },
  { id: "bonus", label: "Бонусное", eco: "bonus" },
  { id: "reaction", label: "Реакция", eco: "reaction" },
  { id: "none", label: "По условию", eco: "none" },
  { id: "passive", label: "Пассивные", eco: "passive" },
];
const inFilter = (e: Economy, f: Filter) => f === "all" || e === f || (f === "none" && e === "free");

/** "What I can do": counts by economy, tap to see only those cards */
function FilterBar({ cards, flt, setFlt }: { cards: ActCard[]; flt: Filter; setFlt: (f: Filter) => void }) {
  return (
    <div className="feat-filters">
      <div className="chips" role="tablist" aria-label="Фильтр умений">
        {FILTERS.map((f) => {
          const n = f.id === "all" ? cards.length : cards.filter((k) => inFilter(k.economy, f.id)).length;
          if (f.id !== "all" && !n) return null;
          return (
            <button key={f.id} type="button" role="tab" aria-selected={flt === f.id} className={`chip${flt === f.id ? " on" : ""}`} onClick={() => { setFlt(f.id); window.scrollTo({ top: 0 }); }} title={f.eco ? ECONOMY_RU[f.eco] : undefined}>
              {f.eco && <EcoBadge economy={f.eco} small />} {f.label} <span className="faint">{n}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Tasha's optional class features: off by default, the player (and the DM) decides */
function OptionalFeatures({ classId, c }: { classId: string; c: Character }) {
  const update = useStore((s) => s.update);
  const [info, setInfo] = useState<Feature | null>(null);
  const list = Object.values(catalog.features).filter((f) => f.optional && f.class === classId).sort((a, b) => a.level - b.level);
  if (!list.length) return null;
  const key = optionalKey(classId);
  const on = new Set(c.choices[key] ?? []);
  const cl = clevelOf(c, classId);
  return (
    <details style={{ marginTop: 8 }}>
      <summary className="faint">Необязательные умения класса ({list.filter((f) => on.has(f.id)).length} включено)</summary>
      <div className="faint" style={{ margin: "4px 0" }}>Из «Котла Таши». Включайте с согласия Мастера; некоторые заменяют обычные умения.</div>
      <div className="list">
        {list.map((f) => (
          <div className="li" key={f.id}>
            <input
              type="checkbox"
              checked={on.has(f.id)}
              onChange={() => update(c.id, (x) => {
                const cur = new Set(x.choices[key] ?? []);
                if (cur.has(f.id)) cur.delete(f.id);
                else cur.add(f.id);
                x.choices[key] = [...cur];
              })}
            />
            <span className="grow tap" onClick={() => setInfo(f)} style={{ opacity: f.level > cl ? 0.5 : 1 }}>
              {f.name} <span className="faint">{f.level} ур.{f.level > cl ? " — ещё не доступно" : ""}</span>
            </span>
          </div>
        ))}
      </div>
      {info && (
        <Modal open onClose={() => setInfo(null)} title={info.name}>
          <RulesText paras={info.desc} />
          <div className="faint">{srcLabel(info.src)}</div>
        </Modal>
      )}
    </details>
  );
}

function optionName(id: string) {
  const f = catalog.features[id];
  if (f) return f.name.replace(/^[^:]+:\s*/, "");
  return skillById[id]?.name ?? (id === "thieves-tools" ? "Воровские инструменты" : id);
}

function needCount(f: Feature, c: Character): number {
  if (f.invocations) return catalog.classes.warlock.levels[clevelOf(c, "warlock") - 1]?.cs?.invocations_known ?? 0;
  if (f.choice?.kind === "feature" && f.choice.options?.length) return countAt(f.choice.n, clevelOf(c, f.class));
  if (f.choice?.kind === "expertise") return 2;
  return 0;
}

/** Pickers for every choice an effect owner asks for (skills, tools, languages, abilities, feats) */
export function EffectChoices({ owner, c, sheet }: { owner: EffectOwner; c: Character; sheet: Sheet }) {
  const update = useStore((s) => s.update);
  const blocks = owner.effects
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => CHOICE_KINDS.has(e.k));
  if (!blocks.length) return null;
  return (
    <div style={{ margin: "8px 0" }}>
      {blocks.map(({ e, i }) => {
        const key = choiceKey(owner.id, i);
        const picked = c.choices[key] ?? [];
        const n = (e as { n: number }).n;
        let options: { id: string; name: string; disabled?: boolean }[] = [];
        let title = "";
        if (e.k === "skillChoice") {
          title = "Навыки";
          options = catalog.ref.skills.filter((s) => !e.from || e.from.includes(s.id)).map((s) => ({ id: s.id, name: s.name }));
        } else if (e.k === "expertiseChoice") {
          title = "Компетентность";
          options = catalog.ref.skills
            .filter((s) => (!e.from || e.from.includes(s.id)) && (sheet.skills[s.id].prof !== "none" && sheet.skills[s.id].prof !== "half"))
            .map((s) => ({ id: s.id, name: s.name }));
        } else if (e.k === "toolChoice") {
          title = "Инструменты";
          const P = catalog.ref.proficiencies;
          const ids = e.from ?? Object.keys(P).filter((p) => /Tools|Instruments|Gaming|Kits?/i.test(P[p].type));
          options = ids.map((id) => ({ id, name: P[id]?.name ?? id }));
        } else if (e.k === "languageChoice") {
          title = "Языки";
          // languages the character already speaks are not offered again
          const known = new Set([...(catalog.races[c.raceId]?.languages ?? []), ...c.languages]);
          options = catalog.ref.languages.filter((l) => !known.has(l.id) || picked.includes(l.id)).map((l) => ({ id: l.id, name: l.name }));
        } else if (e.k === "abilityChoice") {
          title = `Характеристики (+${e.value})`;
          options = (e.from ?? ABILITIES).map((a) => ({ id: a, name: ABILITY_RU[a] }));
        } else if (e.k === "featChoice") {
          title = "Черта";
          options = Object.values(catalog.feats)
            .sort((a, b) => a.name.localeCompare(b.name, "ru"))
            .map((f) => ({ id: f.id, name: `${f.name}${f.prereq.length ? ` (${f.prereq.map((p) => `${ABILITY_RU[p.ability]} ${p.min}`).join(", ")})` : ""}`, disabled: f.prereq.some((p) => sheet.scores[p.ability].value < p.min) }));
        }
        const toggle = (id: string) =>
          update(c.id, (x) => {
            const cur = x.choices[key] ?? [];
            x.choices[key] = cur.includes(id) ? cur.filter((v) => v !== id) : n === 1 ? [id] : [...cur, id].slice(-n);
          });
        return (
          <div key={i} style={{ marginBottom: 8 }}>
            <div className="row"><b className="grow">{title}</b><span className={`pill ${picked.length === n ? "good" : "warn"}`}>{picked.length}/{n}</span></div>
            <div className="chips" style={{ marginTop: 4 }}>
              {options.map((o) => (
                <span key={o.id} className={`chip${picked.includes(o.id) ? " on" : ""}`} style={{ opacity: o.disabled && !picked.includes(o.id) ? 0.45 : 1 }} onClick={() => (!o.disabled || picked.includes(o.id)) && toggle(o.id)}>
                  {o.name}
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function FeatureSheet({ f, classId, c, sheet, cards, onClose, setChoice }: { f: Feature; classId: string; c: Character; sheet: Sheet; cards: ActCard[]; onClose: () => void; setChoice: (id: string, v: string[]) => void }) {
  const update = useStore((s) => s.update);
  const picked = c.choices[f.id] ?? [];
  const need = needCount(f, c);
  const toggle = (id: string) => {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : need === 1 ? [id] : [...picked, id].slice(-need);
    setChoice(f.id, next);
  };
  let options: { id: string; name: string; desc?: string[]; locked?: string }[] = [];
  const cl = clevelOf(c, f.class);
  if (f.invocations) {
    options = f.invocations.map((id) => {
      const inv = catalog.features[id];
      const lockedLevel = inv && inv.level > cl ? `с ${inv.level} уровня колдуна` : undefined;
      return { id, name: inv?.name.replace(/^[^:]+:\s*/, "") ?? id, desc: inv?.desc, locked: lockedLevel };
    });
  } else if (f.choice?.kind === "feature" && f.choice.options) {
    options = f.choice.options.filter(Boolean).map((id) => {
      const opt = catalog.features[id!];
      return { id: id!, name: optionName(id!), desc: opt?.desc, locked: opt && opt.level > cl ? `с ${opt.level} уровня` : undefined };
    });
  } else if (f.choice?.kind === "expertise") {
    // expertise: two of your proficient skills (or thieves' tools for rogues)
    const prof = catalog.ref.skills.filter((s) => sheet.skills[s.id].prof === "prof" || sheet.skills[s.id].prof === "expert");
    options = prof.map((s) => ({ id: s.id, name: s.name }));
    if (f.class === "rogue" && sheet.profs.has("thieves-tools")) options.push({ id: "thieves-tools", name: "Воровские инструменты" });
  }
  const isExpertise = f.choice?.kind === "expertise";
  const toggleExpertise = (id: string) => {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id].slice(-2);
    setChoice(f.id, next);
    update(c.id, (x) => {
      // keep the flat expertise list in sync with every expertise feature
      const all = new Set<string>();
      for (const [fid, vals] of Object.entries({ ...x.choices, [f.id]: next })) if (catalog.features[fid]?.choice?.kind === "expertise") vals.forEach((v) => all.add(v));
      x.expertise = [...all];
    });
  };

  return (
    <Modal open onClose={onClose} title={<>{f.name} <UntranslatedBadge tr={f.tr} /></>}>
      <div className="faint" style={{ marginBottom: 6 }}>
        {catalog.classes[f.class]?.name}, {f.level} уровень{f.subclass ? ` · ${catalog.subclasses[f.subclass]?.name}` : ""}
        {srcLabel(f.src) ? ` · ${srcLabel(f.src)}` : ""}
      </div>
      <CardsBlock cards={cards} c={c} sheet={sheet} />
      {!cards.length && <RulesText paras={f.desc} />}
      <EffectChoices owner={{ id: f.id, name: f.name, classId, effects: f.effects ?? [] }} c={c} sheet={sheet} />
      {options.length > 0 && (
        <>
          <h3 style={{ margin: "10px 0 6px" }}>Выбор: {picked.length}/{need}</h3>
          <div className="list">
            {options.map((o) => (
              <details key={o.id} className="li" style={{ display: "block" }}>
                <summary className="row" style={{ listStyle: "none" }}>
                  <input
                    type="checkbox"
                    checked={picked.includes(o.id)}
                    disabled={Boolean(o.locked) && !picked.includes(o.id)}
                    onChange={() => (isExpertise ? toggleExpertise(o.id) : toggle(o.id))}
                    onClick={(e) => e.stopPropagation()}
                  />
                  <span className="grow">{o.name} {o.locked && <span className="faint">({o.locked})</span>}</span>
                  {o.desc && <span className="faint">▾</span>}
                </summary>
                {o.desc && <div style={{ paddingLeft: 28, marginTop: 4 }}><RulesText paras={o.desc} /></div>}
              </details>
            ))}
          </div>
        </>
      )}
      {f.choice && (f.choice.kind === "enemy" || f.choice.kind === "terrain") && (
        <div style={{ marginTop: 8 }}>
          <label>{f.choice.kind === "enemy" ? "Избранный враг" : "Предпочитаемая местность"}</label>
          <input value={picked.join(", ")} onChange={(e) => setChoice(f.id, e.target.value ? [e.target.value] : [])} placeholder={f.choice.kind === "enemy" ? "Нежить" : "Лес"} />
        </div>
      )}
    </Modal>
  );
}

function TraitSheet({ id, c, sheet, cards, onClose, setChoice }: { id: string; c: Character; sheet: Sheet; cards: ActCard[]; onClose: () => void; setChoice: (id: string, v: string[]) => void }) {
  const t = catalog.traits[id];
  const picked = c.choices[id] ?? [];
  const options = t.options?.map((o) => ({ id: o, name: catalog.traits[o]?.name ?? o })) ?? t.spellOptions?.map((o) => ({ id: o, name: catalog.spells[o]?.name ?? o })) ?? [];
  return (
    <Modal open onClose={onClose} title={t.name}>
      <CardsBlock cards={cards} c={c} sheet={sheet} />
      {!cards.length && <RulesText paras={t.desc} />}
      <EffectChoices owner={{ id: t.id, name: t.name, effects: t.effects ?? [] }} c={c} sheet={sheet} />
      {t.profChoice && (
        <div style={{ margin: "8px 0" }}>
          <div className="row"><b className="grow">Владение на выбор</b><span className={`pill ${picked.length === t.profChoice.n ? "good" : "warn"}`}>{picked.length}/{t.profChoice.n}</span></div>
          <div className="chips" style={{ marginTop: 4 }}>
            {t.profChoice.from.map((p) => (
              <span key={p} className={`chip${picked.includes(p) ? " on" : ""}`} onClick={() => setChoice(id, picked.includes(p) ? picked.filter((x) => x !== p) : [...picked, p].slice(-t.profChoice!.n))}>
                {catalog.ref.proficiencies[p]?.name ?? p}
              </span>
            ))}
          </div>
        </div>
      )}
      {options.length > 0 && (
        <>
          <h3 style={{ margin: "10px 0 6px" }}>Выберите один вариант</h3>
          <div className="list">
            {options.map((o) => (
              <div className="li tap" key={o.id} onClick={() => setChoice(id, [o.id])}>
                <input type="radio" readOnly checked={picked.includes(o.id)} />
                <span className="grow">{o.name}</span>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="faint">{srcLabel(t.src as string | undefined)}</div>
    </Modal>
  );
}
