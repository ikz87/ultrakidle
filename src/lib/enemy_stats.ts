import type { EnemyEntry } from "./enemy_list";
import { supabase } from "./supabaseClient";

export type EnemySortMode =
  | "appearance"
  | "health"
  | "levels"
  | "alphabetical"
  | "custom";

export interface EnemySortStat {
  health: number | null;
  appearanceOrder: number | null;
  levelCount: number | null;
}

export type EnemySortStats = Map<number, EnemySortStat>;

const toNumber = (value: unknown): number | null => {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

let statsPromise: Promise<EnemySortStats> | null = null;

/**
 * Loads the stats used by the journal sorting presets. Kept in a module level
 * cache so reopening the modal does not refetch the same tables.
 */
export const loadEnemyStats = (): Promise<EnemySortStats> => {
  if (statsPromise) return statsPromise;

  statsPromise = (async () => {
    const [enemyResult, levelEnemyResult, levelResult] = await Promise.all([
      supabase
        .from("ultrakill_enemies")
        .select("id, health, debut_level_id"),
      supabase.from("level_enemies").select("enemy_id"),
      supabase.from("levels").select("id, order_index"),
    ]);

    if (enemyResult.error) throw enemyResult.error;
    if (levelEnemyResult.error) throw levelEnemyResult.error;
    if (levelResult.error) throw levelResult.error;

    const levelOrder = new Map<number, number>();
    for (const level of levelResult.data ?? []) {
      const order = toNumber(level.order_index);
      if (order != null) levelOrder.set(Number(level.id), order);
    }

    const levelCounts = new Map<number, number>();
    for (const row of levelEnemyResult.data ?? []) {
      const enemyId = Number(row.enemy_id);
      levelCounts.set(enemyId, (levelCounts.get(enemyId) ?? 0) + 1);
    }

    const stats: EnemySortStats = new Map();
    for (const enemy of enemyResult.data ?? []) {
      const id = Number(enemy.id);
      stats.set(id, {
        health: toNumber(enemy.health),
        appearanceOrder: levelOrder.get(Number(enemy.debut_level_id)) ?? null,
        levelCount: levelCounts.get(id) ?? 0,
      });
    }

    return stats;
  })().catch((error) => {
    console.error("Failed to load enemy stats:", error);
    statsPromise = null;
    return new Map<number, EnemySortStat>();
  });

  return statsPromise;
};

const compareByName = (a: EnemyEntry, b: EnemyEntry) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

export const sortEnemies = (
  list: EnemyEntry[],
  mode: Exclude<EnemySortMode, "custom">,
  stats: EnemySortStats,
): EnemyEntry[] => {
  const sorted = [...list];

  if (mode === "alphabetical") return sorted.sort(compareByName);

  const key =
    mode === "health"
      ? "health"
      : mode === "levels"
        ? "levelCount"
        : "appearanceOrder";

  // Numbers are shown biggest-first, except for appearance which follows the
  // level order so the oldest enemies come first.
  const descending = mode !== "appearance";

  return sorted.sort((a, b) => {
    const aValue = stats.get(a.id)?.[key] ?? null;
    const bValue = stats.get(b.id)?.[key] ?? null;

    if (aValue == null && bValue == null) return compareByName(a, b);
    if (aValue == null) return 1;
    if (bValue == null) return -1;
    if (aValue !== bValue) {
      return descending ? bValue - aValue : aValue - bValue;
    }
    return compareByName(a, b);
  });
};
