-- CreateTable
CREATE TABLE "desk_tasks" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'APP',
    "doneAt" TIMESTAMP(3),
    "doneById" TEXT,
    "doneBy" TEXT,
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "desk_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "desk_tasks_day_key_key" ON "desk_tasks"("day", "key");
