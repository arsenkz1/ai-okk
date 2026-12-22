-- Attendance: offices with a radius, dated weekly schedules, the first arrival of
-- each day, days off and sent reminders. New tables only.

-- CreateTable
CREATE TABLE "AttendanceOffice" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radiusMeters" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceOffice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceSchedule" (
    "id" SERIAL NOT NULL,
    "managerId" INTEGER NOT NULL,
    "effectiveFrom" TEXT NOT NULL,
    "days" JSONB NOT NULL,
    "setByTelegramUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AttendanceSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceCheckIn" (
    "id" SERIAL NOT NULL,
    "managerId" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "arrivedAt" TIMESTAMPTZ(3) NOT NULL,
    "source" TEXT NOT NULL,
    "officeId" INTEGER,
    "distanceMeters" INTEGER,
    "setByTelegramUserId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceCheckIn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceDayOff" (
    "managerId" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "setByTelegramUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceDayOff_pkey" PRIMARY KEY ("managerId","date")
);

-- CreateTable
CREATE TABLE "AttendanceReminder" (
    "managerId" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceReminder_pkey" PRIMARY KEY ("managerId","date")
);

-- CreateTable
CREATE TABLE "AttendanceSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AttendanceSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceSchedule_managerId_effectiveFrom_key" ON "AttendanceSchedule"("managerId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "AttendanceCheckIn_date_idx" ON "AttendanceCheckIn"("date");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceCheckIn_managerId_date_key" ON "AttendanceCheckIn"("managerId", "date");

-- AddForeignKey
ALTER TABLE "AttendanceSchedule" ADD CONSTRAINT "AttendanceSchedule_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "Manager"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceCheckIn" ADD CONSTRAINT "AttendanceCheckIn_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "Manager"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceCheckIn" ADD CONSTRAINT "AttendanceCheckIn_officeId_fkey" FOREIGN KEY ("officeId") REFERENCES "AttendanceOffice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceDayOff" ADD CONSTRAINT "AttendanceDayOff_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "Manager"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceReminder" ADD CONSTRAINT "AttendanceReminder_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "Manager"("id") ON DELETE CASCADE ON UPDATE CASCADE;

