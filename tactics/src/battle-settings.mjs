// 战斗全局配置：沿用回合制默认值，独立于角色档和音频偏好。
export const BATTLE_SETTINGS_KEY = 'tactics.battleSettings.v1';
const BATTLE_SETTING_DEFAULTS = {
  mpRecoverPct: 20, tpRecoverPct: 25, basicAttackTp: 20,
  kanpoFilterEnabled: true, kanpoFilterThreshold: 100,
  mutationEnabled: false, mutationPercent: 1,
  nonLethalEnabled: false,
};
export const BATTLE_SETTING_MAX = { mpRecoverPct: 100, tpRecoverPct: 100, basicAttackTp: 100, kanpoFilterThreshold: 10000, mutationPercent: 100 };

export function normalizeBattleSettings(value) {
  return Object.fromEntries(Object.entries(BATTLE_SETTING_DEFAULTS).map(([key, fallback]) => {
    const v = value?.[key];
    if (typeof fallback === 'boolean') return [key, typeof v === 'boolean' ? v : fallback];
    return [key, Number.isFinite(v) ? Math.max(0, Math.min(BATTLE_SETTING_MAX[key], v)) : fallback];
  }));
}
