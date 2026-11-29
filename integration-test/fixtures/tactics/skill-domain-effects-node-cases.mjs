// 战棋领域和专用效果：复用真实解析、动作支付、战斗时钟与感知。
import { createBattle } from '../../../tactics/src/battle.mjs';
import { parseItemEntry, parseSkill } from '../../../tactics/src/parser.mjs';
import { fogAt } from '../../../tactics/src/regions.mjs';
import { DAMAGE_CATEGORIES, normalizeEffectTag } from '../../../tactics/src/effect-definitions.mjs';
import { createRpgUi } from '../../../tactics/src/vendor/rpg-ui/rpg-ui.mjs';

const scene = { sceneId: 'skill-domain-effects', grid: { columns: 20, rows: 14, metersPerCell: 1 }, objects: [] };
function unit(id, side, hp = 100, spd = 50, items = []) {
  return { id, name: id, side, controller: 'player', items, skills: [], footprint: { width: 1, height: 1 },
    ref: { hp, maxHp: 100, mp: 100, maxMp: 100, atk: 10, def: 0, spd, evasion: 80, moveDistance: 6 } };
}
function start(units, placementsById) {
  const b = createBattle({ units, placementsById, scene, random: () => 0.99 });
  b.start();
  return b;
}
function advance(b, until) { for (let i = 0; i < 40 && !until(); i++) b.endAction(); }
const point = (col, row) => ({ x: col + 0.5, y: row + 0.5 });

export const groups = { 'SKILL-DOMAIN-EFFECTS': { run() {
  const cases = [];
  const check = (id, pass, detail) => cases.push({ id, pass: !!pass, detail: JSON.stringify(detail) });
  {
    const { window: previousWindow, document: previousDocument } = globalThis;
    let edit;
    try {
      globalThis.window = globalThis.document = { addEventListener() {} };
      edit = createRpgUi({ normalizeEffectTag, damageCategories: DAMAGE_CATEGORIES });
    } finally {
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
    }
    const options = edit.renderSkillTypeOptions('[伤害(枪击)]');
    check('只保留一个规范伤害和散射，旧括号仍为只读当前值', /value="\[伤害\]"/.test(options)
      && /value="\[散射\]"/.test(options) && !options.includes('[散射(霰弹)]')
      && /value="\[伤害\(枪击\)\]" selected data-legacy-current/.test(options)
      && (options.match(/value="\[伤害\(/g) || []).length === 1);
    check('飞行、三个新标签和伤害类别各有规范选项', ['枪击', '霰弹', '赋予:飞行', '降移', '暴露', '驱雾'].every(tag => options.includes('value="[' + tag + ']"')));
    const h = unit('h', 'hero', 100, 80), e = unit('e', 'enemy');
    const b = start([h, e], { h: { col: 4, row: 4 }, e: { col: 17, row: 12 } });
    const flight = b.attack(parseSkill('【起飞】[赋予:飞行][范围:自身]'));
    check('新选项实际进入飞行规则', flight.ok && b.getEffectiveUnit('h').effectiveMoveDistance === 9, flight.reason);
  }
  {
    const mist = parseItemEntry('【共生愈合雾】[回复;power:20][Turns:3][消耗品][数量:3][行动:辅][范围:爆炸;射程:6;半径:3][区域:治疗]');
    const caster = unit('caster', 'hero', 100, 80, [mist]);
    const ally = unit('ally', 'hero', 30), leaver = unit('leave', 'hero', 30), enemy = unit('enemy', 'enemy', 30);
    const b = start([caster, ally, leaver, enemy], { caster: { col: 4, row: 4 }, ally: { col: 5, row: 4 }, leave: { col: 6, row: 5 }, enemy: { col: 3, row: 4 } });
    const cast = b.useItem(mist, point(5, 4));
    const field = b.ctx.regions.find(r => r.type === 'heal');
    check('消耗一次辅助和一个物品，落地不抢跑治疗', cast.ok && field?.strength === 20 && ally.ref.hp === 30
      && b.snapshot().resources?.aux === 0 && b.snapshot().resources?.main === 1 && mist.count === 2, cast.reason);
    advance(b, () => b.snapshot().currentId === 'leave');
    const hpBeforeLeaving = leaver.ref.hp;
    const leave = b.move(10, 5);
    advance(b, () => !b.ctx.regions.length);
    check('每回合治疗20，第三跳先于到期；离开后停治，不治疗敌方', leave.ok && ally.ref.hp === 90
      && leaver.ref.hp === hpBeforeLeaving && enemy.ref.hp === 30 && !b.ctx.regions.length,
    { ally: ally.ref.hp, leaver: leaver.ref.hp, enemy: enemy.ref.hp, move: leave.reason });
  }
  {
    const fork = parseItemEntry({ 名字: '安魂曲音叉', 标签: '[道具][次数:3]', 子技能: [
      { 名字: '静默之域', 标签: '[降移;power:1]', 动作: '主', 范围: { 类型: '全域' } },
      { 名字: '碎裂之响', 标签: '[暴露;power:1]', 动作: '主', 范围: { 类型: '全域' } },
      { 名字: '真实之音', 标签: '[驱雾]', 动作: '辅', 范围: { 类型: '圆形', 半径: 3 } },
    ] });
    const h = unit('h', 'hero', 100, 80, [fork]), e = unit('e', 'enemy'), far = unit('far', 'enemy');
    const b = start([h, e, far], { h: { col: 5, row: 5 }, e: { col: 9, row: 4 }, far: { col: 17, row: 12 } });
    const [silence, shatter, sound] = fork.children;
    const nextHeroTurn = () => { b.endAction(); advance(b, () => b.snapshot().currentId === 'h'); };
    const fog = parseSkill('【浓雾】[致盲;power:30][Turns:10][行动:辅][范围:圆形;半径:5][区域:浓雾]');
    const made = b.attack(fog);
    const original = structuredClone(b.ctx.regions.find(r => r.type === 'fog'));
    nextHeroTurn();
    const silenced = b.useItem(fork, null, { child: silence });
    const moved = b.getEffectiveUnit('far');
    check('全域降移命中近远敌人，只减少移动额度', silenced.ok && moved.effectiveMoveDistance === 5
      && moved.spd === far.ref.spd && b.getEffectiveUnit('e').effectiveMoveDistance === 5 && fork.usesRemaining === 2, silenced.reason);
    nextHeroTurn();
    const shattered = b.useItem(fork, null, { child: shatter });
    check('全域敌人各加一层暴露，不影响施放者', shattered.ok
      && b.getEffectiveUnit('far').exposure?.stacks === 1 && b.getEffectiveUnit('e').exposure?.stacks === 1
      && !b.getEffectiveUnit('h').exposure && fork.usesRemaining === 1, shattered.reason);
    nextHeroTurn();
    const cleared = b.useItem(fork, null, { child: sound });
    const remaining = b.ctx.regions.find(r => r.id === original?.id);
    const outside = original?.cells.filter(c => Math.hypot(c.col - 5, c.row - 5) > 3);
    check('真实之音只清半径3米内雾格，保留雾的期限、圈外雾及共享库存', made.ok && cleared.ok && remaining?.endAt === original?.endAt
      && JSON.stringify(remaining?.cells) === JSON.stringify(outside) && fogAt(b.ctx, 'h').strength === 0
      && fogAt(b.ctx, 'e').strength === 30 && fork.usesRemaining === 0, { cast: cleared.reason, cells: remaining?.cells.length });
  }
  return { cases };
} } };
