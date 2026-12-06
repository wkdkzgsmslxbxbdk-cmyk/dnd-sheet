import { useMemo, useState } from "react";
import type { Character } from "../../rules/character";
import type { AttackInfo, Sheet } from "../../rules/derive";
import { abilityShort } from "../../rules/derive";
import { actCards, spellEconomy, type ActCard, type Economy, type OnHit } from "../../rules/acts";
import { ACTS } from "../../data/acts";
import { ATTACK_ACTION, attackStep, markOnce, newTurn, spendEconomy, spentLabel, turnMut, turnOf, usedThisTurn, type Turn } from "../../rules/turn";
import { ActRow, blocked, costText, EcoBadge, restore, spendCost } from "../Acts";
import { listedSpells, SpellCard, type ListedSpell } from "./MagicTab";
import { catalog, conditionById, damageTypeById } from "../../data/catalog";
import { add, dice, flat, formatDice, formatMod, parseDice, rollDie } from "../../rules/dice";
import { useStore } from "../../state/store";
import { Counter, Hint, Sheet as Modal, RulesText, useExplain, usePress } from "../common";
import { rollCheck, rollDamage } from "../roll";

export function CombatTab({ c, sheet }: { c: Character; sheet: Sheet }) {
  const update = useStore((s) => s.update);
  const pushRoll = useStore((s) => s.pushRoll);
  const upd = (f: (x: Character) => void) => update(c.id, f);
  const { setExplain, node } = useExplain();
  const [amount, setAmount] = useState("");
  const [rest, setRest] = useState<null | "short" | "long">(null);
  const [condInfo, setCondInfo] = useState<string | null>(null);
  const max = sheet.hpMax.value;
  // max can drop (level down, exhaustion 4): never show more current than maximum
  const cur = Math.min(c.hp.current, max);
  const n = Number(amount) || 0;

  const damage = () => {
    if (!n) return;
    upd((x) => {
      let left = n;
      const fromTemp = Math.min(x.hp.temp, left);
      x.hp.temp -= fromTemp;
      left -= fromTemp;
      const before = Math.min(x.hp.current, max);
      x.hp.current = Math.max(0, before - left);
      if (left <= 0) return;
      if (before > 0) {
        // dropping to 0: a fresh set of death saves
        if (x.hp.current === 0) x.deathSaves = { ok: 0, fail: 0 };
        // PHB: massive damage — damage left over after dropping to 0 that is >= max HP kills outright
        if (left - before >= max) x.deathSaves.fail = 3;
      } else {
        // PHB: damage while at 0 hit points is a death save failure (a critical hit is two — tap the dot)
        x.deathSaves.fail = left >= max ? 3 : Math.min(3, x.deathSaves.fail + 1);
        x.deathSaves.ok = x.deathSaves.ok >= 3 ? 0 : x.deathSaves.ok; // a stable creature taking damage is dying again
      }
      // unconscious at 0 HP: concentration simply ends (PHB "Incapacitated ... loses concentration")
      if (x.hp.current === 0) x.concentration = null;
    });
    // dropping to 0 already ended concentration above: no save to roll
    const dropsToZero = Math.min(c.hp.current, max) + c.hp.temp <= n;
    if (c.concentration && !dropsToZero) {
      const dc = Math.max(10, Math.floor(n / 2));
      rollCheck(`Концентрация: спасбросок ТЕЛ, Сл ${dc}`, sheet.saves.con.calc, { note: `Сл = 10 или половина урона (${Math.floor(n / 2)}), что больше. Провал — концентрация на «${catalog.spells[c.concentration]?.name}» прерывается.` });
    }
    setAmount("");
  };
  const heal = () => {
    if (!n) return;
    upd((x) => {
      x.hp.current = Math.min(max, x.hp.current + n);
      if (x.hp.current > 0) x.deathSaves = { ok: 0, fail: 0 };
    });
    setAmount("");
  };
  const temp = () => {
    if (!n) return;
    // PHB: temporary hit points don't stack, keep the higher
    upd((x) => (x.hp.temp = Math.max(x.hp.temp, n)));
    setAmount("");
  };

  const deathSave = () => {
    // dead stays dead, a stable creature stops rolling
    if (c.deathSaves.fail >= 3 || c.deathSaves.ok >= 3) return;
    const r = rollDie(20);
    upd((x) => {
      if (r === 20) {
        x.hp.current = 1;
        x.deathSaves = { ok: 0, fail: 0 };
      } else if (r === 1) x.deathSaves.fail = Math.min(3, x.deathSaves.fail + 2);
      else if (r >= 10) x.deathSaves.ok = Math.min(3, x.deathSaves.ok + 1);
      else x.deathSaves.fail = Math.min(3, x.deathSaves.fail + 1);
    });
    pushRoll({
      label: "Спасбросок от смерти",
      faces: [{ d: 20, v: r }],
      dice: `к20: ${r}`,
      parts: [{ label: "к20", value: r }],
      total: r,
      crit: r === 20,
      fumble: r === 1,
      note: r === 20 ? "20: вы приходите в себя с 1 хитом." : r === 1 ? "1: два провала." : r >= 10 ? "Успех." : "Провал.",
    });
  };

  const cards = useMemo(() => actCards(c, sheet, ACTS), [c, sheet]);
  const turn = turnOf(c);

  const attack = (a: AttackInfo) => {
    let step: ReturnType<typeof attackStep> | null = null;
    upd((x) => (step = attackStep(turnMut(x), sheet.attacksPerAction)));
    const s = step as ReturnType<typeof attackStep> | null;
    const fromPool = (s as ReturnType<typeof attackStep> | null)?.from === "pool";
    const riders = cards.filter((k) => k.on && hitMatches(k.on, a, fromPool));
    const t = turnOf(c);
    const note = s
      ? s.from === "pool"
        ? `${s.hint}: бонусная атака`
        : s.from === "none"
          ? `Не в счёт хода: ${s.hint}. Подходит для атаки по возможности; для новой атаки — «Новый ход».`
          : `${sheet.attacksPerAction > 1 ? `Атака ${Math.min(s.n, s.of)} из ${s.of}` : "Действие Атака"}${s.hint ? ` · ${s.hint}` : ""}`
      : undefined;
    rollCheck(`Атака: ${a.name}`, a.toHit, {
      critFrom: a.critFrom,
      note,
      riders: riders.map((k) => {
        const why = blocked(k, c, sheet);
        const once = k.perTurn ? usedThisTurn(t, k.key) >= k.perTurn : false;
        return { id: k.id, critOnly: /^критическ/i.test(k.when ?? ""), label: k.name, sub: why ?? (once ? "уже было в этом ходу" : [k.dice?.text, costText(k)?.replace(/ · .*$/, ""), k.save ? `спас ${abilityShort(k.save.ability)}` : null].filter(Boolean).join(", ")), disabled: !!why || once };
      }),
      onHit: {
        label: "Урон",
        run: (crit, picked) => {
          const chosen = riders.filter((k) => picked.includes(k.id));
          rollAttackDamage(a, crit, sheet, chosen, riders.map((k) => k.name));
          if (chosen.length) {
            const snap = structuredClone(useStore.getState().chars[c.id]);
            const spent: string[] = [];
            upd((x) => {
              const tt = turnMut(x);
              for (const k of chosen) {
                const what = spendCost(x, sheet, k);
                if (what) spent.push(what);
                if (k.perTurn) markOnce(tt, k.key);
                spendEconomy(tt, k.economy, k.name);
              }
            });
            useStore.getState().notify({
              text: `${chosen.map((k) => k.name).join(", ")}${spent.length ? ` · −${spent.join(", ")}` : ""}`,
              action: { label: "Отменить", run: () => useStore.getState().update(c.id, (x) => restore(x, snap)) },
            });
          }
        },
      },
    });
  };

  const pct = max ? Math.max(0, Math.min(100, (cur / max) * 100)) : 0;
  const down = cur <= 0;

  return (
    <>
      <Hint id="combat">Нажмите на атаку, чтобы бросить попадание. После броска появится кнопка «Урон», при критическом попадании кубы удвоятся сами.</Hint>
      <div className="card">
        <div className="head">
          <h2>Хиты</h2>
          <span className="faint" onClick={() => setExplain({ title: "Максимум хитов", calc: sheet.hpMax })} style={{ cursor: "pointer" }}>
            максимум {max} ⓘ
          </span>
        </div>
        <div className="row" style={{ alignItems: "baseline" }}>
          <span style={{ fontSize: 34, fontWeight: 700 }}>{cur}</span>
          <span className="muted">/ {max}</span>
          {c.hp.temp > 0 && (
            <span className="pill accent">
              +{c.hp.temp} врем.
              <button type="button" className="pill-x" aria-label="Убрать временные хиты" onClick={() => upd((x) => (x.hp.temp = 0))}>×</button>
            </span>
          )}
          <span className="grow" />
          <button className="small" onClick={() => upd((x) => { x.hp.current = max; x.deathSaves = { ok: 0, fail: 0 }; })}>Полностью</button>
        </div>
        <div className="hp-bar" style={{ margin: "6px 0 10px" }}><div className={pct < 34 ? "low" : ""} style={{ width: `${pct}%` }} /></div>
        <div className="hp-controls">
          <input inputMode="numeric" placeholder="Число" aria-label="Сколько хитов" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && damage()} />
          <button className="danger" onClick={damage}>Урон</button>
          <button onClick={heal}>Лечение</button>
          <button onClick={temp} title="Временные хиты">Врем.</button>
        </div>
        {c.concentration && (
          <div className="info-box row" style={{ marginTop: 8 }}>
            <span className="grow">Концентрация: <b>{catalog.spells[c.concentration]?.name}</b></span>
            <button className="small" onClick={() => upd((x) => (x.concentration = null))}>Прервать</button>
          </div>
        )}
        {down && (
          <div style={{ marginTop: 10 }}>
            <div className="bad-box">При 0 хитов вы без сознания. В начале хода совершайте спасбросок от смерти: 10+ успех, 3 успеха — стабилизация, 3 провала — смерть. Урон при 0 хитов — провал (критический удар — два).</div>
            <div className="death-saves">
              <div className="row">
                <span className="ds-label">Успехи</span>
                {[0, 1, 2].map((i) => (
                  <button key={i} type="button" aria-label={`Успехов: ${i + 1}`} className={`dot big ${c.deathSaves.ok > i ? "on" : ""}`}
                    onClick={() => upd((x) => (x.deathSaves.ok = x.deathSaves.ok === i + 1 ? i : i + 1))} />
                ))}
              </div>
              <div className="row">
                <span className="ds-label">Провалы</span>
                {[0, 1, 2].map((i) => (
                  <button key={i} type="button" aria-label={`Провалов: ${i + 1}`} className={`dot big ${c.deathSaves.fail > i ? "fail" : ""}`}
                    onClick={() => upd((x) => (x.deathSaves.fail = x.deathSaves.fail === i + 1 ? i : i + 1))} />
                ))}
              </div>
              <div className="faint">Кружки можно нажимать вручную: крит по лежащему, стабилизация Медициной и т. п.</div>
              <button className="primary" disabled={c.deathSaves.fail >= 3 || c.deathSaves.ok >= 3} onClick={deathSave}>Спасбросок от смерти</button>
            </div>
            {c.deathSaves.fail >= 3 && <div className="bad-box" style={{ marginTop: 6 }}>Три провала — персонаж погиб.</div>}
            {c.deathSaves.ok >= 3 && <div className="info-box" style={{ marginTop: 6 }}>Три успеха — персонаж стабилизирован.</div>}
          </div>
        )}
      </div>

      <div className="grid4">
        <Tile label="КД" value={String(sheet.ac.value)} onTap={() => setExplain({ title: "Класс Доспеха", calc: sheet.ac, note: sheet.acNote })} />
        <Tile label="Инициатива" value={formatMod(sheet.initiative.value)} onTap={() => rollCheck("Инициатива", sheet.initiative)} onLong={() => setExplain({ title: "Инициатива", calc: sheet.initiative, signed: true })} />
        <Tile label="Скорость" value={`${sheet.speed.value} фт`} onTap={() => setExplain({ title: "Скорость", calc: sheet.speed })} />
        <Tile label="Вдохновение" value={c.inspiration ? "★" : "☆"} onTap={() => upd((x) => (x.inspiration = !x.inspiration))} />
      </div>

      <TurnStrip c={c} turn={turn} perAction={sheet.attacksPerAction} />

      <div className="card">
        <div className="head">
          <h2><EcoBadge economy="action" small /> Атаки{turn.action?.includes(ATTACK_ACTION) ? <span className="pill accent" style={{ marginLeft: 6 }}>{Math.min(turn.attacks ?? 0, sheet.attacksPerAction)}/{sheet.attacksPerAction}</span> : sheet.attacksPerAction > 1 ? <span className="faint" style={{ marginLeft: 6 }}>{sheet.attacksPerAction} за действие</span> : null}</h2>
          {sheet.resources.some((r) => r.id === "rage") && (
            <label className="row" style={{ margin: 0 }}>
              <input type="checkbox" checked={!!c.toggles.rage} onChange={(e) => upd((x) => (x.toggles.rage = e.target.checked))} /> Ярость
            </label>
          )}
        </div>
        <div className="list">
          {sheet.attacks.map((a) => (
            <AttackRow key={a.uid} a={a} onTap={() => attack(a)} onLong={() => setExplain({ title: `${a.name}: бонус атаки`, calc: a.toHit, signed: true, note: <>Урон: {a.damageParts.join(" ")}. {a.notes.join(" ")}</> })} />
          ))}
        </div>
        {sheet.attacks.length <= 1 && <div className="faint">Экипируйте оружие на вкладке «Вещи», и атаки появятся здесь.</div>}
        {sheet.breath && !cards.some((k) => k.key === "trait:breath-weapon") && (
          <div className="li tap" onClick={() => {
            if ((c.used["breath-weapon"] ?? 0) >= 1) return; // once per short or long rest
            const b = sheet.breath!;
            rollDamage(`Оружие дыхания (${damageTypeById[b.type ?? ""]?.name ?? ""})`, parseDice(b.dice), { note: `Спасбросок ${b.save.toUpperCase()} Сл ${b.dc.value}, при успехе половина урона. ${b.area.type === "line" ? "Линия 5 × 30 фт" : "Конус 15 фт"}.` });
            upd((x) => (x.used["breath-weapon"] = 1));
          }}>
            <span className="grow">
              <b>Оружие дыхания</b>
              <div className="faint">
                {formatDice(parseDice(sheet.breath.dice))} · спас Сл {sheet.breath.dc.value}
                {(c.used["breath-weapon"] ?? 0) >= 1 && " · использовано, вернётся после отдыха"}
              </div>
            </span>
            <span className="val">{formatDice(parseDice(sheet.breath.dice))}</span>
          </div>
        )}
      </div>

      <ActGroups c={c} sheet={sheet} cards={cards} />

      {sheet.dcs.length > 0 && (
        <div className="card">
          <h2>Сл умений</h2>
          <div className="list">
            {sheet.dcs.map((d, i) => (
              <div className="li" key={i}>
                <span className="grow">{d.name} <span className="faint">{d.source}</span></span>
                <span className="val">Сл {d.calc.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {sheet.resources.length > 0 && (
        <div className="card">
          <h2>Ресурсы</h2>
          <div className="list">
            {sheet.resources.map((r) => (
              <div className="li" key={r.id}>
                <span className="grow">
                  {r.name} {r.die && <span className="pill accent">{r.die}</span>}
                  <div className="faint">{r.reset === "short" ? "Короткий отдых" : "Продолжительный отдых"}{r.note ? ` · ${r.note}` : ""}</div>
                </span>
                {r.unlimited ? (
                  <span className="pill good">без ограничений</span>
                ) : (
                  <Counter value={Math.max(0, r.max - r.used)} max={r.max} suffix={`/${r.max}`} onChange={(v) => upd((x) => (x.used[r.id] = r.max - v))} />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <h2>Кости Хитов</h2>
        <div className="list">
          {sheet.hitDice.map((h) => (
            <div className="li" key={h.die}>
              <span className="grow">к{h.die}: осталось {h.total - h.used} из {h.total}</span>
              <button
                className="small"
                disabled={h.total - h.used <= 0}
                onClick={() => {
                  const r = rollDamage(`Кость Хитов к${h.die} + ТЕЛ`, add(dice(1, h.die), flat(sheet.mods.con)));
                  const gain = Math.max(0, r.total);
                  upd((x) => {
                    x.hitDiceUsed[h.die] = (x.hitDiceUsed[h.die] ?? 0) + 1;
                    x.hp.current = Math.min(max, x.hp.current + gain);
                    if (x.hp.current > 0) x.deathSaves = { ok: 0, fail: 0 };
                  });
                }}
              >
                Потратить
              </button>
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <button className="grow" onClick={() => setRest("short")}>Короткий отдых</button>
          <button className="grow" onClick={() => setRest("long")}>Продолжительный отдых</button>
        </div>
      </div>

      <div className="card">
        <div className="head">
          <h2>Состояния</h2>
          <div className="row">
            <span className="faint">Истощение</span>
            <Counter value={c.exhaustion} max={6} onChange={(v) => upd((x) => (x.exhaustion = v))} />
          </div>
        </div>
        <div className="chips">
          {catalog.ref.conditions.filter((x) => x.id !== "exhaustion").map((cd) => {
            const on = c.conditions.includes(cd.id);
            return (
              <ChipPress
                key={cd.id}
                on={on}
                label={cd.name}
                onTap={() => upd((x) => (x.conditions = on ? x.conditions.filter((y) => y !== cd.id) : [...x.conditions, cd.id]))}
                onLong={() => setCondInfo(cd.id)}
              />
            );
          })}
        </div>
        {c.exhaustion > 0 && <div className="warn-box" style={{ marginTop: 8 }}>{EXHAUSTION[c.exhaustion - 1]}</div>}
        {c.conditions.length > 0 && (
          <div style={{ marginTop: 8 }}>
            {c.conditions.map((id) => (
              <details key={id} style={{ marginBottom: 6 }}>
                <summary><b>{conditionById[id]?.name}</b></summary>
                <RulesText paras={conditionById[id]?.desc} />
              </details>
            ))}
          </div>
        )}
        <div className="faint" style={{ marginTop: 6 }}>Долгое нажатие на состояние — что оно делает.</div>
      </div>

      <ReactionPlate c={c} sheet={sheet} cards={cards} turn={turn} />
      <RestDialog kind={rest} c={c} sheet={sheet} onClose={() => setRest(null)} />
      <Modal open={!!condInfo} onClose={() => setCondInfo(null)} title={condInfo ? conditionById[condInfo]?.name : ""}>
        {condInfo && <RulesText paras={conditionById[condInfo]?.desc} />}
      </Modal>
      {node}
    </>
  );
}

// PHB Appendix A, Exhaustion: effects are cumulative
const EXHAUSTION = [
  "1: помеха на проверки характеристик.",
  "2: помеха на проверки, скорость уменьшена вдвое.",
  "3: помеха на проверки, атаки и спасброски, скорость вдвое меньше.",
  "4: всё выше, максимум хитов уменьшен вдвое.",
  "5: всё выше, скорость 0.",
  "6: смерть.",
];

/** an "on hit" card fits this attack: unarmed strikes are melee weapon attacks, but not weapons (Sneak Attack) */
function hitMatches(on: OnHit, a: AttackInfo, fromPool = false): boolean {
  const unarmed = a.uid === "unarmed";
  switch (on) {
    case "hit": return true;
    case "hit-melee": return a.melee;
    case "hit-melee-weapon": return a.melee;
    case "hit-weapon": return !unarmed;
    case "hit-unarmed": return unarmed;
    case "hit-pool-unarmed": return unarmed && fromPool;
    case "hit-ranged-weapon": return !a.melee && !unarmed;
  }
}

function rollAttackDamage(a: AttackInfo, crit: boolean, sheet: Sheet, riders: ActCard[] = [], offered: string[] = []) {
  let expr = a.damage;
  const notes: string[] = [];
  for (const e of a.extra) {
    // an extra die that is also offered as a chip (Divine Strike) is added only when picked
    if (offered.some((n) => e.when.startsWith(n))) continue;
    expr = add(expr, parseDice(e.dice));
    notes.push(`+${e.dice} ${damageTypeById[e.type]?.instr ?? ""} (${e.when})`);
  }
  for (const k of riders) {
    if (k.dice?.kind === "damage") {
      expr = add(expr, k.dice.expr);
      notes.push(`+${k.dice.text}${k.dice.type ? ` ${k.dice.type}` : ""} (${k.name})`);
    } else if (!k.save) notes.push(k.name);
    if (k.save) notes.push(`${k.name}: спасбросок ${abilityShort(k.save.ability)} Сл ${k.save.dc}${k.save.effect ? ` — ${k.save.effect}` : ""}`);
  }
  // Brutal Critical: "roll one additional weapon damage die when determining the extra damage for a critical hit with a melee attack"
  const brutal = crit && a.melee ? sheet.brutalDice : 0;
  if (brutal && a.damage.dice[0]) {
    expr = add(expr, dice(brutal, a.damage.dice[0].d));
    notes.push(`Сильный критический удар: +${brutal}к${a.damage.dice[0].d}`);
  }
  rollDamage(`Урон: ${a.name}${a.damageType ? ` (${damageTypeById[a.damageType]?.name ?? ""})` : ""}`, expr, {
    crit,
    partsText: a.damageParts,
    note: [formatDice(expr), ...notes].join(" · "),
  });
}

function Tile({ label, value, onTap, onLong }: { label: string; value: string; onTap: () => void; onLong?: () => void }) {
  const press = usePress(onTap, onLong ?? onTap);
  return (
    <div className="stat" {...press}>
      <div className="lb">{label}</div>
      <div className="vl">{value}</div>
    </div>
  );
}

function AttackRow({ a, onTap, onLong }: { a: AttackInfo; onTap: () => void; onLong: () => void }) {
  const press = usePress(onTap, onLong);
  return (
    <div className="li tap" {...press}>
      <span className="grow">
        <b>{a.name}</b>
        <div className="faint">
          {formatDice(a.damage)} {a.damageType ? damageTypeById[a.damageType]?.name : ""} · {a.range}
          {a.extra.length > 0 && ` · +${a.extra.map((e) => e.dice).join(" +")}`}
          {!a.proficient && " · без владения"}
        </div>
      </span>
      <span className="val">{formatMod(a.toHit.value)}</span>
    </div>
  );
}

function ChipPress({ on, label, onTap, onLong }: { on: boolean; label: string; onTap: () => void; onLong: () => void }) {
  const press = usePress(onTap, onLong);
  return <span className={`chip${on ? " on" : ""}`} {...press}>{label}</span>;
}

function RestDialog({ kind, c, sheet, onClose }: { kind: null | "short" | "long"; c: Character; sheet: Sheet; onClose: () => void }) {
  const update = useStore((s) => s.update);
  if (!kind) return null;
  const apply = () => {
    update(c.id, (x) => {
      for (const r of sheet.resources) {
        if (r.reset === "short" || kind === "long") delete x.used[r.id];
      }
      x.pactUsed = 0;
      // a rest is out of combat: the next fight starts with a fresh turn
      newTurn(x);
      if (kind === "long") {
        // the rest also lowers exhaustion: going 4 -> 3 lifts the halving of max HP
        x.hp.current = x.exhaustion === 4
          ? sheet.hpMax.value + sheet.hpMax.parts.filter((p) => p.label.startsWith("Истощение 4")).reduce((s, p) => s - p.value, 0)
          : sheet.hpMax.value;
        // PHB: temporary hit points last until depleted or until you finish a long rest
        x.hp.temp = 0;
        x.slotsUsed = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        x.deathSaves = { ok: 0, fail: 0 };
        // PHB: regain spent Hit Dice up to half of total (minimum 1)
        let regain = Math.max(1, Math.floor(sheet.level / 2));
        for (const h of sheet.hitDice) {
          const back = Math.min(regain, x.hitDiceUsed[h.die] ?? 0);
          x.hitDiceUsed[h.die] = (x.hitDiceUsed[h.die] ?? 0) - back;
          regain -= back;
        }
        if (x.exhaustion > 0) x.exhaustion -= 1;
      }
    });
    onClose();
  };
  const restored = sheet.resources.filter((r) => r.reset === "short" || kind === "long").map((r) => r.name);
  if (sheet.pact) restored.push("ячейки колдуна");
  return (
    <Modal open onClose={onClose} title={kind === "short" ? "Короткий отдых" : "Продолжительный отдых"}>
      {kind === "short" ? (
        <p className="muted">Минимум 1 час. Можно тратить Кости Хитов: каждая восстанавливает кость + модификатор ТЕЛ хитов. Кнопки «Потратить» — в блоке «Кости Хитов».</p>
      ) : (
        <p className="muted">Минимум 8 часов, не чаще раза в 24 часа. Хиты восстанавливаются полностью, возвращается половина Костей Хитов (минимум 1), все ячейки заклинаний, истощение уменьшается на 1.</p>
      )}
      <div className="faint" style={{ marginBottom: 10 }}>Восстановится: {restored.length ? restored.join(", ") : "ничего из ресурсов"}{kind === "long" ? ", хиты, ячейки заклинаний" : ""}.</div>
      {kind === "long" && c.hp.current <= 0 && (
        <div className="bad-box" style={{ marginBottom: 10 }}>При 0 хитов продолжительный отдых не даёт эффекта: нужно хотя бы 1 хит в начале отдыха. Сначала вылечитесь или стабилизируйтесь и восстановите 1 хит.</div>
      )}
      <button className="primary" style={{ width: "100%" }} disabled={kind === "long" && c.hp.current <= 0} onClick={apply}>Отдохнуть</button>
    </Modal>
  );
}

// ---------------- the turn ----------------

function TurnStrip({ c, turn, perAction }: { c: Character; turn: Turn; perAction: number }) {
  const update = useStore((s) => s.update);
  const notify = useStore((s) => s.notify);
  const withUndo = (text: string, f: (x: Character) => void) => {
    const snap = structuredClone(c);
    update(c.id, f);
    notify({ text, action: { label: "Отменить", run: () => useStore.getState().update(c.id, (x) => restore(x, snap)) } });
  };
  const slot = (eco: Economy, key: "action" | "bonus" | "reaction", label: string) => {
    const v = turn[key];
    const extra = key === "action" && (turn.extraActions ?? 0) > 0 ? ` +${turn.extraActions}` : "";
    return (
      <button
        type="button"
        className={`turn-slot ${eco}${v ? " spent" : ""}`}
        aria-label={`${label}: ${v ? `потрачено на ${v}` : "свободно"}`}
        onClick={() => v && withUndo(`${label} снова свободно`, (x) => {
          const t = turnMut(x);
          t[key] = null;
          if (key === "action") t.attacks = 0;
        })}
      >
        <span className="turn-ic"><EcoBadge economy={eco} small /></span>
        <span className="turn-lb">{label}{extra}</span>
        <span className="turn-v">
          {v ? spentLabel(v) : "свободно"}
          {key === "action" && v?.includes(ATTACK_ACTION) && perAction > 1 ? ` ${Math.min(turn.attacks ?? 0, perAction)}/${perAction}` : ""}
        </span>
      </button>
    );
  };
  return (
    <div className="card turn">
      <div className="head">
        <h2>Ход</h2>
        <button className="small" onClick={() => withUndo("Новый ход: действие, бонусное и реакция снова свободны", newTurn)}>Новый ход</button>
      </div>
      <div className="turn-slots">
        {slot("action", "action", "Действие")}
        {slot("bonus", "bonus", "Бонусное")}
        {slot("reaction", "reaction", "Реакция")}
      </div>
      {turn.pool && (
        <div className="info-box" style={{ marginTop: 8 }}>
          {turn.pool.label}: {turn.pool.left === 1 ? "остался 1 удар" : `осталось ${turn.pool.left} удара`} — бросайте в «Атаках».
        </div>
      )}
      <div className="faint" style={{ marginTop: 6 }}>Атаки и «Исп.» отмечают траты сами. Нажмите на потраченное, чтобы освободить.</div>
    </div>
  );
}

const SECTIONS: { eco: Economy; title: string; hint?: string }[] = [
  { eco: "bonus", title: "Бонусные действия" },
  { eco: "action", title: "Действия" },
  { eco: "none", title: "Без действия", hint: "Срабатывают по условию. Те, что «при попадании», предлагаются прямо в броске атаки." },
];

function spellsBy(c: Character, sheet: Sheet, eco: Economy): ListedSpell[] {
  if (!sheet.casting.length) return [];
  return listedSpells(c, sheet).filter((l) => (l.prepared || l.spell.level === 0) && spellEconomy(l.spell.cast).economy === eco);
}

function ActGroups({ c, sheet, cards }: { c: Character; sheet: Sheet; cards: ActCard[] }) {
  const [spell, setSpell] = useState<ListedSpell | null>(null);
  return (
    <>
      {SECTIONS.map((sec) => {
        const own = cards.filter((k) => (sec.eco === "none" ? k.economy === "none" || k.economy === "free" : k.economy === sec.eco) && !k.key.startsWith("base:"));
        const base = cards.filter((k) => k.economy === sec.eco && k.key.startsWith("base:"));
        const spells = spellsBy(c, sheet, sec.eco);
        if (!own.length && !base.length && !spells.length) return null;
        return (
          <div className="card" key={sec.eco} data-eco={sec.eco}>
            <div className="head">
              <h2><EcoBadge economy={sec.eco} small /> {sec.title}</h2>
            </div>
            {sec.hint && <div className="faint" style={{ marginBottom: 4 }}>{sec.hint}</div>}
            <div className="list">
              {own.map((k) => <ActRow key={k.id} card={k} c={c} sheet={sheet} />)}
              {sec.eco !== "action" && spells.map((l) => <SpellRow key={l.spell.id} l={l} c={c} sheet={sheet} onOpen={() => setSpell(l)} />)}
            </div>
            {sec.eco === "action" && spells.length > 0 && (
              <details className="act-more">
                <summary>Заклинания действием · {spells.length}</summary>
                <div className="list">{spells.map((l) => <SpellRow key={l.spell.id} l={l} c={c} sheet={sheet} onOpen={() => setSpell(l)} />)}</div>
              </details>
            )}
            {base.length > 0 && (
              <details className="act-more">
                <summary>Базовые действия · {base.length}</summary>
                <div className="list">{base.map((k) => <ActRow key={k.id} card={k} c={c} sheet={sheet} />)}</div>
              </details>
            )}
          </div>
        );
      })}
      {spell && <SpellCard l={spell} c={c} sheet={sheet} onClose={() => setSpell(null)} />}
    </>
  );
}

function SpellRow({ l, c, sheet, onOpen }: { l: ListedSpell; c: Character; sheet: Sheet; onOpen: () => void }) {
  const eco = spellEconomy(l.spell.cast);
  const res = l.resourceId ? sheet.resources.find((r) => r.id === l.resourceId) : undefined;
  const cost = l.spell.level === 0 ? "заговор" : res ? `${res.max - res.used}/${res.max}` : l.fixedSlot ? `${l.fixedSlot} ур.` : `ячейка ${l.spell.level}+`;
  return (
    <div className="li act-row tap" onClick={onOpen} data-spell={l.spell.id}>
      <EcoBadge economy={eco.economy} small />
      <span className="grow" style={{ minWidth: 0 }}>
        <b>{l.spell.name}</b> <span className="pill">{cost}</span>
        <div className="faint act-short">{eco.when ? `${eco.when}. ` : ""}{l.spell.range}{l.spell.conc ? " · концентрация" : ""}</div>
      </span>
      <span className="faint">›</span>
    </div>
  );
}

/** Reactions live at the bottom of the screen: they happen on other creatures' turns */
function ReactionPlate({ c, sheet, cards, turn }: { c: Character; sheet: Sheet; cards: ActCard[]; turn: Turn }) {
  const [open, setOpen] = useState(false);
  const [spell, setSpell] = useState<ListedSpell | null>(null);
  const list = cards.filter((k) => k.economy === "reaction");
  const spells = spellsBy(c, sheet, "reaction");
  const n = list.length + spells.length;
  if (!n) return null;
  const spent = turn.reaction;
  return (
    <div className={`react-plate${open ? " open" : ""}${spent ? " spent" : ""}`}>
      <button type="button" className="react-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <EcoBadge economy="reaction" small />
        <span className="grow">
          <b>Реакции</b> <span className="faint">{spent ? `потрачена: ${spent}` : `свободна · ${n}`}</span>
        </span>
        <span className="faint">{open ? "▾" : "▴"}</span>
      </button>
      {open && (
        <div className="list react-list">
          {list.map((k) => <ActRow key={k.id} card={k} c={c} sheet={sheet} />)}
          {spells.map((l) => <SpellRow key={l.spell.id} l={l} c={c} sheet={sheet} onOpen={() => setSpell(l)} />)}
        </div>
      )}
      {spell && <SpellCard l={spell} c={c} sheet={sheet} onClose={() => setSpell(null)} />}
    </div>
  );
}