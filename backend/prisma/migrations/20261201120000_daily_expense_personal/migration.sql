-- Dépense perso : ne compte pas dans le bénéfice du business (ajout seulement, aucune donnée supprimée)
-- IF NOT EXISTS: safe if the column was already added manually on the server
ALTER TABLE "DailyExpense" ADD COLUMN IF NOT EXISTS "isPersonal" BOOLEAN NOT NULL DEFAULT false;
