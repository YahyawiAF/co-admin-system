-- Editable expense categories (owner, 16 Dec 2026)
CREATE TABLE "expense_categories" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "emoji" TEXT NOT NULL DEFAULT '📦',
    "color" TEXT NOT NULL DEFAULT '#94a3b8',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "keywords" TEXT NOT NULL DEFAULT '',
    "excludeFromProfit" BOOLEAN NOT NULL DEFAULT false,
    "defaultSource" TEXT NOT NULL DEFAULT 'CAISSE',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "expense_categories_key_key" ON "expense_categories"("key");

-- Same list as DEFAULT_CATEGORIES in expense-amount.ts
INSERT INTO "expense_categories" ("id", "key", "name", "emoji", "color", "sortOrder", "keywords", "excludeFromProfit", "defaultSource", "updatedAt") VALUES
  ('cat-loyer', 'LOYER', 'Loyer', '🏠', '#6366f1', 1, 'loyer, louer, location, rent', false, 'AUTRE', CURRENT_TIMESTAMP),
  ('cat-factures', 'FACTURES', 'Factures', '💡', '#0ea5e9', 2, 'internet, connexion, connection, wifi, fibre, ooredoo, topnet, orange, steg, sonede, electri, électri, gaz, facture', false, 'AUTRE', CURRENT_TIMESTAMP),
  ('cat-stock-cafe', 'STOCK_CAFE', 'Café & stock', '☕', '#a16207', 3, 'café, cafe, coffee, lait, milk, sucre, gobelet, goubl, eau, water, cake, brownie, gâteau, gateau, soda, jus', false, 'CAISSE', CURRENT_TIMESTAMP),
  ('cat-salaires', 'SALAIRES', 'Salaires', '👥', '#7c3aed', 4, 'salaire, cnss, paie', false, 'CAISSE', CURRENT_TIMESTAMP),
  ('cat-menage', 'MENAGE', 'Entretien & ménage', '🧽', '#0d9488', 5, 'clean, ménage, menage, nettoy, air fresh, savon, javel, produit, plomb, répar, repar, sac poubelle', false, 'CAISSE', CURRENT_TIMESTAMP),
  ('cat-equipement', 'EQUIPEMENT', 'Matériel', '🪑', '#64748b', 6, 'chaise, table, rallonge, équipement, equipement, lampe, ampoule, clim, imprim, papier', false, 'CAISSE', CURRENT_TIMESTAMP),
  ('cat-marketing', 'MARKETING', 'Marketing', '📣', '#db2777', 7, 'flyer, pub, sponsor, instagram, facebook, affiche', false, 'CAISSE', CURRENT_TIMESTAMP),
  ('cat-perso', 'PERSO', 'Perso', '🙋', '#d97706', 8, 'maison', true, 'CAISSE', CURRENT_TIMESTAMP),
  ('cat-autre', 'AUTRE', 'Autre', '📦', '#94a3b8', 9, '', false, 'CAISSE', CURRENT_TIMESTAMP);

-- Électricité, eau and internet become one « Factures » group
UPDATE "DailyExpense" SET "category" = 'FACTURES' WHERE "category" IN ('ENERGIE', 'INTERNET');
-- Perso is now a category
UPDATE "DailyExpense" SET "category" = 'PERSO' WHERE "isPersonal" = true;
-- « Autre » was the silent default of the old form: those rows are guessed again or go to « À classer »
UPDATE "DailyExpense" SET "category" = NULL WHERE "category" = 'AUTRE';
