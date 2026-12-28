import "dotenv/config";
import axios from "axios";
import { getPbxAuthProvider } from "./pbxAuth";
import { prisma } from "../config/database";
import { writeManagersToSheet } from "./googleSheets";
import {
  getPilotManagerConfig,
  PILOT_MANAGER_AMO_IDS,
} from "../config/disciplinePilot";

// ---------------------------------------------------------------------------
// Типы
// ---------------------------------------------------------------------------

interface PbxUserMapping {
  uid: string;      // внутренний номер АТС: "101", "102", ...
  name: string;     // имя в PBX (может быть пустым)
  amo_id: string;   // ID пользователя в amoCRM
  amo_name: string; // имя пользователя в amoCRM
}

export interface ManagerSyncResult {
  created: number;
  updated: number;
  deactivated: number;
  reactivated: number;
  total: number;
  sheetUpdated: boolean;
  sheetError?: string;
}

/**
 * Защита от коллизий уникального поля internalNumber после смены мэппинга PBX.
 * Перед установкой internalNumber очищаем старую связь у другого менеджера (если есть),
 * чтобы синхронизация не падала на Prisma P2002. Номер, выданный вручную
 * (syncLocked), не отбираем: тогда вернётся null и менеджер из PBX останется без номера.
 */
async function claimInternalNumber(internalNumber: string, exceptManagerId?: number): Promise<string | null> {

  const conflict = await prisma.manager.findFirst({
    where: {
      internalNumber,
      ...(exceptManagerId ? { id: { not: exceptManagerId } } : {}),
    },
    select: { id: true, amoUserId: true, name: true, isActive: true, syncLocked: true },
  });

  if (!conflict) return internalNumber;
  if (conflict.syncLocked) {
    console.warn(`[ManagerSync] internalNumber ${internalNumber} was given by hand to manager id=${conflict.id}, not reassigned`);
    return null;
  }

  console.warn(
    `[ManagerSync] internalNumber conflict detected: uid=${internalNumber} already belongs to manager id=${conflict.id} amoUserId=${conflict.amoUserId ?? "—"}, name=${conflict.name}.` +
      ` It will be cleared before reassign.`
  );

  // keep conflict but отцепляем old link, чтобы новый менеджер из PBX мог быть синхронизирован
  // (менеджеры, которых больше нет в PBX, будут снова вычищены/деактивированы в шаге 2).
  await prisma.manager.update({
    where: { id: conflict.id },
    data: { internalNumber: null },
  });
  return internalNumber;
}

export async function applyPilotDisciplineManagerConfig(): Promise<void> {
  await prisma.manager.updateMany({
    where: { isDisciplinePilot: true, amoUserId: { notIn: PILOT_MANAGER_AMO_IDS } },
    data: { isDisciplinePilot: false, amoRoleId: null },
  });

  for (const amoUserId of PILOT_MANAGER_AMO_IDS) {
    const pilot = getPilotManagerConfig(amoUserId);
    if (!pilot) continue;

    await prisma.manager.updateMany({
      where: { amoUserId },
      data: {
        isDisciplinePilot: true,
        amoRoleId: pilot.amoRoleId,
      },
    });
  }
}

// ---------------------------------------------------------------------------
// Получить маппинг пользователей из OnlinePBX
// ---------------------------------------------------------------------------

async function fetchPbxUsersMapping(): Promise<PbxUserMapping[]> {
  const domain = process.env.ONLINEPBX_DOMAIN;
  if (!domain) throw new Error("ONLINEPBX_DOMAIN is not configured in .env");

  // The session key expires; withAuth mints a new one and retries once when
  // OnlinePBX reports the current key as no longer valid.
  const r = await getPbxAuthProvider().withAuth(async (header) => {
    const response = await axios.post(
      `https://api2.onlinepbx.ru/${domain}/amocrm/get.json`,
      {},
      {
        headers: { "x-pbx-authentication": header, accept: "application/json" },
        timeout: 15_000,
        validateStatus: () => true,
      }
    );
    return { status: response.status, data: response.data };
  });

  const data = r.data;
  if (data?.status !== "1" || !Array.isArray(data.data?.usersMapping)) {
    throw new Error(`OnlinePBX API error: ${JSON.stringify(data)}`);
  }

  // Фильтруем: uid и amo_id обязательны
  return (data.data.usersMapping as any[]).filter(
    (u) => u.uid && u.amo_id && u.amo_name
  );
}

// ---------------------------------------------------------------------------
// Генерация уникального 6-значного кода
// ---------------------------------------------------------------------------

export async function generateUniqueCode(): Promise<string> {
  while (true) {
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const exists = await prisma.telegramLink.findUnique({
      where: { oneTimeCode: code },
    });
    if (!exists) return code;
  }
}

// ---------------------------------------------------------------------------
// Основная функция синхронизации
// ---------------------------------------------------------------------------

export async function syncManagersFromPbx(): Promise<ManagerSyncResult> {
  console.log("[ManagerSync] Starting sync from OnlinePBX...");

  const mapping = await fetchPbxUsersMapping();
  const dedupedMapping = Array.from(
    mapping.reduce((acc, user) => {
      const key = String(user.amo_id);
      if (!acc.has(key)) acc.set(key, user);
      return acc;
    }, new Map<string, PbxUserMapping>())
  ).map(([, user]) => user);

  console.log(`[ManagerSync] Got ${mapping.length} users from PBX, ${dedupedMapping.length} unique amo_id`);

  const counts = await applyPbxMapping(dedupedMapping);

  await applyPilotDisciplineManagerConfig();

  // --- Шаг 3: Обновляем Google Sheet ---
  let sheetUpdated = false;
  let sheetError: string | undefined;
  try {
    await writeManagersToSheet();
    sheetUpdated = true;
    console.log("[ManagerSync] Google Sheet updated");
  } catch (err: any) {
    sheetError = err.message;
    console.error("[ManagerSync] Failed to update Google Sheet:", err.message);
  }

  const result = { ...counts, total: mapping.length, sheetUpdated, sheetError };
  console.log("[ManagerSync] Done:", result);
  return result;
}

/** Шаги 1 и 2. Людей с syncLocked не трогаем: их ведут вручную в Mini App. */
export async function applyPbxMapping(
  dedupedMapping: readonly PbxUserMapping[],
): Promise<Pick<ManagerSyncResult, "created" | "updated" | "deactivated" | "reactivated">> {
  const pbxAmoIds = new Set(dedupedMapping.map((u) => parseInt(u.amo_id)));
  let created = 0, updated = 0, deactivated = 0, reactivated = 0;

  // --- Шаг 1: Обрабатываем каждого пользователя из PBX ---
  for (const user of dedupedMapping) {
    const amoUserId = parseInt(user.amo_id);
    const pilot = getPilotManagerConfig(amoUserId);

    const existing = await prisma.manager.findUnique({
      where: { amoUserId },
      include: {
        telegramLinks: {
          // Берём все активные ссылки (issued и used)
          where: { status: { in: ["issued", "used"] } },
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (existing?.syncLocked) continue;

    if (existing) {
      const wasInactive = !existing.isActive;
      const internalNumber = await claimInternalNumber(user.uid, existing.id);

      await prisma.manager.update({
        where: { id: existing.id },
        data: {
          name: user.amo_name,
          internalNumber,
          isActive: true,
          deactivatedAt: null,
          isDisciplinePilot: !!pilot,
          amoRoleId: pilot?.amoRoleId ?? null,
        },
      });

      const hasUsedLink = existing.telegramLinks.some((l) => l.status === "used");
      const hasIssuedLink = existing.telegramLinks.some((l) => l.status === "issued");

      if (wasInactive) {
        // Вернули — сбрасываем старые привязки и генерируем новый код
        await prisma.telegramLink.updateMany({
          where: { managerId: existing.id, status: { in: ["issued", "used"] } },
          data: { status: "expired" },
        });
        await prisma.telegramLink.create({
          data: {
            managerId: existing.id,
            oneTimeCode: await generateUniqueCode(),
            status: "issued",
          },
        });
        reactivated++;
        console.log(`[ManagerSync] Reactivated: ${user.amo_name} (uid=${user.uid})`);
      } else if (!hasUsedLink && !hasIssuedLink) {
        // Нет ни активации, ни ожидающего кода — создаём код
        await prisma.telegramLink.create({
          data: {
            managerId: existing.id,
            oneTimeCode: await generateUniqueCode(),
            status: "issued",
          },
        });
      }

      updated++;
    } else {
      const internalNumber = await claimInternalNumber(user.uid);
      // Новый менеджер
      const newManager = await prisma.manager.create({
        data: {
          name: user.amo_name,
          amoUserId,
          internalNumber,
          isActive: true,
          isDisciplinePilot: !!pilot,
          amoRoleId: pilot?.amoRoleId ?? null,
        },
      });

      await prisma.telegramLink.create({
        data: {
          managerId: newManager.id,
          oneTimeCode: await generateUniqueCode(),
          status: "issued",
        },
      });

      created++;
      console.log(`[ManagerSync] Created: ${user.amo_name} (uid=${user.uid})`);
    }
  }

  // --- Шаг 2: Деактивируем тех кого нет в PBX ---
  const activeManagers = await prisma.manager.findMany({
    where: { isActive: true, syncLocked: false, amoUserId: { not: null } },
  });

  for (const manager of activeManagers) {
    if (manager.amoUserId && !pbxAmoIds.has(manager.amoUserId)) {
      await prisma.manager.update({
        where: { id: manager.id },
        data: { isActive: false, deactivatedAt: new Date(), internalNumber: null },
      });

      // Устаревшие коды — помечаем expired
      await prisma.telegramLink.updateMany({
        where: { managerId: manager.id, status: "issued" },
        data: { status: "expired" },
      });

      deactivated++;
      console.log(
        `[ManagerSync] Deactivated: ${manager.name} (amoId=${manager.amoUserId})`
      );
    }
  }

  return { created, updated, deactivated, reactivated };
}

// ---------------------------------------------------------------------------
// Сброс кода для менеджера (для команды /reset_code в боте)
// ---------------------------------------------------------------------------

export async function resetManagerCode(
  who: { amoUserId: number } | { id: number }
): Promise<{ code: string; managerName: string } | null> {
  const manager = await prisma.manager.findUnique({ where: who });
  if (!manager) return null;

  // Помечаем все старые ссылки как expired
  await prisma.telegramLink.updateMany({
    where: { managerId: manager.id, status: { in: ["issued", "used"] } },
    data: { status: "expired" },
  });

  const code = await generateUniqueCode();
  await prisma.telegramLink.create({
    data: { managerId: manager.id, oneTimeCode: code, status: "issued" },
  });

  try {
    await writeManagersToSheet();
  } catch {}

  return { code, managerName: manager.name };
}
