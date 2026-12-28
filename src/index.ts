import "dotenv/config";
import express from "express";
import cron from "node-cron";
import onlinepbxRouter from "./routes/onlinepbx";
import amocrmRouter from "./routes/amocrm";
import { requireAdminToken } from "./routes/adminGuard";
import { createMiniAppRouter } from "./miniapp/router";
import { syncContactsFromAmoCrm, checkAndRestoreAmoCrmWebhook } from "./services/amocrm";
import { applyPilotDisciplineManagerConfig, syncManagersFromPbx } from "./services/managerSync";
import { sendDailyReports } from "./workers/dailyReport";
import "./workers/callProcessor";
import { bot } from "./bot/index"; // запускает бот в режиме polling
import { runDisciplineCheck } from "./services/disciplineCheck";
import { sendAttendanceReminders } from "./bot/handlers/attendance";
import { deliverArrivals } from "./services/staffArrivals";
import { staffSheetConfig } from "./services/staffSheet";
import { syncStaff } from "./services/staffDirectory";
import { notifyAdmins, notifyAdminsWithDocument, notifyAdminsWithFile } from "./bot/notify";
import { sendFieldOptionBackup } from "./services/fieldOptionBackup";
import { sendAdminDailyReport } from "./workers/adminDailyReport";
import { prisma } from "./config/database";
import { splitTelegramMessage } from "./bot/longMessage";
import { createSweepRuntime } from "./services/inactivitySweepRuntime";
import {
  claimNightlySweepDay,
  formatNightlySweepReport,
  formatSweepMovedSummary,
  runNightlyInactivitySweep,
} from "./services/inactivityNightlySweep";
import { runStartupChecks } from "./startup";
import { createConfiguredLeadInactivityWebhookRouter } from "./services/leadInactivityWebhookRuntime";
import { initializeConfiguredLeadInactivityActivation } from "./services/leadInactivityActivationRuntime";
import { subscribeConfiguredLeadInactivityEvents } from "./services/leadInactivitySubscriptionRuntime";
import { startConfiguredLeadInactivityWorker } from "./services/leadInactivityWorkerRuntime";
import { summarizeError } from "./services/errorSummary";
void bot; // используется через polling

const app = express();

// extended:true нужен для парсинга вложенных ключей от amoCRM:
// contacts[update][0][id]=123
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const port = process.env.APP_PORT || 3000;
const tz = process.env.CRON_TIMEZONE || "Asia/Almaty";

// ---------------------------------------------------------------------------
// HTTP Routes
// ---------------------------------------------------------------------------

app.get("/health", (_req, res) => {
  res.json({ status: "ok", ts: new Date().toISOString() });
});

app.use(onlinepbxRouter);
app.use(amocrmRouter);
const leadInactivityWebhookRouter = createConfiguredLeadInactivityWebhookRouter();
if (leadInactivityWebhookRouter) {
  app.use(leadInactivityWebhookRouter);
  console.log("[LeadInactivityWebhook] isolated endpoint enabled");
}
const leadInactivityWorker = startConfiguredLeadInactivityWorker();
if (leadInactivityWorker) {
  console.log(
    leadInactivityWorker.testingMode
      ? "[LeadInactivityWorker] protected one-minute testing worker enabled"
      : "[LeadInactivityWorker] unrestricted one-minute production worker enabled",
  );
}

// Mini App: страницы /app/ и API /api/app/*; действия выполняет бот
app.use(createMiniAppRouter(bot));

// Ручной запуск синхронизаций только с ADMIN_API_TOKEN
app.use("/admin", requireAdminToken());

/**
 * POST /admin/sync-amocrm
 * Первоначальная синхронизация контактов из amoCRM в PhoneMapping.
 * Body: { "from": "2026-02-01" }
 */
app.post("/admin/sync-amocrm", async (req, res) => {
  const fromStr = req.body?.from ?? req.query?.from ?? "2026-02-01";
  const fromDate = new Date(String(fromStr));

  if (isNaN(fromDate.getTime())) {
    return res.status(400).json({ error: "Invalid 'from' date" });
  }

  res.status(202).json({ message: "Sync started", from: fromDate.toISOString() });

  syncContactsFromAmoCrm(fromDate)
    .then((r) => console.log("[AdminSync] amoCRM contacts done:", r))
    .catch((e) => console.error("[AdminSync] amoCRM contacts failed:", summarizeError(e)));
});

/**
 * POST /admin/sync-managers
 * Ручной запуск синхронизации менеджеров из OnlinePBX.
 */
app.post("/admin/sync-managers", async (_req, res) => {
  res.status(202).json({ message: "Manager sync started" });

  syncManagersFromPbx()
    .then((r) => console.log("[AdminSync] Managers done:", r))
    .catch((e) => console.error("[AdminSync] Managers failed:", summarizeError(e)));
});

// ---------------------------------------------------------------------------
// CRON задачи
// ---------------------------------------------------------------------------

// Синхронизация менеджеров каждый день в 09:00 (Asia/Almaty)
cron.schedule(
  "0 9 * * *",
  async () => {
    console.log("[Cron] Running daily manager sync...");
    try {
      const r = await syncManagersFromPbx();
      console.log("[Cron] Manager sync done:", r);
    } catch (err: any) {
      console.error("[Cron] Manager sync failed:", err.message);
    }
  },
  { timezone: tz }
);

// Ежедневные отчёты менеджерам в 09:00 (Asia/Almaty) — за вчерашний день
cron.schedule(
  "0 9 * * *",
  async () => {
    console.log("[Cron] Sending daily reports...");
    try {
      const result = await sendDailyReports(async (chatId, text) => {
        await bot.sendMessage(chatId, text, { parse_mode: "HTML" });
      });
      console.log("[Cron] Daily reports done:", result);
    } catch (err: any) {
      console.error("[Cron] Daily reports failed:", err.message);
    }
  },
  { timezone: tz }
);

// Дисциплина: проверка AI-сессии менеджеров в рабочие дни
const coachDeadlineHour = parseInt(process.env.COACH_DEADLINE_HOUR ?? "11");
cron.schedule(
  `0 ${coachDeadlineHour} * * 1-5`,
  async () => {
    console.log("[Cron] Running discipline check...");
    try {
      const r = await runDisciplineCheck(async (chatId, text) => {
        await bot.sendMessage(chatId, text);
      });
      console.log("[Cron] Discipline check done:", r);
    } catch (err: any) {
      console.error("[Cron] Discipline check failed:", err.message);
    }
  },
  { timezone: tz }
);

// Ежедневный отчёт всем администраторам в 09:00 (Asia/Almaty): звонки,
// поступления, план и переводы в Феникс. Вместе с уведомлением о переезде
// сделки в Феникс это единственное, что получают остальные администраторы.
cron.schedule(
  "0 9 * * *",
  async () => {
    console.log("[Cron] Sending admin daily report...");
    try {
      const result = await sendAdminDailyReport({
        send: (text) => notifyAdmins(text, "all", { parse_mode: "HTML" }),
        sendFile: (file) => notifyAdminsWithDocument(file, "all"),
      });
      console.log("[Cron] Admin daily report sent:", result);
    } catch (err: any) {
      console.error("[Cron] Admin daily report failed:", err.message);
    }
  },
  { timezone: tz }
);

// Сверка неактивности каждый день в 22:00: воркер двигает только лиды, по
// которым приходили вебхуки, а сверка идёт прямо в amoCRM и переносит всё, что
// простояло 3+ дней. Без подтверждения, поэтому сама проверяет, что воркер
// включён, режим боевой и переводы не остановлены; раз в сутки на все реплики.
cron.schedule(
  "0 22 * * *",
  async () => {
    console.log("[Cron] Running nightly inactivity sweep...");
    try {
      const runtime = createSweepRuntime();
      if (!runtime) {
        console.log("[Cron] Nightly inactivity sweep skipped: amoCRM is not configured");
        return;
      }
      const result = await runNightlyInactivitySweep({
        ...runtime,
        claimDay: (day) => claimNightlySweepDay(day, prisma),
      });
      console.log("[Cron] Nightly inactivity sweep:", result.kind, result.kind === "skipped" ? result.reason : "");

      const report = formatNightlySweepReport(result);
      if (report) for (const chunk of splitTelegramMessage(report)) await notifyAdmins(chunk);
      if (result.kind === "swept" && result.result.moved > 0) {
        const summary = formatSweepMovedSummary("Сверка неактивности 22:00", result.result.movedCandidates);
        for (const chunk of splitTelegramMessage(summary)) await notifyAdmins(chunk, "all");
      }
    } catch (err: any) {
      console.error("[Cron] Nightly inactivity sweep failed:", err.message);
      await notifyAdmins(`⚠️ Сверка неактивности 22:00 прервана ошибкой: ${err.message}`).catch(() => {});
    }
  },
  { timezone: tz }
);

// Контроль прихода: кто по графику уже должен быть на работе и не отметился,
// получает одну просьбу прислать локацию. Раз в 5 минут, максимум раз в день.
cron.schedule("*/5 * * * *", async () => {
  try {
    const sent = await sendAttendanceReminders(bot);
    if (sent > 0) console.log(`[Cron] Attendance reminders sent: ${sent}`);
  } catch (error) {
    console.error("[Cron] Attendance reminders failed:", summarizeError(error));
  }
});

// Таблица посещаемости: повтор недоставленных приходов каждые 5 минут, список
// сотрудников (телефоны, команды) при запуске и каждые 3 часа.
cron.schedule("*/5 * * * *", async () => {
  try {
    await deliverArrivals();
  } catch (error) {
    console.error("[Cron] Arrivals were not sent to the spreadsheet:", summarizeError(error));
  }
});

async function refreshStaff(): Promise<void> {
  const config = staffSheetConfig();
  if (!config) return;
  try {
    console.log("[StaffSheet] list refreshed:", await syncStaff(config));
  } catch (error) {
    console.error("[StaffSheet] list was not refreshed:", summarizeError(error));
  }
}

cron.schedule("20 */3 * * *", refreshStaff);

// Бэкап списков вариантов полей amoCRM — утром и вечером.
// Отправляется файлом, чтобы длинный список не обрезался лимитом Telegram.
for (const backupHour of [9, 21]) {
  cron.schedule(
    `0 ${backupHour} * * *`,
    async () => {
      console.log(`[Cron] Sending amoCRM field option backup (${backupHour}:00)...`);
      try {
        const result = await sendFieldOptionBackup({ sendFile: notifyAdminsWithFile });
        console.log("[Cron] Field option backup sent:", result);
      } catch (err: any) {
        console.error("[Cron] Field option backup failed:", err.message);
      }
    },
    { timezone: tz }
  );
}

// Проверка amoCRM webhook каждые 3 часа
cron.schedule(
  "0 */3 * * *",
  async () => {
    console.log("[Cron] Checking amoCRM webhook...");
    try {
      await checkAndRestoreAmoCrmWebhook(notifyAdmins);
    } catch (err: any) {
      console.error("[Cron] amoCRM webhook check failed:", err.message);
    }
  },
  { timezone: tz }
);

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function startServer(): Promise<void> {
  const activationBoundary = await initializeConfiguredLeadInactivityActivation();
  if (activationBoundary) {
    console.log(`[LeadInactivityActivation] durable boundary initialized: ${activationBoundary.toISOString()}`);
  }

  await new Promise<void>((resolve, reject) => {
    const server = app.listen(port, () => {
      server.off("error", reject);
      resolve();
    });
    server.once("error", reject);
  });

  console.log(`Server listening on port ${port}`);
  console.log(`Cron timezone: ${tz}`);

  if (await subscribeConfiguredLeadInactivityEvents()) {
    console.log("[LeadInactivitySubscription] dedicated amoCRM event subscription created");
  }

  void refreshStaff();

  void runStartupChecks({
    applyPilotDisciplineManagerConfig,
    checkAndRestoreAmoCrmWebhook,
    notifyAdmins,
  });
}

void startServer().catch((error: unknown) => {
  console.error("[LeadInactivityActivation] startup initialization failed:", error instanceof Error ? error.message : "unknown error");
  process.exit(1);
});
