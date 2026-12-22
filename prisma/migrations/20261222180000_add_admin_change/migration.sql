-- Log of administrative changes (roles, teams, rates, access, Phoenix). New table only.

-- CreateTable
CREATE TABLE "AdminChange" (
    "id" SERIAL NOT NULL,
    "actorTelegramUserId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT,
    "before" TEXT,
    "after" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminChange_pkey" PRIMARY KEY ("id")
);
