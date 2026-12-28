-- People of the attendance spreadsheet and who they are among our managers.
CREATE TABLE "StaffMember" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "role" TEXT,
    "team" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "managerId" INTEGER,
    "linkedByHand" BOOLEAN NOT NULL DEFAULT false,
    "syncedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StaffMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StaffMember_managerId_key" ON "StaffMember"("managerId");

ALTER TABLE "StaffMember" ADD CONSTRAINT "StaffMember_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "Manager"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Delivery of arrivals to that spreadsheet. Arrivals before this stay null and are not sent.
ALTER TABLE "AttendanceCheckIn"
    ADD COLUMN "sheetStatus" TEXT,
    ADD COLUMN "sheetError" TEXT,
    ADD COLUMN "sheetAttempts" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "sheetTriedAt" TIMESTAMPTZ(3);
